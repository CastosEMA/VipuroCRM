import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { pageQuery, toSkipTake } from '../common/pagination.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';

export const adminUsersQuery = pageQuery.extend({ q: z.string().trim().max(120).optional() });

/** The service owner's view across every organization. The only place that reads without an organization filter. */
@Injectable()
export class PlatformAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async users({ q, ...page }: z.infer<typeof adminUsersQuery>) {
    const like = { contains: q, mode: 'insensitive' as const };
    const where: Prisma.UserWhereInput = q ? { OR: [{ email: like }, { name: like }, { memberships: { some: { organization: { name: like } } } }] } : {};
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...toSkipTake(page),
        select: {
          id: true,
          name: true,
          email: true,
          isActive: true,
          isPlatformAdmin: true,
          createdAt: true,
          // Their own visits only, not ours in their name.
          sessions: { where: { impersonatorId: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
          memberships: {
            orderBy: { createdAt: 'asc' },
            select: {
              role: true,
              organization: {
                select: { id: true, name: true, shops: { select: { id: true, name: true, marketplace: true, status: true } }, _count: { select: { orders: true } } },
              },
            },
          },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    const items = rows.map(({ sessions, ...u }) => ({ ...u, lastSeenAt: sessions[0]?.createdAt ?? null }));
    return { items, total, page: page.page, pageSize: page.pageSize };
  }
}
