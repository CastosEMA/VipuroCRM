import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { daysBetween, kyivDay, kyivDayStart } from '../common/kyiv-time.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Marketplace } from '../generated/prisma/enums.js';
import { INITIAL_ORDERS_DAYS } from '../marketplaces/marketplace.types.js';
import { OPEN_STATUSES } from '../orders/order-status.js';
import { parcelWhere } from '../orders/orders.service.js';
import { HISTORY_KEY } from '../sync/sync.constants.js';
import { losses } from './losses.js';

const DAY = 86_400_000;
const query = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  /** A calendar month, "2026-11"; takes the place of `days`. */
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional(),
});
const EXCLUDED = ['CANCELED', 'RETURNED'] as const;
/** Nova Poshta promises the money within a day; after this long it is worth a look. */
export const COD_LATE_DAYS = 3;

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(organizationId: string, { days, month }: z.infer<typeof query>) {
    const { from, to } = period(days, month);
    const [since, until] = [kyivDayStart(from), kyivDayStart(addDays(to, 1))];
    const baseWhere = { organizationId, placedAt: { gte: since, lt: until } };

    const [first, totals, byStatus, byShopRaw, shops, unread, lowStock, daily, lost] = await Promise.all([
      this.prisma.order.aggregate({ where: { organizationId }, _min: { placedAt: true } }),
      this.prisma.order.aggregate({ where: { ...baseWhere, status: { notIn: [...EXCLUDED] } }, _sum: { total: true }, _count: true }),
      this.prisma.order.groupBy({ by: ['status'], where: baseWhere, _count: true }),
      this.prisma.order.groupBy({ by: ['shopId'], where: { ...baseWhere, status: { notIn: [...EXCLUDED] } }, _sum: { total: true }, _count: true }),
      this.prisma.shop.findMany({ where: { organizationId }, select: { id: true, name: true, marketplace: true, status: true, lastError: true, createdAt: true, syncState: true } }),
      this.prisma.conversation.count({ where: { organizationId, status: 'OPEN', unreadCount: { gt: 0 } } }),
      this.prisma.product.count({ where: { organizationId, isArchived: false, stockOnHand: { lte: 3 } } }),
      // Day buckets in Kyiv time so "today" matches the merchant's day. The column holds UTC without saying so.
      this.prisma.$queryRaw<{ day: string; marketplace: Marketplace; orders: bigint; revenue: bigint }[]>`
        SELECT to_char(o."placedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Kyiv', 'YYYY-MM-DD') AS day,
               s.marketplace::text AS marketplace,
               count(*) AS orders,
               sum(o.total) AS revenue
        FROM "Order" o JOIN "Shop" s ON s.id = o."shopId"
        WHERE o."organizationId" = ${organizationId}::uuid AND o."placedAt" >= ${since} AND o."placedAt" < ${until}
          AND o.status NOT IN ('CANCELED', 'RETURNED')
        GROUP BY 1, 2`,
      losses(this.prisma, organizationId, since, until),
    ]);

    const openOrders = await this.prisma.order.count({ where: { organizationId, status: { in: [...OPEN_STATUSES] } } });
    const parcels = await this.parcels(organizationId);
    const shopById = new Map(shops.map(({ createdAt: _, syncState: __, ...s }) => [s.id, s]));
    const byDay = new Map<string, typeof daily>();
    for (const d of daily) byDay.set(d.day, [...(byDay.get(d.day) ?? []), d]);
    // Past orders arrive in the background: a period before this day may still miss some.
    const loadedSince = (s: (typeof shops)[number]) => {
      const reached = (s.syncState as Record<string, string> | null)?.[HISTORY_KEY];
      return reached ? Date.parse(reached) : s.createdAt.getTime() - INITIAL_ORDERS_DAYS * DAY;
    };
    const completeFrom = shops.length ? kyivDay(new Date(Math.max(...shops.map(loadedSince)))) : null;
    const revenue = totals._sum.total ?? 0;

    return {
      from,
      to,
      firstMonth: kyivDay(first._min.placedAt ?? new Date()).slice(0, 7),
      completeFrom: completeFrom && completeFrom > from ? completeFrom : null,
      orders: totals._count,
      revenue,
      // With Rozetka's, which is only known from the listings.
      commission: lost.commission.amount,
      losses: lost,
      averageOrderValue: totals._count ? Math.round(revenue / totals._count) : 0,
      openOrders,
      unreadConversations: unread,
      lowStockProducts: lowStock,
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
      byShop: byShopRaw
        .map((s) => ({ shop: shopById.get(s.shopId) ?? null, orders: s._count, revenue: s._sum.total ?? 0 }))
        .sort((a, b) => b.revenue - a.revenue),
      daily: daysBetween(from, to).map((day) => {
        const parts = (byDay.get(day) ?? []).map((p) => ({ marketplace: p.marketplace, orders: Number(p.orders), revenue: Number(p.revenue) }));
        return { day, orders: parts.reduce((n, p) => n + p.orders, 0), revenue: parts.reduce((n, p) => n + p.revenue, 0), parts };
      }),
      shopsWithErrors: [...shopById.values()].filter((s) => s.status !== 'ACTIVE' || s.lastError),
      ...parcels,
    };
  }

  /** Not for the period but for now: money not in yet, and refused parcels waiting at the post office. */
  private async parcels(organizationId: string, now = new Date()) {
    const [money, returns] = await Promise.all([
      this.prisma.order.findMany({ where: { organizationId, ...parcelWhere(this.prisma, 'money') }, select: { parcelCode: true, codAmount: true, codCreatedAt: true, parcelReceivedAt: true, total: true } }),
      this.prisma.order.aggregate({ where: { organizationId, ...parcelWhere(this.prisma, 'returns') }, _count: true, _min: { returnArrivedAt: true } }),
    ]);
    const lateBefore = now.getTime() - COD_LATE_DAYS * DAY;
    const sent = money.filter((o) => o.parcelCode === 10);
    return {
      money: {
        count: money.length,
        /** What Nova Poshta sends, or the order's sum where it shows no transfer. */
        sum: money.reduce((s, o) => s + (o.codAmount ?? o.total), 0),
        late: sent.filter((o) => (o.codCreatedAt ?? o.parcelReceivedAt ?? now).getTime() < lateBefore).length,
        noTransfer: money.length - sent.length,
      },
      returns: { count: returns._count, oldest: returns._min.returnArrivedAt },
    };
  }
}

const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);

/** First and last calendar day in Kyiv: the last N days with today, or a month (the current one up to today). */
function period(days: number, month?: string) {
  const today = kyivDay(new Date());
  if (!month) return { from: addDays(today, 1 - days), to: today };
  const from = `${month}-01`;
  const last = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  return { from, to: from <= today && today < last ? today : last };
}

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  summary(@Auth() auth: AuthContext, @Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    return this.dashboard.summary(auth.organizationId, q);
  }
}

@Module({ controllers: [DashboardController], providers: [DashboardService] })
export class DashboardModule {}
