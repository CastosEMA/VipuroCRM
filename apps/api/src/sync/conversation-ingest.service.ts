import { Injectable } from '@nestjs/common';
import { resolveCustomer } from '../customers/customer-resolver.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { NormalizedConversation } from '../marketplaces/marketplace.types.js';
import type { IngestResult, IngestShop } from './order-ingest.service.js';

@Injectable()
export class ConversationIngestService {
  constructor(private readonly prisma: PrismaService) {}

  async ingest(shop: IngestShop, c: NormalizedConversation): Promise<IngestResult> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.conversation.findUnique({
        where: { shopId_externalId: { shopId: shop.id, externalId: c.externalId } },
        select: { id: true, customerId: true, externalUserId: true },
      });
      const customerId =
        existing?.customerId ?? (c.customerPhone ? await resolveCustomer(tx, shop.organizationId, { name: c.title, phone: c.customerPhone, email: null }) : null);

      const conversation = await tx.conversation.upsert({
        where: { shopId_externalId: { shopId: shop.id, externalId: c.externalId } },
        create: {
          organizationId: shop.organizationId,
          shopId: shop.id,
          externalId: c.externalId,
          externalUserId: c.externalUserId,
          title: c.title,
          customerId,
          status: c.archived ? 'ARCHIVED' : 'OPEN',
        },
        update: {
          title: c.title,
          externalUserId: c.externalUserId ?? existing?.externalUserId,
          customerId,
          status: c.archived ? 'ARCHIVED' : 'OPEN',
        },
      });

      let inserted = 0;
      if (c.messages.length) {
        const res = await tx.message.createMany({
          data: c.messages.map((m) => ({
            conversationId: conversation.id,
            externalId: m.externalId,
            direction: m.direction,
            kind: m.kind,
            body: m.body,
            authorName: m.authorName,
            payload: (m.payload ?? undefined) as Prisma.InputJsonValue | undefined,
            isRead: m.isRead,
            sentAt: m.sentAt,
          })),
          skipDuplicates: true,
        });
        inserted = res.count;
        // Read state can change remotely (read in the marketplace cabinet).
        const readIds = c.messages.filter((m) => m.isRead && m.direction === 'INBOUND').map((m) => m.externalId);
        if (readIds.length) {
          await tx.message.updateMany({ where: { conversationId: conversation.id, externalId: { in: readIds }, isRead: false }, data: { isRead: true } });
        }
      }

      const [unreadCount, last] = await Promise.all([
        tx.message.count({ where: { conversationId: conversation.id, direction: 'INBOUND', isRead: false } }),
        tx.message.findFirst({
          where: { conversationId: conversation.id, body: { not: null } },
          orderBy: { sentAt: 'desc' },
          select: { body: true, sentAt: true },
        }),
      ]);
      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          unreadCount,
          lastMessageAt: last?.sentAt ?? c.lastMessageAt,
          lastMessageText: last?.body?.slice(0, 300) ?? null,
        },
      });

      if (!existing) return 'created';
      return inserted > 0 ? 'updated' : 'unchanged';
    });
  }
}
