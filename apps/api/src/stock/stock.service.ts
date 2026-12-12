import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService, type Tx } from '../database/prisma.service.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import { RESERVING, reconcileLine } from './stock.rules.js';

@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Bring stock in line with the order's current status for every line that
   * is linked to a catalog product. Must run inside the order's transaction.
   * `zeroLines` releases lines that are about to be deleted.
   */
  async reconcileOrder(tx: Tx, orderId: string, opts: { status?: OrderStatus; zeroLines?: boolean; userId?: string | null } = {}) {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        id: true,
        organizationId: true,
        status: true,
        stockTracked: true,
        items: { select: { id: true, productId: true, quantity: true, packSize: true, reservedQty: true, shippedQty: true } },
      },
    });
    if (!order.stockTracked) return;
    const status = opts.status ?? order.status;

    for (const item of order.items) {
      if (!item.productId) continue;
      const { next, deltas } = reconcileLine(opts.zeroLines ? 'CANCELED' : status, { ...item, quantity: item.quantity * item.packSize });
      // CANCELED gives reserved=0, shipped=0: exactly "undo everything" for removed lines.
      if (deltas.length === 0) continue;
      const deltaReserved = deltas.reduce((s, d) => s + d.deltaReserved, 0);
      const deltaOnHand = deltas.reduce((s, d) => s + d.deltaOnHand, 0);
      await tx.product.update({
        where: { id: item.productId },
        data: { stockReserved: { increment: deltaReserved }, stockOnHand: { increment: deltaOnHand } },
      });
      await tx.stockMovement.createMany({
        data: deltas.map((d) => ({
          organizationId: order.organizationId,
          productId: item.productId!,
          orderId: order.id,
          userId: opts.userId ?? null,
          reason: d.reason,
          deltaOnHand: d.deltaOnHand,
          deltaReserved: d.deltaReserved,
        })),
      });
      await tx.orderItem.update({ where: { id: item.id }, data: next });
    }
  }

  /**
   * A listing was linked, relinked or unlinked: move the reservations of its
   * still-open orders to the new product. Shipped orders keep what they took.
   */
  async relinkListing(tx: Tx, listing: { shopId: string; externalId: string }, link: { productId: string | null; packSize: number }, userId: string) {
    const orders = await tx.order.findMany({
      where: { shopId: listing.shopId, status: { in: [...RESERVING] }, stockTracked: true, items: { some: { externalId: listing.externalId } } },
      select: { id: true },
    });
    for (const { id } of orders) {
      await this.reconcileOrder(tx, id, { zeroLines: true, userId });
      await tx.orderItem.updateMany({ where: { orderId: id, externalId: listing.externalId }, data: link });
      await this.reconcileOrder(tx, id, { userId });
    }
    return orders.length;
  }

  /** Manual correction (inventory count, receipt of goods). */
  async adjust(organizationId: string, productId: string, input: { delta: number; reason: 'MANUAL_ADJUSTMENT' | 'RECEIPT'; note?: string }, userId: string) {
    if (input.delta === 0) throw new BadRequestException('delta must not be 0');
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: productId, organizationId } });
      if (!product) throw new NotFoundException('Product not found');
      if (product.stockOnHand + input.delta < 0) throw new BadRequestException('Stock on hand cannot go below zero');
      await tx.stockMovement.create({
        data: { organizationId, productId, reason: input.reason, deltaOnHand: input.delta, note: input.note, userId },
      });
      return tx.product.update({ where: { id: productId }, data: { stockOnHand: { increment: input.delta } } });
    });
  }

  movements(organizationId: string, productId: string, take = 100) {
    return this.prisma.stockMovement.findMany({ where: { organizationId, productId }, orderBy: { createdAt: 'desc' }, take });
  }
}
