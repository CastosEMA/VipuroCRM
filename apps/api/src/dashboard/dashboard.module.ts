import { Controller, Get, Injectable, Module, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import { OPEN_STATUSES } from '../orders/order-status.js';

const query = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });
const EXCLUDED = ['CANCELED', 'RETURNED'] as const;

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(organizationId: string, days: number) {
    const since = new Date(Date.now() - days * 86_400_000);
    const baseWhere = { organizationId, placedAt: { gte: since } };

    const [totals, byStatus, byShopRaw, shops, unread, lowStock, daily] = await Promise.all([
      this.prisma.order.aggregate({ where: { ...baseWhere, status: { notIn: [...EXCLUDED] } }, _sum: { total: true, commission: true }, _count: true }),
      this.prisma.order.groupBy({ by: ['status'], where: baseWhere, _count: true }),
      this.prisma.order.groupBy({ by: ['shopId'], where: { ...baseWhere, status: { notIn: [...EXCLUDED] } }, _sum: { total: true }, _count: true }),
      this.prisma.shop.findMany({ where: { organizationId }, select: { id: true, name: true, marketplace: true, status: true, lastError: true } }),
      this.prisma.conversation.count({ where: { organizationId, status: 'OPEN', unreadCount: { gt: 0 } } }),
      this.prisma.product.count({ where: { organizationId, isArchived: false, stockOnHand: { lte: 3 } } }),
      // Day buckets in Kyiv time so "today" matches the merchant's day.
      this.prisma.$queryRaw<{ day: Date; orders: bigint; revenue: bigint | null }[]>`
        SELECT date_trunc('day', "placedAt" AT TIME ZONE 'Europe/Kyiv') AS day,
               count(*) AS orders,
               sum(total) FILTER (WHERE status NOT IN ('CANCELED', 'RETURNED')) AS revenue
        FROM "Order"
        WHERE "organizationId" = ${organizationId}::uuid AND "placedAt" >= ${since}
        GROUP BY 1 ORDER BY 1`,
    ]);

    const openOrders = await this.prisma.order.count({ where: { organizationId, status: { in: [...OPEN_STATUSES] } } });
    const shopById = new Map(shops.map((s) => [s.id, s]));
    const revenue = totals._sum.total ?? 0;

    return {
      periodDays: days,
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
      daily: daily.map((d) => ({ day: d.day.toISOString().slice(0, 10), orders: Number(d.orders), revenue: Number(d.revenue ?? 0) })),
      shopsWithErrors: shops.filter((s) => s.status !== 'ACTIVE' || s.lastError),
    };
  }
}

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  summary(@Auth() auth: AuthContext, @Query(new ZodPipe(query)) q: z.infer<typeof query>) {
    return this.dashboard.summary(auth.organizationId, q.days);
  }
}

@Module({ controllers: [DashboardController], providers: [DashboardService] })
export class DashboardModule {}
