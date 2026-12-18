import { Body, Controller, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { Auth } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { pageQuery, toSkipTake } from '../common/pagination.js';
import { normalizePhone } from '../common/phone.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import { buyerOrders } from './buyer-history.js';
import { assessBuyer } from './buyer-history.rules.js';
import type { Prisma } from '../generated/prisma/client.js';

const listQuery = pageQuery.extend({ q: z.string().trim().max(100).optional(), tag: z.string().max(40).optional() });
const customerBody = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.email().nullable().optional(),
  note: z.string().max(4000).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string, q: z.infer<typeof listQuery>) {
    const where: Prisma.CustomerWhereInput = { organizationId, tags: q.tag ? { has: q.tag } : undefined };
    if (q.q) {
      const phone = normalizePhone(q.q);
      where.OR = [
        { name: { contains: q.q, mode: 'insensitive' } },
        { email: { contains: q.q, mode: 'insensitive' } },
        ...(phone ? [{ phone: { contains: phone.slice(-9) } }] : []),
      ];
    }
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({ where, orderBy: { createdAt: 'desc' }, ...toSkipTake(q), include: { _count: { select: { orders: true } } } }),
      this.prisma.customer.count({ where }),
    ]);
    // Lifetime value over non-canceled orders.
    const stats = rows.length
      ? await this.prisma.order.groupBy({
          by: ['customerId'],
          where: { organizationId, customerId: { in: rows.map((r) => r.id) }, status: { notIn: ['CANCELED', 'RETURNED'] } },
          _sum: { total: true },
          _max: { placedAt: true },
        })
      : [];
    const byId = new Map(stats.map((s) => [s.customerId, s]));
    const items = rows.map((r) => ({ ...r, lifetimeValue: byId.get(r.id)?._sum.total ?? 0, lastOrderAt: byId.get(r.id)?._max.placedAt ?? null }));
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  async get(organizationId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, organizationId },
      include: {
        orders: { orderBy: { placedAt: 'desc' }, take: 50, select: { id: true, number: true, status: true, total: true, currency: true, placedAt: true, shop: { select: { name: true, marketplace: true } } } },
        conversations: { orderBy: { lastMessageAt: 'desc' }, take: 20, select: { id: true, title: true, lastMessageAt: true, lastMessageText: true, shop: { select: { name: true, marketplace: true } } } },
      },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    const agg = await this.prisma.order.aggregate({
      where: { organizationId, customerId: id, status: { notIn: ['CANCELED', 'RETURNED'] } },
      _sum: { total: true },
      _count: true,
    });
    const buyer = assessBuyer((await buyerOrders(this.prisma, organizationId, [id])).get(id) ?? []);
    return { ...customer, buyer, lifetimeValue: agg._sum.total ?? 0, completedOrders: agg._count };
  }

  async create(auth: AuthContext, input: z.infer<typeof customerBody>) {
    const customer = await this.prisma.customer.create({
      data: { organizationId: auth.organizationId, name: input.name, phone: normalizePhone(input.phone), email: input.email, note: input.note, tags: input.tags ?? [] },
    });
    await this.audit.record(auth, { action: 'customer.created', entityType: 'Customer', entityId: customer.id });
    return customer;
  }

  async update(auth: AuthContext, id: string, input: Partial<z.infer<typeof customerBody>>) {
    const found = await this.prisma.customer.findFirst({ where: { id, organizationId: auth.organizationId }, select: { id: true } });
    if (!found) throw new NotFoundException('Customer not found');
    const customer = await this.prisma.customer.update({
      where: { id },
      data: { ...input, phone: input.phone === undefined ? undefined : normalizePhone(input.phone) },
    });
    await this.audit.record(auth, { action: 'customer.updated', entityType: 'Customer', entityId: id });
    return customer;
  }
}

@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.customers.list(auth.organizationId, q);
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.customers.get(auth.organizationId, id);
  }

  @Post()
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(customerBody)) body: z.infer<typeof customerBody>) {
    return this.customers.create(auth, body);
  }

  @Patch(':id')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(customerBody.partial())) body: Partial<z.infer<typeof customerBody>>) {
    return this.customers.update(auth, id, body);
  }
}

@Module({ controllers: [CustomersController], providers: [CustomersService] })
export class CustomersModule {}
