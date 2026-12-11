import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { Auth, RequireRole } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { pageQuery, toSkipTake } from '../common/pagination.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { StockService } from '../stock/stock.service.js';

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  stock: z.enum(['all', 'low', 'out']).default('all'),
  archived: z.stringbool().default(false),
});
const money = z.number().int().min(0).max(1_000_000_000);
const productBody = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(300),
  description: z.string().max(10_000).nullable().optional(),
  imageUrl: z.url().nullable().optional(),
  price: money.default(0),
  cost: money.default(0),
  stockOnHand: z.number().int().min(0).default(0),
});
const updateBody = productBody.omit({ stockOnHand: true }).partial().extend({ isArchived: z.boolean().optional() });
const adjustBody = z.object({ delta: z.number().int().min(-100_000).max(100_000), reason: z.enum(['MANUAL_ADJUSTMENT', 'RECEIPT']), note: z.string().max(500).optional() });
const linkBody = z.object({ listingId: z.uuid(), productId: z.uuid().nullable() });
const LOW_STOCK = 3;

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string, q: z.infer<typeof listQuery>) {
    const where: Prisma.ProductWhereInput = { organizationId, isArchived: q.archived };
    if (q.q) where.OR = [{ name: { contains: q.q, mode: 'insensitive' } }, { sku: { contains: q.q, mode: 'insensitive' } }];
    if (q.stock === 'out') where.stockOnHand = { lte: 0 };
    if (q.stock === 'low') where.stockOnHand = { lte: LOW_STOCK };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({ where, orderBy: { name: 'asc' }, ...toSkipTake(q), include: { _count: { select: { listings: true } } } }),
      this.prisma.product.count({ where }),
    ]);
    return { items: items.map((p) => ({ ...p, available: p.stockOnHand - p.stockReserved })), total, page: q.page, pageSize: q.pageSize };
  }

  async get(organizationId: string, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, organizationId },
      include: { listings: { include: { shop: { select: { id: true, name: true, marketplace: true } } } } },
    });
    if (!product) throw new NotFoundException('Product not found');
    const movements = await this.stock.movements(organizationId, id, 50);
    return { ...product, available: product.stockOnHand - product.stockReserved, movements };
  }

  async create(auth: AuthContext, input: z.infer<typeof productBody>) {
    const product = await this.prisma.$transaction(async (tx) => {
      const p = await tx.product.create({ data: { ...input, organizationId: auth.organizationId } });
      if (input.stockOnHand) {
        await tx.stockMovement.create({ data: { organizationId: auth.organizationId, productId: p.id, reason: 'RECEIPT', deltaOnHand: input.stockOnHand, userId: auth.userId, note: 'Initial stock' } });
      }
      // Auto-link existing listings that carry the same SKU.
      await tx.listing.updateMany({ where: { organizationId: auth.organizationId, externalSku: input.sku, productId: null }, data: { productId: p.id } });
      return p;
    });
    await this.audit.record(auth, { action: 'product.created', entityType: 'Product', entityId: product.id, data: { sku: product.sku } });
    return product;
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateBody>) {
    await this.ensure(auth.organizationId, id);
    const product = await this.prisma.product.update({ where: { id }, data: input });
    await this.audit.record(auth, { action: 'product.updated', entityType: 'Product', entityId: id, data: input as Prisma.InputJsonValue });
    return product;
  }

  async adjust(auth: AuthContext, id: string, input: z.infer<typeof adjustBody>) {
    const product = await this.stock.adjust(auth.organizationId, id, input, auth.userId);
    await this.audit.record(auth, { action: 'stock.adjusted', entityType: 'Product', entityId: id, data: input });
    return product;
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

  async link(auth: AuthContext, input: z.infer<typeof linkBody>) {
    const listing = await this.prisma.listing.findFirst({ where: { id: input.listingId, organizationId: auth.organizationId } });
    if (!listing) throw new NotFoundException('Listing not found');
    if (input.productId) await this.ensure(auth.organizationId, input.productId);
    await this.prisma.listing.update({ where: { id: listing.id }, data: { productId: input.productId } });
    await this.audit.record(auth, { action: 'listing.linked', entityType: 'Listing', entityId: listing.id, data: { productId: input.productId } });
    return { ok: true };
  }

  private async ensure(organizationId: string, id: string) {
    const p = await this.prisma.product.findFirst({ where: { id, organizationId }, select: { id: true } });
    if (!p) throw new NotFoundException('Product not found');
  }
}

const listingsQuery = pageQuery.extend({ unlinked: z.stringbool().optional(), q: z.string().trim().max(100).optional() });

@Controller()
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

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

  @Patch('products/:id')
  @RequireRole('MANAGER')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>) {
    return this.products.update(auth, id, body);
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

  @Post('listings/link')
  @RequireRole('MANAGER')
  link(@Auth() auth: AuthContext, @Body(new ZodPipe(linkBody)) body: z.infer<typeof linkBody>) {
    return this.products.link(auth, body);
  }
}

@Module({ controllers: [ProductsController], providers: [ProductsService] })
export class ProductsModule {}
