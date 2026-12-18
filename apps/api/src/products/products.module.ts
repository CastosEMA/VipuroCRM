import { Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { Auth, RequireRole } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CategoriesModule, CategoriesService } from '../categories/categories.module.js';
import { pageQuery, toSkipTake } from '../common/pagination.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PricingService } from '../pricing/pricing.service.js';
import { StockService } from '../stock/stock.service.js';
import { htmlToText } from './content.rules.js';
import { ListingContentService } from './listing-content.service.js';
import { ProductGroupsService, groupBody } from './product-groups.service.js';
import { MatchMemory } from './matching.memory.js';
import { ProductMatcher, sameBySku } from './matching.rules.js';

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  stock: z.enum(['all', 'low', 'out']).default('all'),
  archived: z.stringbool().default(false),
  category: z.union([z.uuid(), z.literal('none')]).optional(),
});
const money = z.number().int().min(0).max(1_000_000_000);
const productFields = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(300),
  description: z.string().max(50_000).nullable().optional(),
  imageUrl: z.url().nullable().optional(),
  price: money,
  cost: money,
});
// Defaults belong to creation only: zod applies them in .partial() too, and an edit of one field would reset the price to 0.
const productBody = productFields.extend({ price: money.default(0), cost: money.default(0), stockOnHand: z.number().int().min(0).default(0) });
const updateBody = productFields.partial().extend({
  isArchived: z.boolean().optional(),
  categoryId: z.uuid().nullable().optional(),
  /** Only when this product must not follow its category's binding. */
  rozetkaCategory: z.object({ id: z.string().regex(/^\d{1,12}$/), name: z.string().trim().max(500).nullable().default(null) }).nullable().optional(),
});
const adjustBody = z.object({ delta: z.number().int().min(-100_000).max(100_000), reason: z.enum(['MANUAL_ADJUSTMENT', 'RECEIPT']), note: z.string().max(500).optional() });
/** One change for many products at once, from the catalogue. */
const bulkBody = z.object({
  ids: z.array(z.uuid()).min(1).max(200),
  change: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('cost'), value: money }),
    z.object({ kind: z.literal('stock'), value: z.number().int().min(0).max(100_000) }),
    z.object({ kind: z.literal('archive'), value: z.boolean() }),
  ]),
});
const packSize = z.number().int().min(1).max(1000);
const linkItem = z.object({ listingId: z.uuid(), productId: z.uuid().nullable(), packSize: packSize.default(1) });
const linkManyBody = z.object({ items: z.array(linkItem).min(1).max(200) });
const listingBody = z.object({ packSize: packSize.optional(), presetId: z.uuid().nullable().optional(), manualPrice: z.number().int().min(100).max(1_000_000_000).nullable().optional() });
const fromListingsBody = z.object({ listingIds: z.array(z.uuid()).min(1).max(200) });
const notSameBody = z.object({ productId: z.uuid() });
const MAX_SUGGESTIONS = 100;
/** Decisions of other sellers that are taken into account, newest first. */
const MAX_SHARED_VERDICTS = 20_000;
const LOW_STOCK = 3;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
    private readonly pricing: PricingService,
    private readonly groups: ProductGroupsService,
    private readonly content: ListingContentService,
    private readonly categories: CategoriesService,
  ) {}

  async list(organizationId: string, q: z.infer<typeof listQuery>) {
    const where: Prisma.ProductWhereInput = { organizationId, isArchived: q.archived };
    if (q.q) where.OR = [{ name: { contains: q.q, mode: 'insensitive' } }, { sku: { contains: q.q, mode: 'insensitive' } }];
    if (q.category) where.categoryId = q.category === 'none' ? null : q.category;
    if (q.stock === 'out') where.stockOnHand = { lte: 0 };
    if (q.stock === 'low') where.stockOnHand = { lte: LOW_STOCK };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({ where, orderBy: { name: 'asc' }, ...toSkipTake(q), omit: { description: true }, include: { category: { select: { id: true, name: true } }, group: { select: { name: true, axes: true } }, _count: { select: { listings: true } } } }),
      this.prisma.product.count({ where }),
    ]);
    return { items: items.map((p) => ({ ...p, available: p.stockOnHand - p.stockReserved })), total, page: q.page, pageSize: q.pageSize };
  }

  async get(organizationId: string, id: string) {
    const product = await this.prisma.product.findFirst({ where: { id, organizationId }, include: { category: { select: { id: true, name: true, rozetkaId: true, rozetkaName: true } } } });
    if (!product) throw new NotFoundException('Product not found');
    const [movements, offers, storefronts, variants] = await Promise.all([
      this.stock.movements(organizationId, id, 50),
      this.pricing.plan(organizationId, { productId: id }),
      this.content.forProduct(organizationId, id),
      this.groups.forProduct(organizationId, product),
    ]);
    return { ...product, available: product.stockOnHand - product.stockReserved, movements, offers, storefronts, ...variants };
  }

  async create(auth: AuthContext, input: z.infer<typeof productBody>) {
    const product = await this.prisma.$transaction(async (tx) => {
      const p = await tx.product.create({ data: { ...input, organizationId: auth.organizationId } });
      if (input.stockOnHand) {
        await tx.stockMovement.create({ data: { organizationId: auth.organizationId, productId: p.id, reason: 'RECEIPT', deltaOnHand: input.stockOnHand, userId: auth.userId, note: 'Initial stock' } });
      }
      // Auto-link existing listings that carry the same SKU.
      const sameSku = await tx.listing.findMany({ where: { organizationId: auth.organizationId, externalSku: input.sku, productId: null, linkLocked: false } });
      for (const l of sameSku) {
        if (!sameBySku({ title: l.title, sku: l.externalSku }, p)) continue;
        await tx.listing.update({ where: { id: l.id }, data: { productId: p.id } });
        await this.stock.relinkListing(tx, l, { productId: p.id, packSize: l.packSize }, auth.userId);
      }
      return p;
    });
    await this.audit.record(auth, { action: 'product.created', entityType: 'Product', entityId: product.id, data: { sku: product.sku } });
    return product;
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateBody>) {
    await this.ensure(auth.organizationId, id);
    const { rozetkaCategory, ...data } = input;
    if (data.categoryId) await this.categories.ensure(auth.organizationId, data.categoryId);
    const bound = rozetkaCategory ? await this.categories.verifyRozetka(auth.organizationId, rozetkaCategory) : rozetkaCategory;
    const product = await this.prisma.product.update({
      where: { id },
      data: { ...data, ...(bound === undefined ? {} : { rozetkaCategoryId: bound?.id ?? null, rozetkaCategoryName: bound?.name ?? null }) },
    });
    await this.audit.record(auth, { action: 'product.updated', entityType: 'Product', entityId: id, data: input as Prisma.InputJsonValue });
    return product;
  }

  async adjust(auth: AuthContext, id: string, input: z.infer<typeof adjustBody>) {
    const product = await this.stock.adjust(auth.organizationId, id, input, auth.userId);
    await this.audit.record(auth, { action: 'stock.adjusted', entityType: 'Product', entityId: id, data: input });
    return product;
  }

  async bulk(auth: AuthContext, { ids, change }: z.infer<typeof bulkBody>) {
    const products = await this.prisma.product.findMany({ where: { id: { in: ids }, organizationId: auth.organizationId }, select: { id: true, stockOnHand: true } });
    const found = products.map((p) => p.id);
    let changed = 0;
    if (change.kind === 'cost') {
      changed = (await this.prisma.product.updateMany({ where: { id: { in: found } }, data: { cost: change.value } })).count;
    } else if (change.kind === 'archive') {
      changed = (await this.prisma.product.updateMany({ where: { id: { in: found }, isArchived: !change.value }, data: { isArchived: change.value } })).count;
    } else {
      // A count of what lies on the shelf: each product gets its own movement, as one by one.
      for (const p of products) {
        const delta = change.value - p.stockOnHand;
        if (!delta) continue;
        await this.stock.adjust(auth.organizationId, p.id, { delta, reason: 'MANUAL_ADJUSTMENT', note: 'Масова зміна залишку' }, auth.userId);
        changed++;
      }
    }
    await this.audit.record(auth, { action: 'product.bulk', entityType: 'Product', data: { ids: found, change } });
    return { changed };
  }

  async listings(organizationId: string, q: z.infer<typeof pageQuery> & { unlinked?: boolean; q?: string }) {
    const where: Prisma.ListingWhereInput = {
      organizationId,
      productId: q.unlinked ? null : undefined,
      status: { not: 'DELETED' },
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { externalSku: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.listing.findMany({
        where,
        orderBy: { title: 'asc' },
        ...toSkipTake(q),
        include: { shop: { select: { id: true, name: true, marketplace: true } }, product: { select: { id: true, sku: true, name: true } } },
      }),
      this.prisma.listing.count({ where }),
    ]);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  async link(auth: AuthContext, items: z.infer<typeof linkManyBody>['items']) {
    const listings = await this.prisma.listing.findMany({ where: { id: { in: items.map((i) => i.listingId) }, organizationId: auth.organizationId } });
    const byId = new Map(listings.map((l) => [l.id, l]));
    if (byId.size !== new Set(items.map((i) => i.listingId)).size) throw new NotFoundException('Listing not found');
    const productIds = [...new Set(items.flatMap((i) => (i.productId ? [i.productId] : [])))];
    const products = new Map((await this.prisma.product.findMany({ where: { id: { in: productIds }, organizationId: auth.organizationId }, select: { id: true, name: true } })).map((p) => [p.id, p]));
    if (products.size !== productIds.length) throw new NotFoundException('Product not found');

    await this.prisma.$transaction(
      async (tx) => {
        for (const i of items) {
          const link = { productId: i.productId, packSize: i.productId ? i.packSize : 1 };
          await tx.listing.update({ where: { id: i.listingId }, data: { ...link, linkLocked: true } });
          await this.stock.relinkListing(tx, byId.get(i.listingId)!, link, auth.userId);
          await this.remember(tx, auth.organizationId, byId.get(i.listingId)!, i.productId ? products.get(i.productId)! : null);
          await this.audit.record(auth, { action: 'listing.linked', entityType: 'Listing', entityId: i.listingId, data: link }, tx);
        }
      },
      { timeout: 60_000 },
    );
    return { linked: items.length };
  }

  /** A link is a "yes, the same"; a later change of mind replaces it. */
  private async remember(tx: Prisma.TransactionClient, organizationId: string, listing: { id: string; title: string }, product: { id: string; name: string } | null) {
    await tx.matchVerdict.deleteMany({ where: { listingId: listing.id, same: true, ...(product ? { productId: { not: product.id } } : {}) } });
    if (product) await this.saveVerdict(tx, organizationId, listing, product, true);
  }

  private async saveVerdict(tx: Prisma.TransactionClient, organizationId: string, listing: { id: string; title: string }, product: { id: string; name: string }, same: boolean) {
    const data = { same, listingTitle: listing.title, productName: product.name };
    await tx.matchVerdict.upsert({
      where: { listingId_productId: { listingId: listing.id, productId: product.id } },
      create: { ...data, organizationId, listingId: listing.id, productId: product.id },
      update: data,
    });
  }

  /** "No, another product": never offered again, and similar pairs become less likely. */
  async notSame(auth: AuthContext, listingId: string, productId: string) {
    const [listing, product] = await Promise.all([
      this.prisma.listing.findFirst({ where: { id: listingId, organizationId: auth.organizationId }, select: { id: true, title: true, productId: true } }),
      this.prisma.product.findFirst({ where: { id: productId, organizationId: auth.organizationId }, select: { id: true, name: true } }),
    ]);
    if (!listing) throw new NotFoundException('Listing not found');
    if (!product) throw new NotFoundException('Product not found');
    if (listing.productId === productId) throw new ConflictException('Спершу відв\'яжіть цей товар');
    await this.prisma.$transaction(async (tx) => {
      await this.saveVerdict(tx, auth.organizationId, listing, product, false);
      await this.audit.record(auth, { action: 'listing.not_same', entityType: 'Listing', entityId: listingId, data: { productId } }, tx);
    });
    return { ok: true };
  }

  /** Own decisions always; those of other sellers only if this seller shares too. */
  private async memory(organizationId: string) {
    const { shareMatches } = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { shareMatches: true } });
    const select = { organizationId: true, listingId: true, productId: true, same: true, listingTitle: true, productName: true } as const;
    const [own, shared] = await Promise.all([
      this.prisma.matchVerdict.findMany({ where: { organizationId }, select }),
      shareMatches ? this.prisma.matchVerdict.findMany({ where: { organizationId: { not: organizationId }, organization: { shareMatches: true } }, select, orderBy: { updatedAt: 'desc' }, take: MAX_SHARED_VERDICTS }) : [],
    ]);
    return new MatchMemory([...own, ...shared], organizationId);
  }

  async updateListing(auth: AuthContext, id: string, input: z.infer<typeof listingBody>) {
    const listing = await this.prisma.listing.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!listing) throw new NotFoundException('Listing not found');
    if (input.presetId) await this.pricing.ensurePreset(auth.organizationId, input.presetId);
    await this.prisma.$transaction(async (tx) => {
      await tx.listing.update({ where: { id }, data: input });
      if (input.packSize !== undefined && input.packSize !== listing.packSize) {
        await this.stock.relinkListing(tx, listing, { productId: listing.productId, packSize: input.packSize }, auth.userId);
      }
      await this.audit.record(auth, { action: 'listing.updated', entityType: 'Listing', entityId: id, data: input }, tx);
    });
    return { ok: true };
  }

  /** Unlinked listings with the catalog products they most likely are, surest first. */
  async suggestions(organizationId: string) {
    const [memory, products, listings] = await Promise.all([
      this.memory(organizationId),
      this.prisma.product.findMany({ where: { organizationId, isArchived: false }, select: { id: true, sku: true, name: true, price: true, imageUrl: true } }),
      this.prisma.listing.findMany({
        where: { organizationId, productId: null, status: { not: 'DELETED' } },
        include: { shop: { select: { id: true, name: true, marketplace: true } } },
        orderBy: { title: 'asc' },
        take: 5000,
      }),
    ]);
    const matcher = new ProductMatcher(products, listings.map((l) => l.title), memory);
    const byId = new Map(products.map((p) => [p.id, p]));
    const found = [];
    for (const [i, l] of listings.entries()) {
      // A large shop takes seconds; other requests must not wait for it.
      if (i % 100 === 99) await new Promise((resolve) => setImmediate(resolve));
      const candidates = matcher.match(l).map((m) => ({ ...m, product: byId.get(m.productId)! }));
      if (candidates.length) found.push({ listing: l, candidates });
    }
    const matched = found.sort((a, b) => Number(b.candidates[0]!.strong) - Number(a.candidates[0]!.strong) || b.candidates[0]!.score - a.candidates[0]!.score);
    return { items: matched.slice(0, MAX_SUGGESTIONS), matched: matched.length, unmatched: listings.length - matched.length };
  }

  /** Starts the catalog from what is already sold on a marketplace. */
  async createFromListings(auth: AuthContext, listingIds: string[]) {
    const listings = await this.prisma.listing.findMany({ where: { id: { in: listingIds }, organizationId: auth.organizationId, productId: null }, include: { content: { select: { descriptionUk: true, descriptionRu: true } } } });
    const skipped: { listingId: string; reason: string }[] = [];
    let created = 0;
    for (const l of listings) {
      const sku = (l.externalSku ?? l.externalId).slice(0, 64);
      const taken = await this.prisma.product.findUnique({ where: { organizationId_sku: { organizationId: auth.organizationId, sku } }, select: { id: true } });
      if (taken) {
        skipped.push({ listingId: l.id, reason: `Товар з артикулом ${sku} уже є в каталозі` });
        continue;
      }
      // The marketplace quantity excludes units already held by open orders, which get reserved below.
      await this.prisma.$transaction(async (tx) => {
        const product = await tx.product.create({ data: { organizationId: auth.organizationId, sku, name: l.title.slice(0, 300), price: l.currency === 'UAH' ? l.price : 0, imageUrl: l.imageUrl, description: htmlToText(l.content?.descriptionUk || l.content?.descriptionRu) || null } });
        await tx.listing.update({ where: { id: l.id }, data: { productId: product.id, packSize: 1, linkLocked: true } });
        await this.stock.relinkListing(tx, l, { productId: product.id, packSize: 1 }, auth.userId);
        const { stockReserved } = await tx.product.findUniqueOrThrow({ where: { id: product.id }, select: { stockReserved: true } });
        const onHand = l.quantity === null ? 0 : l.quantity + stockReserved;
        if (onHand > 0) {
          await tx.product.update({ where: { id: product.id }, data: { stockOnHand: onHand } });
          await tx.stockMovement.create({ data: { organizationId: auth.organizationId, productId: product.id, reason: 'RECEIPT', deltaOnHand: onHand, userId: auth.userId, note: 'Залишок з маркетплейсу' } });
        }
        await this.audit.record(auth, { action: 'product.created', entityType: 'Product', entityId: product.id, data: { sku, fromListing: l.id } }, tx);
      });
      created++;
    }
    return { created, skipped };
  }

  private async ensure(organizationId: string, id: string) {
    const p = await this.prisma.product.findFirst({ where: { id, organizationId }, select: { id: true } });
    if (!p) throw new NotFoundException('Product not found');
  }
}

