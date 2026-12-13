import { Injectable } from '@nestjs/common';
import { resolveCustomer } from '../customers/customer-resolver.js';
import { PrismaService, type Tx } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import type { NormalizedOrder, NormalizedOrderItem } from '../marketplaces/marketplace.types.js';
import { RESERVING } from '../stock/stock.rules.js';
import { sameBySku } from '../products/matching.rules.js';
import { StockService } from '../stock/stock.service.js';

export interface IngestShop {
  id: string;
  organizationId: string;
  /** Orders shipped before this moment never touch stock. */
  connectedAt?: Date;
  /** Old orders loaded for the record: they never touch stock, whatever their status says. */
  past?: boolean;
}

export type IngestResult = 'created' | 'updated' | 'unchanged';

@Injectable()
export class OrderIngestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  /**
   * Idempotent upsert of one marketplace order.
   * - Unified status follows the marketplace only when the marketplace-native
   *   status actually changed, so CRM-only statuses (e.g. SHIPPED on Prom)
   *   are not overwritten by an unchanged remote status.
   * - Stock is reconciled in the same transaction.
   */
  async ingest(shop: IngestShop, o: NormalizedOrder): Promise<IngestResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({
        where: { shopId_externalId: { shopId: shop.id, externalId: o.externalId } },
        include: { items: true },
      });
      const customerId = await resolveCustomer(tx, shop.organizationId, o.customer);
      const items = keepLinks(await this.linkItems(tx, shop, o.items), existing);

      const common = {
        externalStatus: o.externalStatus,
        paymentStatus: o.paymentStatus,
        paymentMethod: o.paymentMethod,
        currency: o.currency,
        subtotal: o.subtotal,
        deliveryCost: o.deliveryCost,
        total: o.total,
        commission: o.commission,
        customerName: o.customer.name,
        customerPhone: o.customer.phone,
        customerEmail: o.customer.email,
        customerNote: o.customer.note,
        deliveryMethod: o.deliveryMethod,
        deliveryProvider: o.deliveryProvider,
        deliveryAddress: o.deliveryAddress,
        // A refused parcel stays refused while it travels back under other statuses.
        outcome: o.outcome ?? (existing?.outcome === 'NOT_COLLECTED' ? existing.outcome : null),
        buyerRating: o.buyerRating ?? existing?.buyerRating ?? null,
        externalUpdatedAt: o.externalUpdatedAt,
        raw: o.raw as Prisma.InputJsonValue,
      };

      if (!existing) {
        const number = await this.uniqueNumber(tx, shop.organizationId, o.number, shop.id);
        const order = await tx.order.create({
          data: {
            ...common,
            organizationId: shop.organizationId,
            shopId: shop.id,
            customerId,
            externalId: o.externalId,
            number,
            status: o.status,
            trackingNumber: o.trackingNumber,
            placedAt: o.placedAt,
            stockTracked: !shop.past && (RESERVING.has(o.status) || !shop.connectedAt || o.placedAt >= shop.connectedAt),
            items: { create: items },
            events: { create: { type: 'CREATED', data: { status: o.status, externalStatus: o.externalStatus, source: 'sync' } } },
          },
        });
        await this.stock.reconcileOrder(tx, order.id);
        return 'created';
      }

      const events: Prisma.OrderEventCreateManyInput[] = [];
      const statusChangedRemotely = existing.externalStatus !== o.externalStatus;
      const nextStatus = statusChangedRemotely ? o.status : existing.status;
      if (statusChangedRemotely && nextStatus !== existing.status) {
        events.push({ orderId: existing.id, type: 'STATUS_CHANGED', data: { from: existing.status, to: nextStatus, externalStatus: o.externalStatus, source: 'sync' } });
      }
      if (existing.paymentStatus !== o.paymentStatus) {
        events.push({ orderId: existing.id, type: 'PAYMENT_CHANGED', data: { from: existing.paymentStatus, to: o.paymentStatus, source: 'sync' } });
      }
      // Never wipe a tracking number entered in the CRM just because the marketplace has none.
      const trackingNumber = o.trackingNumber ?? existing.trackingNumber;
      if (o.trackingNumber && o.trackingNumber !== existing.trackingNumber) {
        events.push({ orderId: existing.id, type: 'TRACKING_SET', data: { trackingNumber: o.trackingNumber, source: 'sync' } });
      }

      const itemsChanged = signature(existing.items) !== signature(items);
      const scalarChanged =
        nextStatus !== existing.status ||
        trackingNumber !== existing.trackingNumber ||
        Object.entries(common).some(([k, v]) => k !== 'raw' && !sameValue((existing as Record<string, unknown>)[k], v));

      if (!itemsChanged && !scalarChanged && events.length === 0) return 'unchanged';

      if (itemsChanged) {
        await this.stock.reconcileOrder(tx, existing.id, { zeroLines: true });
        await tx.orderItem.deleteMany({ where: { orderId: existing.id } });
        await tx.orderItem.createMany({ data: items.map((i) => ({ ...i, orderId: existing.id })) });
        events.push({ orderId: existing.id, type: 'SYNC_UPDATED', data: { items: true } });
      }

      await tx.order.update({
        where: { id: existing.id },
        data: { ...common, ...(common.outcome !== existing.outcome ? { outcomeAt: common.outcome ? new Date() : null } : {}), status: nextStatus, trackingNumber, customerId: customerId ?? existing.customerId },
      });
      if (events.length) await tx.orderEvent.createMany({ data: events });
      await this.stock.reconcileOrder(tx, existing.id);
      return 'updated';
    });
  }

  /** Match order lines to catalog products: by listing (shop + external id), then by SKU unless the user unlinked it. */
  private async linkItems(tx: Tx, shop: IngestShop, items: NormalizedOrderItem[]) {
    const externalIds = items.map((i) => i.externalId).filter((v): v is string => Boolean(v));
    const skus = items.map((i) => i.sku).filter((v): v is string => Boolean(v));
    const [listings, products] = await Promise.all([
      externalIds.length
        ? tx.listing.findMany({ where: { shopId: shop.id, externalId: { in: externalIds } }, select: { externalId: true, productId: true, packSize: true, linkLocked: true } })
        : [],
      skus.length ? tx.product.findMany({ where: { organizationId: shop.organizationId, sku: { in: skus } }, select: { id: true, sku: true, name: true } }) : [],
    ]);
    const byListing = new Map(listings.map((l) => [l.externalId, l]));
    const bySku = new Map(products.map((p) => [p.sku, p]));
    const resolve = (i: NormalizedOrderItem) => {
      const listing = i.externalId ? byListing.get(i.externalId) : undefined;
      if (listing?.productId || listing?.linkLocked) return { productId: listing.productId, packSize: listing.packSize };
      const product = i.sku ? bySku.get(i.sku) : undefined;
      return { productId: product && sameBySku({ title: i.name, sku: i.sku }, product) ? product.id : null, packSize: 1 };
    };
    return items.map((i) => ({
      externalId: i.externalId,
      sku: i.sku,
      name: i.name,
      imageUrl: i.imageUrl,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      total: i.total,
      ...resolve(i),
    }));
  }

  private async uniqueNumber(tx: Tx, organizationId: string, number: string, shopId: string) {
    const taken = await tx.order.findUnique({ where: { organizationId_number: { organizationId, number } }, select: { id: true } });
    return taken ? `${number}-${shopId.slice(-4)}` : number;
  }
}

/**
 * A line keeps the product it was first linked to: relinking a listing today must
 * not rewrite the stock history of orders that already left. Open orders are moved
 * by StockService.relinkListing at the moment of relinking.
 */
function keepLinks<T extends { externalId: string | null; productId: string | null; packSize: number }>(
  items: T[],
  existing: { status: OrderStatus; items: { externalId: string | null; productId: string | null; packSize: number }[] } | null,
): T[] {
  if (!existing) return items;
  return items.map((i) => {
    const before = existing.items.find((e) => e.externalId !== null && e.externalId === i.externalId);
    if (!before || (!before.productId && RESERVING.has(existing.status))) return i;
    return { ...i, productId: before.productId, packSize: before.packSize };
  });
}

function signature(items: { externalId: string | null; quantity: number; unitPrice: number; productId: string | null; packSize: number }[]) {
  return items
    .map((i) => `${i.externalId}:${i.quantity}:${i.unitPrice}:${i.productId}:${i.packSize}`)
    .sort()
    .join('|');
}

function sameValue(a: unknown, b: unknown) {
  if (a instanceof Date || b instanceof Date) return (a as Date | null)?.getTime?.() === (b as Date | null)?.getTime?.();
  return (a ?? null) === (b ?? null);
}
