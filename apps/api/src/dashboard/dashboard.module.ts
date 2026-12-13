import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { daysBetween, kyivDay, kyivDayStart } from '../common/kyiv-time.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import { INITIAL_ORDERS_DAYS } from '../marketplaces/marketplace.types.js';
import { OPEN_STATUSES } from '../orders/order-status.js';

const DAY = 86_400_000;
const query = z.object({
  days: z.coerce.number().int().min(1).max(365).default(30),
  /** A calendar month, "2026-11"; takes the place of `days`. */
  month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/).optional(),
});
const EXCLUDED = ['CANCELED', 'RETURNED'] as const;

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(organizationId: string, { days, month }: z.infer<typeof query>) {
    const { from, to } = period(days, month);
    const [since, until] = [kyivDayStart(from), kyivDayStart(addDays(to, 1))];
    const baseWhere = { organizationId, placedAt: { gte: since, lt: until } };

    const [first, totals, byStatus, byShopRaw, shops, unread, lowStock, daily] = await Promise.all([
      this.prisma.order.aggregate({ where: { organizationId }, _min: { placedAt: true } }),
      this.prisma.order.aggregate({ where: { ...baseWhere, status: { notIn: [...EXCLUDED] } }, _sum: { total: true, commission: true }, _count: true }),
      this.prisma.order.groupBy({ by: ['status'], where: baseWhere, _count: true }),
      this.prisma.order.groupBy({ by: ['shopId'], where: { ...baseWhere, status: { notIn: [...EXCLUDED] } }, _sum: { total: true }, _count: true }),
      this.prisma.shop.findMany({ where: { organizationId }, select: { id: true, name: true, marketplace: true, status: true, lastError: true, createdAt: true } }),
      this.prisma.conversation.count({ where: { organizationId, status: 'OPEN', unreadCount: { gt: 0 } } }),
      this.prisma.product.count({ where: { organizationId, isArchived: false, stockOnHand: { lte: 3 } } }),
      // Day buckets in Kyiv time so "today" matches the merchant's day. The column holds UTC without saying so.
      this.prisma.$queryRaw<{ day: string; orders: bigint; revenue: bigint | null }[]>`
        SELECT to_char("placedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Kyiv', 'YYYY-MM-DD') AS day,
               count(*) AS orders,
               sum(total) FILTER (WHERE status NOT IN ('CANCELED', 'RETURNED')) AS revenue
        FROM "Order"
        WHERE "organizationId" = ${organizationId}::uuid AND "placedAt" >= ${since} AND "placedAt" < ${until}
        GROUP BY 1 ORDER BY 1`,
    ]);

    const openOrders = await this.prisma.order.count({ where: { organizationId, status: { in: [...OPEN_STATUSES] } } });
    const shopById = new Map(shops.map(({ createdAt: _, ...s }) => [s.id, s]));
    const byDay = new Map(daily.map((d) => [d.day, d]));
    // Older orders of a shop were never loaded, so a period before this day may miss some.
    const completeFrom = shops.length ? kyivDay(new Date(Math.max(...shops.map((s) => s.createdAt.getTime())) - INITIAL_ORDERS_DAYS * DAY)) : null;
    const revenue = totals._sum.total ?? 0;

    return {
      from,
      to,
      firstMonth: kyivDay(first._min.placedAt ?? new Date()).slice(0, 7),
      completeFrom: completeFrom && completeFrom > from ? completeFrom : null,
      orders: totals._count,
      revenue,
      commission: totals._sum.commission ?? 0,
      averageOrderValue: totals._count ? Math.round(revenue / totals._count) : 0,
      openOrders,
      unreadConversations: unread,
      lowStockProducts: lowStock,
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
      byShop: byShopRaw
        .map((s) => ({ shop: shopById.get(s.shopId) ?? null, orders: s._count, revenue: s._sum.total ?? 0 }))
        .sort((a, b) => b.revenue - a.revenue),
      daily: daysBetween(from, to).map((day) => ({ day, orders: Number(byDay.get(day)?.orders ?? 0), revenue: Number(byDay.get(day)?.revenue ?? 0) })),
      shopsWithErrors: [...shopById.values()].filter((s) => s.status !== 'ACTIVE' || s.lastError),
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