const listingsQuery = pageQuery.extend({ unlinked: z.stringbool().optional(), q: z.string().trim().max(100).optional() });

@Controller()
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly groups: ProductGroupsService,
    private readonly content: ListingContentService,
  ) {}

  @Get('products')
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.products.list(auth.organizationId, q);
  }

  @Get('products/:id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.products.get(auth.organizationId, id);
  }

  @Post('products')
  @RequireRole('MANAGER')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(productBody)) body: z.infer<typeof productBody>) {
    return this.products.create(auth, body);
  }

  @Post('products/bulk')
  @HttpCode(200)
  @RequireRole('MANAGER')
  bulk(@Auth() auth: AuthContext, @Body(new ZodPipe(bulkBody)) body: z.infer<typeof bulkBody>) {
    return this.products.bulk(auth, body);
  }

  @Patch('products/:id')
  @RequireRole('MANAGER')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>) {
    return this.products.update(auth, id, body);
  }

  @Put('products/:id/variants')
  @RequireRole('MANAGER')
  saveVariants(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(groupBody)) body: z.infer<typeof groupBody>) {
    return this.groups.save(auth, id, body);
  }

  @Delete('products/:id/variants')
  @RequireRole('MANAGER')
  @HttpCode(204)
  removeVariants(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.groups.dissolve(auth, id);
  }

  @Post('products/:id/stock')
  @RequireRole('MANAGER')
  adjust(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(adjustBody)) body: z.infer<typeof adjustBody>) {
    return this.products.adjust(auth, id, body);
  }

  @Get('listings')
  listings(@Auth() auth: AuthContext, @Query(new ZodPipe(listingsQuery)) q: z.infer<typeof listingsQuery>) {
    return this.products.listings(auth.organizationId, q);
  }

  @Get('listings/suggestions')
  suggestions(@Auth() auth: AuthContext) {
    return this.products.suggestions(auth.organizationId);
  }

  @Post('listings/link')
  @RequireRole('MANAGER')
  link(@Auth() auth: AuthContext, @Body(new ZodPipe(linkManyBody)) body: z.infer<typeof linkManyBody>) {
    return this.products.link(auth, body.items);
  }

  @Post('listings/:id/not-same')
  @RequireRole('MANAGER')
  @HttpCode(200)
  notSame(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(notSameBody)) body: z.infer<typeof notSameBody>) {
    return this.products.notSame(auth, id, body.productId);
  }

  @Post('listings/to-catalog')
  @RequireRole('MANAGER')
  toCatalog(@Auth() auth: AuthContext, @Body(new ZodPipe(fromListingsBody)) body: z.infer<typeof fromListingsBody>) {
    return this.products.createFromListings(auth, body.listingIds);
  }

  @Post('listings/:id/attributes')
  @RequireRole('MANAGER')
  @HttpCode(200)
  loadAttributes(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.content.loadAttributes(auth.organizationId, id);
  }

  @Patch('listings/:id')
  @RequireRole('MANAGER')
  updateListing(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(listingBody)) body: z.infer<typeof listingBody>) {
    return this.products.updateListing(auth, id, body);
  }
}

@Module({ imports: [CategoriesModule], controllers: [ProductsController], providers: [ProductsService, ProductGroupsService, ListingContentService] })
export class ProductsModule {}
