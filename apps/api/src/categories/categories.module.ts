import { BadGatewayException, BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { Auth, RequireRole } from '../auth/decorators.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import { type ExternalCategory, MarketplaceAuthError, MarketplaceError } from '../marketplaces/marketplace.types.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';
import { rankCategories, searchWords } from './category.rules.js';

const name = z.string().trim().min(1).max(200);
const rozetka = z.object({ id: z.string().regex(/^\d{1,12}$/), name: z.string().trim().max(500).nullable().default(null) });
const createBody = z.object({ name });
const updateBody = z.object({ name: name.optional(), rozetka: rozetka.nullable().optional() });
const assignBody = z.object({ productIds: z.array(z.uuid()).min(1).max(500), categoryId: z.uuid().nullable() });
const searchQuery = z.object({ q: z.string().trim().min(2).max(200) });

interface UsedRow {
  categoryId: string;
  marketplace: string;
  externalId: string | null;
  name: string;
  overridden: boolean;
  products: number;
}

/**
 * The seller's own categories. Prom sorts products by itself, so its category is only shown;
 * Rozetka needs one chosen by the seller, which is bound here once per category.
 */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: ShopCredentialsService,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string) {
    const [categories, uncategorized, used, rozetkaShop] = await Promise.all([
      this.prisma.category.findMany({ where: { organizationId }, orderBy: { name: 'asc' }, include: { _count: { select: { products: { where: { isArchived: false } } } } } }),
      this.prisma.product.count({ where: { organizationId, categoryId: null, isArchived: false } }),
      this.usedOnMarketplaces(organizationId),
      this.rozetkaShop(organizationId),
    ]);
    const items = categories.map(({ _count, ...c }) => {
      const rows = used.filter((u) => u.categoryId === c.id);
      const merged = (marketplace: string) => {
        const byName = new Map<string, number>();
        for (const r of rows) if (r.marketplace === marketplace) byName.set(r.name, (byName.get(r.name) ?? 0) + r.products);
        return [...byName].map(([n, products]) => ({ name: n, products })).sort((a, b) => b.products - a.products);
      };
      const misplaced = rows.filter((r) => r.marketplace === 'ROZETKA' && !r.overridden && c.rozetkaId && r.externalId && r.externalId !== c.rozetkaId);
      return {
        id: c.id,
        name: c.name,
        products: _count.products,
        rozetka: c.rozetkaId ? { id: c.rozetkaId, name: c.rozetkaName } : null,
        onProm: merged('PROM'),
        onRozetka: merged('ROZETKA'),
        misplacedOnRozetka: misplaced.reduce((s, r) => s + r.products, 0),
      };
    });
    return { items, uncategorized, canSearchRozetka: Boolean(rozetkaShop) };
  }

  async create(auth: AuthContext, input: z.infer<typeof createBody>) {
    await this.ensureNameFree(auth.organizationId, input.name);
    const category = await this.prisma.category.create({ data: { ...input, organizationId: auth.organizationId } });
    await this.audit.record(auth, { action: 'category.created', entityType: 'Category', entityId: category.id, data: input });
    return { id: category.id };
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateBody>) {
    await this.ensure(auth.organizationId, id);
    if (input.name) await this.ensureNameFree(auth.organizationId, input.name, id);
    const bound = input.rozetka ? await this.verifyRozetka(auth.organizationId, input.rozetka) : input.rozetka;
    await this.prisma.category.update({
      where: { id },
      data: { name: input.name, ...(bound === undefined ? {} : { rozetkaId: bound?.id ?? null, rozetkaName: bound?.name ?? null }) },
    });
    await this.audit.record(auth, { action: 'category.updated', entityType: 'Category', entityId: id, data: { name: input.name, rozetka: bound } });
    return { ok: true };
  }

  /** Products stay, they only lose the category. */
  async remove(auth: AuthContext, id: string) {
    const c = await this.ensure(auth.organizationId, id);
    await this.prisma.category.delete({ where: { id } });
    await this.audit.record(auth, { action: 'category.deleted', entityType: 'Category', entityId: id, data: { name: c.name } });
  }

  async assign(auth: AuthContext, input: z.infer<typeof assignBody>) {
    if (input.categoryId) await this.ensure(auth.organizationId, input.categoryId);
    const { count } = await this.prisma.product.updateMany({ where: { id: { in: input.productIds }, organizationId: auth.organizationId }, data: { categoryId: input.categoryId } });
    await this.audit.record(auth, { action: 'category.assigned', entityType: 'Category', entityId: input.categoryId ?? 'none', data: { products: count } });
    return { assigned: count };
  }

  /** Fills categories of products that have none from the seller's own groups on the marketplaces. */
  async importFromListings(auth: AuthContext) {
    const { organizationId } = auth;
    const result = await this.prisma.$transaction(
      async (tx) => {
        // One name per product: Prom's group first, then the Rozetka price-list category, then the marketplace category.
        const rows = await tx.$queryRaw<{ productId: string; name: string }[]>`
          SELECT DISTINCT ON (p.id) p.id AS "productId", left(trim(coalesce(c."ownCategory", c.category)), 200) AS name
          FROM "Product" p
          JOIN "Listing" l ON l."productId" = p.id AND l.status <> 'DELETED'
          JOIN "Shop" s ON s.id = l."shopId"
          JOIN "ListingContent" c ON c."listingId" = l.id
          WHERE p."organizationId" = ${organizationId}::uuid AND p."categoryId" IS NULL AND NOT p."isArchived"
            AND trim(coalesce(c."ownCategory", c.category, '')) <> ''
          ORDER BY p.id, (c."ownCategory" IS NULL), (s.marketplace <> 'PROM'), l."createdAt"`;
        const existing = await tx.category.findMany({ where: { organizationId }, select: { id: true, name: true } });
        const byName = new Map(existing.map((c) => [key(c.name), c.id]));
        const products = new Map<string, string[]>();
        let created = 0;
        for (const r of rows) {
          let id = byName.get(key(r.name));
          if (!id) {
            ({ id } = await tx.category.create({ data: { organizationId, name: r.name } }));
            byName.set(key(r.name), id);
            created++;
          }
          const list = products.get(id);
          if (list) list.push(r.productId);
          else products.set(id, [r.productId]);
        }
        for (const [categoryId, ids] of products) {
          for (let i = 0; i < ids.length; i += 5000) await tx.product.updateMany({ where: { id: { in: ids.slice(i, i + 5000) } }, data: { categoryId } });
        }
        return { created, assigned: rows.length };
      },
      { timeout: 120_000 },
    );
    await this.audit.record(auth, { action: 'category.imported', entityType: 'Category', entityId: 'all', data: result });
    return result;
  }

  /** What to bind to: where these products already are on Rozetka, then similar names. */
  async suggest(organizationId: string, id: string) {
    const category = await this.ensure(organizationId, id);
    const used = (await this.usedOnMarketplaces(organizationId, id))
      .filter((u) => u.marketplace === 'ROZETKA' && !u.overridden && u.externalId)
      .sort((a, b) => b.products - a.products)
      .map((u) => ({ id: u.externalId!, name: u.name, path: [] as string[], products: u.products }));
    let similar: ExternalCategory[] = [];
    let warning: string | null = null;
    if (await this.rozetkaShop(organizationId)) {
      try {
        similar = await this.searchRozetka(organizationId, category.name);
      } catch (err) {
        if (!(err instanceof BadGatewayException)) throw err;
        warning = err.message;
      }
    }
    return { warning, items: [...used, ...similar.filter((s) => !used.some((u) => u.id === s.id)).map((s) => ({ ...s, products: 0 }))] };
  }

  async searchRozetka(organizationId: string, q: string): Promise<ExternalCategory[]> {
    const lookup = await this.rozetkaLookup(organizationId);
    if (!lookup) throw new BadRequestException('Щоб шукати категорії, підключіть магазин Rozetka. Або вставте посилання на категорію.');
    try {
      const found = await lookup({ name: q });
      if (rankCategories(q, found).length < 5) for (const w of searchWords(q)) if (w !== q.toLowerCase()) found.push(...(await lookup({ name: w })));
      return rankCategories(q, found);
    } catch (err) {
      if (err instanceof MarketplaceAuthError) throw new BadGatewayException('Rozetka відхилила токен магазину. Оновіть токен у розділі «Магазини».');
      if (err instanceof MarketplaceError) throw new BadGatewayException(`Не вдалося знайти категорії. ${err.message}`);
      throw err;
    }
  }

  /** Checks the id with Rozetka when a shop is connected; otherwise trusts what the seller entered. */
  async verifyRozetka(organizationId: string, input: z.infer<typeof rozetka>): Promise<z.infer<typeof rozetka>> {
    const lookup = await this.rozetkaLookup(organizationId);
    if (!lookup) return input;
    let found: ExternalCategory | undefined;
    try {
      found = (await lookup({ id: input.id })).find((c) => c.id === input.id);
    } catch (err) {
      if (err instanceof MarketplaceError) return input;
      throw err;
    }
    if (!found) throw new BadRequestException(`Rozetka не знає категорії № ${input.id}`);
    if (!found.leaf) throw new BadRequestException(`«${found.name}» – це розділ, а не кінцева категорія. Оберіть категорію всередині нього.`);
    return { id: found.id, name: [...found.path, found.name].join(' → ').slice(0, 500) };
  }

  private async rozetkaLookup(organizationId: string) {
    const shop = await this.rozetkaShop(organizationId);
    if (!shop) return null;
    const { adapter, creds } = await this.credentials.forShop(organizationId, shop.id);
    return (q: { id?: string; name?: string }) => adapter.findCategories(creds, q);
  }

  private rozetkaShop(organizationId: string) {
    return this.prisma.shop.findFirst({ where: { organizationId, marketplace: 'ROZETKA' }, orderBy: [{ status: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
  }

  private usedOnMarketplaces(organizationId: string, categoryId: string | null = null) {
    return this.prisma.$queryRaw<UsedRow[]>`
      SELECT p."categoryId", s.marketplace::text AS marketplace, c."categoryId" AS "externalId", c.category AS name,
             (p."rozetkaCategoryId" IS NOT NULL) AS overridden, count(DISTINCT p.id)::int AS products
      FROM "Product" p
      JOIN "Listing" l ON l."productId" = p.id AND l.status <> 'DELETED'
      JOIN "Shop" s ON s.id = l."shopId"
      JOIN "ListingContent" c ON c."listingId" = l.id
      WHERE p."organizationId" = ${organizationId}::uuid AND p."categoryId" IS NOT NULL AND NOT p."isArchived" AND c.category IS NOT NULL
        AND (${categoryId}::uuid IS NULL OR p."categoryId" = ${categoryId}::uuid)
      GROUP BY 1, 2, 3, 4, 5`;
  }

  async ensure(organizationId: string, id: string) {
    const c = await this.prisma.category.findFirst({ where: { id, organizationId } });
    if (!c) throw new NotFoundException('Category not found');
    return c;
  }

  private async ensureNameFree(organizationId: string, n: string, exceptId?: string) {
    const twin = await this.prisma.category.findFirst({ where: { organizationId, name: { equals: n, mode: 'insensitive' }, id: exceptId ? { not: exceptId } : undefined }, select: { id: true } });
    if (twin) throw new ConflictException(`Категорія «${n}» уже є`);
  }
}

const key = (s: string) => s.trim().toLowerCase();

@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.categories.list(auth.organizationId);
  }

  @Get('rozetka/search')
  @RequireRole('MANAGER')
  search(@Auth() auth: AuthContext, @Query(new ZodPipe(searchQuery)) q: z.infer<typeof searchQuery>) {
    return this.categories.searchRozetka(auth.organizationId, q.q);
  }

  @Post()
  @RequireRole('MANAGER')
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(createBody)) body: z.infer<typeof createBody>) {
    return this.categories.create(auth, body);
  }

  @Post('import')
  @RequireRole('MANAGER')
  @HttpCode(200)
  import(@Auth() auth: AuthContext) {
    return this.categories.importFromListings(auth);
  }

  @Post('assign')
  @RequireRole('MANAGER')
  @HttpCode(200)
  assign(@Auth() auth: AuthContext, @Body(new ZodPipe(assignBody)) body: z.infer<typeof assignBody>) {
    return this.categories.assign(auth, body);
  }

  @Get(':id/suggestions')
  @RequireRole('MANAGER')
  suggest(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.categories.suggest(auth.organizationId, id);
  }

  @Patch(':id')
  @RequireRole('MANAGER')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>) {
    return this.categories.update(auth, id, body);
  }

  @Delete(':id')
  @RequireRole('MANAGER')
  @HttpCode(204)
  remove(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.categories.remove(auth, id);
  }
}

@Module({ controllers: [CategoriesController], providers: [CategoriesService], exports: [CategoriesService] })
export class CategoriesModule {}
