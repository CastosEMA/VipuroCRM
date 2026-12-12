import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { PrismaService } from '../database/prisma.service.js';
import { type Options, checkVariants, variantName } from './variants.rules.js';

const options = z.record(z.string().max(60), z.string().trim().max(60));
export const groupBody = z.object({
  name: z.string().trim().min(1).max(300),
  axes: z.array(z.string().trim().min(1).max(60)).min(1).max(3),
  variants: z
    .array(
      z.union([
        z.object({ productId: z.uuid(), options }),
        z.object({ sku: z.string().trim().min(1).max(64), options, stockOnHand: z.number().int().min(0).max(1_000_000).default(0) }),
      ]),
    )
    .min(1)
    .max(200),
});

/** Sizes and colours of one product. Each variant is an ordinary product with its own stock, so orders and pricing need no special cases. */
@Injectable()
export class ProductGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Replaces the whole variant set that `productId` belongs to. Products left out become standalone; nothing is deleted. */
  async save(auth: AuthContext, productId: string, input: z.infer<typeof groupBody>) {
    const { organizationId } = auth;
    const current = await this.prisma.product.findFirst({ where: { id: productId, organizationId } });
    if (!current) throw new NotFoundException('Product not found');

    const ids = input.variants.flatMap((v) => ('productId' in v ? [v.productId] : []));
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Товар додано двічі');
    if (!ids.includes(productId)) throw new BadRequestException('Поточний товар має залишитися серед варіантів');
    if (input.variants.length < 2) throw new BadRequestException('Додайте хоча б два варіанти');
    const products = new Map((await this.prisma.product.findMany({ where: { id: { in: ids }, organizationId } })).map((p) => [p.id, p]));
    if (products.size !== ids.length) throw new NotFoundException('Product not found');
    for (const p of products.values()) {
      if (p.groupId && p.groupId !== current.groupId) throw new ConflictException(`«${p.name}» уже є варіантом іншого товару`);
    }

    const label = (v: (typeof input.variants)[number]) => ('productId' in v ? products.get(v.productId)!.name : v.sku);
    const clean = checkVariants(input.axes, input.variants.map((v) => ({ label: label(v), options: v.options })));

    const skus = input.variants.flatMap((v) => ('sku' in v ? [v.sku] : []));
    const taken = await this.prisma.product.findFirst({ where: { organizationId, sku: { in: skus } }, select: { sku: true } });
    if (taken || new Set(skus).size !== skus.length) throw new ConflictException(taken ? `Артикул ${taken.sku} уже є в каталозі` : 'Артикули нових варіантів повторюються');

    const groupId = await this.prisma.$transaction(
      async (tx) => {
        const data = { name: input.name, axes: input.axes };
        const group = current.groupId
          ? await tx.productGroup.update({ where: { id: current.groupId }, data })
          : await tx.productGroup.create({ data: { ...data, organizationId } });
        await tx.product.updateMany({ where: { groupId: group.id, id: { notIn: ids } }, data: { groupId: null, options: {} } });
        for (const [i, v] of input.variants.entries()) {
          const link = { groupId: group.id, options: clean[i]! };
          if ('productId' in v) {
            await tx.product.update({ where: { id: v.productId }, data: link });
            continue;
          }
          const created = await tx.product.create({
            data: {
              ...link,
              organizationId,
              sku: v.sku,
              name: variantName(input.name, input.axes, clean[i]!),
              description: current.description,
              imageUrl: current.imageUrl,
              price: current.price,
              cost: current.cost,
              currency: current.currency,
              categoryId: current.categoryId,
              rozetkaCategoryId: current.rozetkaCategoryId,
              rozetkaCategoryName: current.rozetkaCategoryName,
              stockOnHand: v.stockOnHand,
            },
          });
          if (v.stockOnHand) {
            await tx.stockMovement.create({ data: { organizationId, productId: created.id, reason: 'RECEIPT', deltaOnHand: v.stockOnHand, userId: auth.userId, note: 'Initial stock' } });
          }
        }
        await this.audit.record(auth, { action: 'product.variants_saved', entityType: 'Product', entityId: productId, data: { name: input.name, axes: input.axes, variants: input.variants.length } }, tx);
        return group.id;
      },
      { timeout: 60_000 },
    );
    return { id: groupId };
  }

  /** Makes every variant a standalone product again. */
  async dissolve(auth: AuthContext, productId: string) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, organizationId: auth.organizationId }, select: { groupId: true } });
    if (!product) throw new NotFoundException('Product not found');
    const { groupId } = product;
    if (!groupId) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.product.updateMany({ where: { groupId }, data: { groupId: null, options: {} } });
      await tx.productGroup.delete({ where: { id: groupId } });
      await this.audit.record(auth, { action: 'product.variants_removed', entityType: 'Product', entityId: productId, data: {} }, tx);
    });
  }

  async forProduct(organizationId: string, product: { id: string; groupId: string | null }) {
    if (product.groupId) {
      const group = await this.prisma.productGroup.findFirstOrThrow({
        where: { id: product.groupId, organizationId },
        include: { products: { orderBy: { createdAt: 'asc' } } },
      });
      return {
        group: {
          id: group.id,
          name: group.name,
          axes: group.axes,
          variants: group.products.map((p) => ({ id: p.id, sku: p.sku, name: p.name, price: p.price, options: p.options as Options, available: p.stockOnHand - p.stockReserved })),
        },
        groupSuggestion: [],
      };
    }
    return { group: null, groupSuggestion: await this.suggest(organizationId, product.id) };
  }

  /** Other standalone products whose listings the marketplace itself keeps as variants of this one. */
  private async suggest(organizationId: string, productId: string) {
    const own = await this.prisma.listing.findMany({ where: { organizationId, productId, variantGroup: { not: null }, status: { not: 'DELETED' } }, select: { shopId: true, variantGroup: true } });
    if (!own.length) return [];
    return this.prisma.product.findMany({
      where: {
        organizationId,
        id: { not: productId },
        groupId: null,
        isArchived: false,
        listings: { some: { status: { not: 'DELETED' }, OR: own.map((l) => ({ shopId: l.shopId, variantGroup: l.variantGroup })) } },
      },
      select: { id: true, sku: true, name: true },
      take: 50,
    });
  }
}
