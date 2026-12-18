import { BadGatewayException, Body, Controller, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth } from '../auth/decorators.js';
import type { AuthContext } from '../auth/auth.types.js';
import { pageQuery, toSkipTake } from '../common/pagination.js';
import { ZodPipe } from '../common/zod.js';
import { PrismaService } from '../database/prisma.service.js';
import { buyerOrders } from '../customers/buyer-history.js';
import { assessBuyer } from '../customers/buyer-history.rules.js';
import { MarketplaceError } from '../marketplaces/marketplace.types.js';
import type { Prisma } from '../generated/prisma/client.js';
import { ShopCredentialsService } from '../shops/shop-credentials.service.js';

const listQuery = pageQuery.extend({
  shopId: z.uuid().optional(),
  status: z.enum(['OPEN', 'ARCHIVED']).default('OPEN'),
  unread: z.stringbool().optional(),
  assigneeId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
});
const messagesQuery = z.object({ before: z.coerce.date().optional(), limit: z.coerce.number().int().min(1).max(200).default(100) });
const replyBody = z.object({ body: z.string().trim().min(1).max(4000) });
const updateBody = z.object({ status: z.enum(['OPEN', 'ARCHIVED']).optional(), assigneeId: z.uuid().nullable().optional() });

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shops: ShopCredentialsService,
  ) {}

  async list(organizationId: string, q: z.infer<typeof listQuery>) {
    const where: Prisma.ConversationWhereInput = {
      organizationId,
      shopId: q.shopId,
      status: q.status,
      assigneeId: q.assigneeId,
      unreadCount: q.unread ? { gt: 0 } : undefined,
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { lastMessageText: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [items, total, unreadTotal] = await this.prisma.$transaction([
      this.prisma.conversation.findMany({
        where,
        orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
        ...toSkipTake(q),
        include: { shop: { select: { id: true, name: true, marketplace: true } }, customer: { select: { id: true, name: true, phone: true } } },
      }),
      this.prisma.conversation.count({ where }),
      this.prisma.conversation.count({ where: { organizationId, status: 'OPEN', unreadCount: { gt: 0 } } }),
    ]);
    return { items, total, unreadTotal, page: q.page, pageSize: q.pageSize };
  }

  async get(organizationId: string, id: string) {
    const c = await this.prisma.conversation.findFirst({
      where: { id, organizationId },
      include: {
        shop: { select: { id: true, name: true, marketplace: true } },
        customer: {
          select: { id: true, name: true, phone: true, email: true, orders: { orderBy: { placedAt: 'desc' }, take: 5, select: { id: true, number: true, status: true, total: true, placedAt: true } } },
        },
      },
    });
    if (!c) throw new NotFoundException('Conversation not found');
    if (!c.customer) return c;
    const buyer = assessBuyer((await buyerOrders(this.prisma, organizationId, [c.customer.id])).get(c.customer.id) ?? []);
    return { ...c, customer: { ...c.customer, buyer } };
  }

  async messages(organizationId: string, id: string, q: z.infer<typeof messagesQuery>) {
    await this.ensure(organizationId, id);
    const rows = await this.prisma.message.findMany({
      where: { conversationId: id, sentAt: q.before ? { lt: q.before } : undefined },
      orderBy: { sentAt: 'desc' },
      take: q.limit,
    });
    return rows.reverse();
  }

  /** Sends through the marketplace. Stored as PENDING first so a failure is visible and retryable. */
  async reply(auth: AuthContext, id: string, body: string) {
    const conversation = await this.ensure(auth.organizationId, id);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId }, select: { name: true } });
    const message = await this.prisma.message.create({
      data: { conversationId: id, direction: 'OUTBOUND', kind: 'TEXT', body, authorName: user.name, authorUserId: auth.userId, isRead: true, delivery: 'PENDING', sentAt: new Date() },
    });
    try {
      const { adapter, creds } = await this.shops.forShop(auth.organizationId, conversation.shopId);
      const sent = await adapter.sendMessage(creds, { externalId: conversation.externalId, externalUserId: conversation.externalUserId }, body);
      const [updated] = await this.prisma.$transaction([
        this.prisma.message.update({ where: { id: message.id }, data: { delivery: 'SENT', externalId: sent.externalId } }),
        this.prisma.conversation.update({ where: { id }, data: { lastMessageAt: message.sentAt, lastMessageText: body.slice(0, 300) } }),
      ]);
      return updated;
    } catch (err) {
      await this.prisma.message.update({ where: { id: message.id }, data: { delivery: 'FAILED' } });
      // A dropped connection or a 5xx may come after the marketplace has already accepted the message.
      const unsure = err instanceof MarketplaceError && err.retryable && err.status !== 429;
      throw new BadGatewayException(
        unsure
          ? 'Невідомо, чи повідомлення дійшло: маркетплейс не відповів. Зачекайте хвилину й перевірте чат, перш ніж надсилати ще раз.'
          : `Повідомлення не надіслано. ${(err as Error).message}`,
      );
    }
  }

  async markRead(organizationId: string, id: string) {
    await this.ensure(organizationId, id);
    await this.prisma.$transaction([
      this.prisma.message.updateMany({ where: { conversationId: id, direction: 'INBOUND', isRead: false }, data: { isRead: true } }),
      this.prisma.conversation.update({ where: { id }, data: { unreadCount: 0 } }),
    ]);
  }

  async update(organizationId: string, id: string, input: z.infer<typeof updateBody>) {
    await this.ensure(organizationId, id);
    if (input.assigneeId) {
      const m = await this.prisma.membership.findUnique({ where: { userId_organizationId: { userId: input.assigneeId, organizationId } } });
      if (!m) throw new NotFoundException('Assignee not found');
    }
    return this.prisma.conversation.update({ where: { id }, data: input });
  }

  private async ensure(organizationId: string, id: string) {
    const c = await this.prisma.conversation.findFirst({ where: { id, organizationId } });
    if (!c) throw new NotFoundException('Conversation not found');
    return c;
  }
}

@Controller('conversations')
export class ConversationsController {
  constructor(private readonly conversations: ConversationsService) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query(new ZodPipe(listQuery)) q: z.infer<typeof listQuery>) {
    return this.conversations.list(auth.organizationId, q);
  }

  @Get(':id')
  get(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.conversations.get(auth.organizationId, id);
  }

  @Get(':id/messages')
  messages(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query(new ZodPipe(messagesQuery)) q: z.infer<typeof messagesQuery>) {
    return this.conversations.messages(auth.organizationId, id, q);
  }

  @Post(':id/messages')
  reply(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(replyBody)) body: z.infer<typeof replyBody>) {
    return this.conversations.reply(auth, id, body.body);
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    if (auth.impersonatorId) return; // our look at a chat must not hide new messages from its owner
    await this.conversations.markRead(auth.organizationId, id);
  }

  @Patch(':id')
  update(@Auth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateBody)) body: z.infer<typeof updateBody>) {
    return this.conversations.update(auth.organizationId, id, body);
  }
}

@Module({ controllers: [ConversationsController], providers: [ConversationsService] })
export class ConversationsModule {}
