import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { buyerOrders } from '../customers/buyer-history.js';
import { assessBuyer } from '../customers/buyer-history.rules.js';
import { PrismaService } from '../database/prisma.service.js';
import { TelegramApi, TelegramError } from './telegram.api.js';
import { chatText, isQuiet, largerPhoto, newOrderText, parcelText } from './telegram.format.js';
import { muteKey, type TelegramPrefs } from './telegram-links.service.js';

const EVERY_MS = 30_000;
/** After a long outage nobody needs yesterday's news. */
const WINDOW_MS = 24 * 3_600_000;
const REPLY_WAIT_MS = 10 * 60_000;
const KEEP_NOTICES_MS = 30 * 86_400_000;

interface Notice {
  key: string;
  kind: keyof TelegramPrefs;
  shopId: string;
  /** Things that happened before the person connected are not news; a waiting buyer still is. */
  at: Date | null;
  text: string;
  photo?: string | null;
  path: string;
  button: string;
}

/**
 * Looks at the database, not at sync events: a restart or a Telegram outage loses nothing.
 * TelegramNotice remembers what each person has been told, so nothing is said twice.
 */
@Injectable()
export class TelegramNotifier implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TelegramNotifier.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: TelegramApi,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (!this.api.configured || !this.env.SYNC_WORKERS_ENABLED) return;
    this.timer = setInterval(() => void this.safeTick(), EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async safeTick() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.tick();
    } catch (err) {
      this.logger.error(`Telegram notifications failed: ${(err as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  async tick(now = new Date()) {
    const links = await this.prisma.telegramLink.findMany({
      where: { chatId: { not: null }, membership: { user: { isActive: true } } },
      include: { membership: { select: { organizationId: true } } },
    });
    for (const organizationId of new Set(links.map((l) => l.membership.organizationId))) {
      const people = links.filter((l) => l.membership.organizationId === organizationId);
      const notices = [...(await this.newOrders(organizationId, now)), ...(await this.parcels(organizationId, now)), ...(await this.chats(organizationId, now))];
      if (!notices.length) continue;
      for (const link of people) await this.deliver(link, notices, now);
    }
    await this.prisma.telegramNotice.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - KEEP_NOTICES_MS) } } });
  }

  private async deliver(link: TelegramPrefs & { id: string; muted: string[]; chatId: string | null; connectedAt: Date | null }, notices: Notice[], now: Date) {
    const known = new Set(
      (await this.prisma.telegramNotice.findMany({ where: { linkId: link.id, key: { in: notices.map((n) => n.key) } }, select: { key: true } })).map((n) => n.key),
    );
    for (const n of notices) {
      if (known.has(n.key) || (n.at && link.connectedAt && n.at < link.connectedAt)) continue;
      const id = { linkId: link.id, key: n.key };
      // Claimed first: with two processes only one of them sends.
      const { count } = await this.prisma.telegramNotice.createMany({ data: [id], skipDuplicates: true });
      // A switched-off kind is remembered too, so switching it on does not bring a flood of old news.
      if (!count || !link[n.kind] || link.muted.includes(muteKey(n.kind, n.shopId))) continue;
      try {
        await this.send(link.chatId!, n, isQuiet(now));
      } catch (err) {
        const e = err instanceof TelegramError ? err : new TelegramError(0, (err as Error).message);
        if (e.gone) {
          await this.prisma.telegramLink.updateMany({ where: { id: link.id, chatId: link.chatId }, data: { chatId: null, connectedAt: null } });
          return;
        }
        this.logger.warn(`Notification not sent: ${e.message}`);
        if (!e.retryable) continue;
        await this.prisma.telegramNotice.deleteMany({ where: id });
        return; // the rest waits for the next round
      }
    }
  }

  private async send(chatId: string, n: Notice, quiet: boolean) {
    const origin = this.env.WEB_ORIGIN.split(',')[0]!.trim();
    const common = {
      chat_id: chatId,
      parse_mode: 'HTML',
      disable_notification: quiet,
      // Telegram refuses buttons that lead to localhost.
      ...(origin.startsWith('https://') ? { reply_markup: { inline_keyboard: [[{ text: n.button, url: origin + n.path }]] } } : {}),
    };
    if (n.photo?.startsWith('https://')) {
      for (const photo of new Set([largerPhoto(n.photo), n.photo])) {
        try {
          return await this.api.call('sendPhoto', { ...common, photo, caption: n.text });
        } catch (err) {
          // Telegram could not load the picture: the news matters more.
          if (!(err instanceof TelegramError && err.status === 400)) throw err;
        }
      }
    }
    return this.api.call('sendMessage', { ...common, text: n.text, link_preview_options: { is_disabled: true } });
  }

  private async newOrders(organizationId: string, now: Date): Promise<Notice[]> {
    const since = new Date(now.getTime() - WINDOW_MS);
    const orders = (
      await this.prisma.order.findMany({
        where: { organizationId, createdAt: { gt: since }, placedAt: { gt: since }, status: { in: ['NEW', 'CONFIRMED', 'PAID'] } },
        select: { ...orderFields, customerId: true, placedAt: true, createdAt: true, shop: { select: { name: true, marketplace: true, createdAt: true } } },
        orderBy: { placedAt: 'asc' },
      })
    ).filter((o) => o.placedAt >= o.shop.createdAt); // connecting a shop imports its past orders
    const history = await buyerOrders(this.prisma, organizationId, orders.map((o) => o.customerId));
    return orders.map((o) => ({
      key: `order:${o.id}`,
      kind: 'orders',
      shopId: o.shopId,
      at: o.createdAt,
      text: newOrderText(o, assessBuyer(history.get(o.customerId ?? '') ?? [], o.id, now)?.risky ?? false),
      photo: photoOf(o),
      path: `/orders/${o.id}`,
      button: 'Відкрити замовлення',
    }));
  }

  private async parcels(organizationId: string, now: Date): Promise<Notice[]> {
    const orders = await this.prisma.order.findMany({
      where: { organizationId, outcome: 'NOT_COLLECTED', outcomeAt: { gt: new Date(now.getTime() - WINDOW_MS) } },
      select: { ...orderFields, outcomeAt: true },
      orderBy: { outcomeAt: 'asc' },
    });
    return orders.map((o) => ({ key: `parcel:${o.id}`, kind: 'parcels', shopId: o.shopId, at: o.outcomeAt, text: parcelText(o), photo: photoOf(o), path: `/orders/${o.id}`, button: 'Відкрити замовлення' }));
  }

  /** Unread and unanswered for ten minutes. Opening the chat, here or on the marketplace, is enough to stay silent. */
  private async chats(organizationId: string, now: Date): Promise<Notice[]> {
    const conversations = await this.prisma.conversation.findMany({
      where: { organizationId, status: 'OPEN', unreadCount: { gt: 0 }, lastMessageAt: { gt: new Date(now.getTime() - WINDOW_MS) } },
      select: { id: true, title: true, shopId: true, shop: { select: { name: true, marketplace: true } } },
      orderBy: { lastMessageAt: 'asc' },
    });
    const notices: Notice[] = [];
    for (const c of conversations) {
      const reply = await this.prisma.message.findFirst({ where: { conversationId: c.id, direction: 'OUTBOUND', delivery: { not: 'FAILED' } }, orderBy: { sentAt: 'desc' }, select: { sentAt: true } });
      const waiting = { conversationId: c.id, direction: 'INBOUND' as const, kind: { not: 'SYSTEM' as const }, sentAt: reply ? { gt: reply.sentAt } : undefined };
      const first = await this.prisma.message.findFirst({ where: waiting, orderBy: { sentAt: 'asc' }, select: { id: true, sentAt: true } });
      if (!first || now.getTime() - first.sentAt.getTime() < REPLY_WAIT_MS) continue;
      const last = await this.prisma.message.findFirst({ where: { ...waiting, body: { not: null } }, orderBy: { sentAt: 'desc' }, select: { body: true } });
      notices.push({
        key: `chat:${first.id}`,
        kind: 'chats',
        shopId: c.shopId,
        at: null,
        text: chatText({ ...c, body: last?.body ?? null, waitingMinutes: Math.floor((now.getTime() - first.sentAt.getTime()) / 60_000) }),
        path: `/inbox/${c.id}`,
        button: 'Відповісти',
      });
    }
    return notices;
  }
}

const orderFields = {
  id: true,
  shopId: true,
  number: true,
  total: true,
  customerName: true,
  customerNote: true,
  shop: { select: { name: true, marketplace: true } },
  items: { select: { name: true, quantity: true, imageUrl: true, product: { select: { imageUrl: true } } }, orderBy: { id: 'asc' as const } },
} as const;

const photoOf = (o: { items: { imageUrl: string | null; product: { imageUrl: string | null } | null }[] }) => {
  const item = o.items.find((i) => i.imageUrl ?? i.product?.imageUrl);
  return item?.imageUrl ?? item?.product?.imageUrl ?? null;
};
