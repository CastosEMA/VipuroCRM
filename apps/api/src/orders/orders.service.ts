import { BadGatewayException, BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { normalizePhone } from '../common/phone.js';
import { toSkipTake } from '../common/pagination.js';
import { assessBuyer } from '../customers/buyer-history.rules.js';
import { buyerOrders } from '../customers/buyer-history.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { OrderStatus } from '../generated/prisma/enums.js';
import { assertWritable, MarketplaceAuthError, MarketplaceError } from '../marketplaces/marketplace.types.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';
import { StockService } from '../stock/stock.service.js';
import { ORDER_TRANSITIONS, canTransition } from './order-status.js';
import type { ListOrdersQuery, changeStatusBody, trackingBody, updateOrderBody } from './orders.schemas.js';

const MAX_COMPLETE_TRIES = 3;
/** A NEW order is left to a person: nobody has even confirmed it. */
export const COMPLETABLE: readonly OrderStatus[] = ['CONFIRMED', 'PAID', 'SHIPPED', 'DELIVERED'];
/** How the marketplaces write "pays at the post office"; the same words as paysOnDelivery. */
const COD_WORDS = ['післяплат', 'накладен', 'наложен', 'під час отримання', 'при отриманні', 'при получении'];

/**
 * money: collected, and the cash on delivery is not in: Nova Poshta has sent it and not paid it out yet, or shows no
 * transfer at all for an order paid at the post office. returns: a refused parcel is back and waits at the branch.
 */
export function parcelWhere(prisma: PrismaService, kind: 'money' | 'returns'): Prisma.OrderWhereInput {
  if (kind === 'returns') return { returnArrivedAt: { not: null }, returnReceivedAt: null };
  return {
    parcelNumber: { equals: prisma.order.fields.trackingNumber },
    codPaidAt: null,
    OR: [
      { parcelCode: 10 },
      { parcelCode: 9, codNumber: null, paymentStatus: 'UNPAID', OR: COD_WORDS.map((w) => ({ paymentMethod: { contains: w, mode: 'insensitive' as const } })) },
    ],
  };
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shops: ShopCredentialsService,
    private readonly stock: StockService,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string, q: ListOrdersQuery) {
    const where: Prisma.OrderWhereInput = {
      organizationId,
      status: q.status?.length ? { in: q.status } : undefined,
      shopId: q.shopId?.length ? { in: q.shopId } : undefined,
      shop: q.marketplace?.length ? { marketplace: { in: q.marketplace } } : undefined,
      paymentStatus: q.paymentStatus?.length ? { in: q.paymentStatus } : undefined,
      assigneeId: q.assigneeId,
      customerId: q.customerId,
      placedAt: q.from || q.to ? { gte: q.from, lte: q.to } : undefined,
      ...(q.parcel ? { AND: [parcelWhere(this.prisma, q.parcel)] } : {}),
    };
    if (q.q) {
      const phone = normalizePhone(q.q);
      where.OR = [
        { number: { contains: q.q, mode: 'insensitive' } },
        { externalId: q.q },
        { customerName: { contains: q.q, mode: 'insensitive' } },
        { customerEmail: { contains: q.q, mode: 'insensitive' } },
        { trackingNumber: q.q },
        ...(phone ? [{ customerPhone: { contains: phone.slice(-9) } }] : []),
      ];
    }
    const desc = q.sort.startsWith('-');
    const field = q.sort.replace('-', '') as 'placedAt' | 'total';
    const [items, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        orderBy: [{ [field]: desc ? 'desc' : 'asc' }, { id: 'desc' }],
        ...toSkipTake(q),
        select: {
          id: true,
          number: true,
          status: true,
          externalStatus: true,
          paymentStatus: true,
          total: true,
          currency: true,
          customerName: true,
          customerPhone: true,
          customerId: true,
          outcome: true,
          trackingNumber: true,
          deliveryProvider: true,
          deliveryMethod: true,
          parcelNumber: true,
          parcelCode: true,
          parcelStatus: true,
          codAmount: true,
          codPaidAt: true,
          codNumber: true,
          returnArrivedAt: true,
          returnReceivedAt: true,
          returnPlace: true,
          placedAt: true,
          assigneeId: true,
          shop: { select: { id: true, name: true, marketplace: true } },
          // Enough to see what was bought without opening the order.
          items: { select: { id: true, name: true, imageUrl: true, quantity: true, product: { select: { imageUrl: true } } }, orderBy: { id: 'asc' }, take: 3 },
          _count: { select: { items: true } },
        },
      }),
      this.prisma.order.count({ where }),
    ]);
    const history = await buyerOrders(this.prisma, organizationId, items.map((o) => o.customerId));
    const rows = items.map(({ customerId, items, ...o }) => ({ ...o, items: items.map(({ product, ...i }) => ({ ...i, imageUrl: i.imageUrl ?? product?.imageUrl ?? null })), buyer: customerId ? assessBuyer(history.get(customerId) ?? [], o.id) : null }));
    return { items: rows, total, page: q.page, pageSize: q.pageSize };
  }

  async get(organizationId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, organizationId },
      omit: { raw: true },
      include: {
        shop: { select: { id: true, name: true, marketplace: true, writeLocked: true, pushTracking: true } },
        customer: { select: { id: true, name: true, phone: true, email: true, _count: { select: { orders: true } } } },
        items: { include: { product: { select: { id: true, sku: true, name: true, cost: true, stockOnHand: true, stockReserved: true } } } },
        events: { orderBy: { createdAt: 'desc' } },
        waybill: true,
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    const userIds = [...new Set([...order.events.map((e) => e.userId), order.assigneeId].filter((v): v is string => Boolean(v)))];
    const users = userIds.length ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const history = order.customerId ? (await buyerOrders(this.prisma, organizationId, [order.customerId])).get(order.customerId) : undefined;
    return { ...order, buyer: assessBuyer(history ?? [], order.id), profit: await this.profit(order), allowedTransitions: ORDER_TRANSITIONS[order.status], users };
  }

  /**
   * What the order leaves after commission and purchase cost. Marketplaces that do
   * not report the commission per order (Rozetka) get an estimate from the listing.
   */
  private async profit(order: {
    shopId: string;
    subtotal: number;
    commission: number;
    items: { externalId: string | null; quantity: number; packSize: number; total: number; product: { cost: number } | null }[];
  }) {
    if (!order.items.length || order.items.some((i) => !i.product || i.product.cost <= 0)) return null;
    const cost = order.items.reduce((s, i) => s + i.product!.cost * i.packSize * i.quantity, 0);
    let commission = order.commission;
    let commissionSource: 'ACTUAL' | 'ESTIMATE' | 'UNKNOWN' = 'ACTUAL';
    if (!commission) {
      const externalIds = order.items.flatMap((i) => (i.externalId ? [i.externalId] : []));
      const listings = await this.prisma.listing.findMany({ where: { shopId: order.shopId, externalId: { in: externalIds } }, select: { externalId: true, commissionBp: true } });
      const rate = new Map(listings.map((l) => [l.externalId, l.commissionBp]));
      const known = order.items.every((i) => i.externalId && rate.get(i.externalId) != null);
      commissionSource = known ? 'ESTIMATE' : 'UNKNOWN';
      if (known) commission = order.items.reduce((s, i) => s + Math.round((i.total * rate.get(i.externalId!)!) / 10_000), 0);
    }
    return { amount: order.subtotal - commission - cost, cost, commission, commissionSource };
  }

  /**
   * Operator status change. The marketplace is updated first; if it refuses,
   * nothing changes locally, so CRM and marketplace never diverge silently.
   */
  async changeStatus(auth: AuthContext, id: string, input: z.infer<typeof changeStatusBody>) {
    const order = await this.findOwned(auth.organizationId, id);
    if (order.status === input.status) return this.get(auth.organizationId, id);
    if (!canTransition(order.status, input.status)) {
      throw new BadRequestException(`Cannot move order from ${order.status} to ${input.status}`);
    }

    const { shop, adapter, creds } = await this.shops.forShop(auth.organizationId, order.shopId);
    let externalStatus = order.externalStatus;
    try {
      assertWritable(shop);
      const pushed = await adapter.pushOrderStatus(creds, order.externalId, input.status, { cancelReason: input.cancelReason, cancelText: input.cancelText, trackingNumber: order.trackingNumber });
      if (pushed) externalStatus = pushed;
    } catch (err) {
      throw await this.marketplaceFailure(err, order.shopId);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id }, data: { status: input.status, externalStatus } });
      await tx.orderEvent.create({
        data: { orderId: id, userId: auth.userId, type: 'STATUS_CHANGED', data: { from: order.status, to: input.status, externalStatus, cancelReason: input.cancelReason } },
      });
      await this.stock.reconcileOrder(tx, id, { userId: auth.userId });
      await this.audit.record(auth, { action: 'order.status_changed', entityType: 'Order', entityId: id, data: { from: order.status, to: input.status } }, tx);
    });
    return this.get(auth.organizationId, id);
  }

  async setTracking(auth: AuthContext, id: string, input: z.infer<typeof trackingBody>) {
    const order = await this.findOwned(auth.organizationId, id);
    const { shop, adapter, creds } = await this.shops.forShop(auth.organizationId, order.shopId);
    const provider = input.provider ?? order.deliveryProvider ?? null;
    // A locked shop gets nothing, unless its owner let numbers through: the number stays here, for the parcel's status and the sticker.
    const local = shop.writeLocked && !shop.pushTracking;
    if (adapter.capabilities.tracking && !local) {
      try {
        await adapter.pushTracking(creds, order.externalId, input.trackingNumber, provider);
      } catch (err) {
        throw await this.marketplaceFailure(err, order.shopId);
      }
    }
    await this.prisma.$transaction([
      this.prisma.order.update({ where: { id }, data: { trackingNumber: input.trackingNumber, deliveryProvider: provider } }),
      this.prisma.orderEvent.create({ data: { orderId: id, userId: auth.userId, type: 'TRACKING_SET', data: { trackingNumber: input.trackingNumber, provider, ...(local ? { local } : {}) } } }),
    ]);
    return this.get(auth.organizationId, id);
  }

  /**
   * The buyer has collected the parcel: tell the marketplace the order is done. Runs without a person, so only for
   * shops where it was switched on, and a few attempts at most. Returns whether the order was completed.
   */
  async completeCollected(id: string): Promise<boolean> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id }, omit: { raw: true } });
    const { shop, adapter, creds } = await this.shops.forShop(order.organizationId, order.shopId);
    if (!shop.autoComplete || shop.writeLocked || shop.status !== 'ACTIVE' || !COMPLETABLE.includes(order.status) || order.completeTries >= MAX_COMPLETE_TRIES) return false;
    // Claimed first: with two processes only one of them sends.
    const { count } = await this.prisma.order.updateMany({ where: { id, status: order.status, completeTries: order.completeTries }, data: { completeTries: { increment: 1 } } });
    if (!count) return false;
    let pushed: string | null;
    try {
      pushed = await adapter.pushOrderStatus(creds, order.externalId, 'COMPLETED', { trackingNumber: order.trackingNumber });
    } catch (err) {
      throw await this.marketplaceFailure(err, order.shopId);
    }
    // Rozetka closes orders with a tracking number itself; the next sync brings that.
    if (!pushed) return false;
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id }, data: { status: 'COMPLETED', externalStatus: pushed } });
      await tx.orderEvent.create({ data: { orderId: id, type: 'STATUS_CHANGED', data: { from: order.status, to: 'COMPLETED', externalStatus: pushed, source: 'parcel' } } });
      await this.stock.reconcileOrder(tx, id);
    });
    return true;
  }

  async addNote(auth: AuthContext, id: string, text: string) {
    await this.findOwned(auth.organizationId, id);
    return this.prisma.orderEvent.create({ data: { orderId: id, userId: auth.userId, type: 'NOTE', data: { text } } });
  }

  /** By hand only what Nova Poshta has not confirmed itself: its own "paid out" is never taken back here. */
  async markCodPaid(auth: AuthContext, id: string, paid: boolean) {
    const order = await this.findOwned(auth.organizationId, id);
    if (paid && !order.codPaidAt) {
      await this.prisma.order.update({ where: { id }, data: { codPaidAt: new Date(), codPaidBy: auth.userId } });
    } else if (!paid && order.codPaidAt) {
      if (!order.codPaidBy) throw new BadRequestException('Нова Пошта сама показує, що гроші видано.');
      await this.prisma.order.update({ where: { id }, data: { codPaidAt: null, codPaidBy: null } });
    } else {
      return this.get(auth.organizationId, id);
    }
    await this.audit.record(auth, { action: paid ? 'order.cod_paid' : 'order.cod_unpaid', entityType: 'Order', entityId: id });
    return this.get(auth.organizationId, id);
  }

  async update(auth: AuthContext, id: string, input: z.infer<typeof updateOrderBody>) {
    const order = await this.findOwned(auth.organizationId, id);
    if (input.assigneeId) {
      const member = await this.prisma.membership.findUnique({
        where: { userId_organizationId: { userId: input.assigneeId, organizationId: auth.organizationId } },
      });
      if (!member) throw new BadRequestException('Assignee is not a member of this organization');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id }, data: { managerNote: input.managerNote, assigneeId: input.assigneeId } });
      if (input.assigneeId !== undefined && input.assigneeId !== order.assigneeId) {
        await tx.orderEvent.create({ data: { orderId: id, userId: auth.userId, type: 'ASSIGNED', data: { assigneeId: input.assigneeId } } });
      }
    });
    return this.get(auth.organizationId, id);
  }

  meta() {
    return { transitions: ORDER_TRANSITIONS satisfies Record<OrderStatus, readonly OrderStatus[]> };
  }

  private async findOwned(organizationId: string, id: string) {
    const order = await this.prisma.order.findFirst({ where: { id, organizationId }, omit: { raw: true } });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  /** Translate marketplace failures into user-facing errors; a rejected token also flags the shop. */
  private async marketplaceFailure(err: unknown, shopId: string) {
    if (err instanceof MarketplaceAuthError) {
      await this.prisma.shop.update({ where: { id: shopId }, data: { status: 'AUTH_ERROR', lastError: err.message } });
      return new BadGatewayException('Маркетплейс відхилив токен магазину. Оновіть токен у розділі «Магазини». У CRM нічого не змінено.');
    }
    if (err instanceof MarketplaceError) {
      if (err.status === 400) return new BadRequestException(err.message);
      return new BadGatewayException(`Маркетплейс не прийняв зміну, у CRM нічого не змінено. ${err.message}`);
    }
    return err as Error;
  }
}
