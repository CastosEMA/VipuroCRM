import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { TelegramApi } from './telegram.api.js';
import { esc } from './telegram.format.js';

const CODE_TTL_MS = 15 * 60_000;

export interface TelegramPrefs {
  orders: boolean;
  chats: boolean;
  parcels: boolean;
}

/** One kind of news from one shop, on or off. */
export interface TelegramShopPref {
  shopId: string;
  kind: keyof TelegramPrefs;
  on: boolean;
}
export const muteKey = (kind: keyof TelegramPrefs, shopId: string) => `${kind}:${shopId}`;

/** One person in one organization = one link. It disappears together with the membership. */
@Injectable()
export class TelegramLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly api: TelegramApi,
    private readonly audit: AuditService,
  ) {}

  async status(auth: AuthContext) {
    const [link, shops] = await Promise.all([
      this.prisma.telegramLink.findFirst({ where: { membership: this.mine(auth) } }),
      this.prisma.shop.findMany({ where: { organizationId: auth.organizationId }, select: { id: true, name: true, marketplace: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    return {
      available: this.api.configured,
      connected: Boolean(link?.chatId),
      connectedAt: link?.chatId ? link.connectedAt : null,
      orders: link?.orders ?? true,
      chats: link?.chats ?? true,
      parcels: link?.parcels ?? true,
      muted: link?.muted ?? [],
      shops,
    };
  }

  /** A one-time address that opens the bot; whoever presses "Start" there within 15 minutes gets the notifications. */
  async createCode(auth: AuthContext) {
    if (!this.api.configured) throw new ServiceUnavailableException('Бот ще не налаштований.');
    const username = await this.api.botUsername().catch(() => {
      throw new ServiceUnavailableException('Telegram зараз не відповідає. Спробуйте за хвилину.');
    });
    const { id: membershipId } = await this.prisma.membership.findFirstOrThrow({ where: this.mine(auth), select: { id: true } });
    const { token, hash } = CryptoService.randomToken(24); // Telegram allows 64 characters
    const code = { codeHash: hash, codeExpiresAt: new Date(Date.now() + CODE_TTL_MS) };
    await this.prisma.telegramLink.upsert({ where: { membershipId }, create: { membershipId, ...code }, update: code });
    return { url: `https://t.me/${username}?start=${token}` };
  }

  async setPrefs(auth: AuthContext, prefs: Partial<TelegramPrefs>) {
    const { count } = await this.prisma.telegramLink.updateMany({ where: { membership: this.mine(auth), chatId: { not: null } }, data: prefs });
    if (!count) throw new BadRequestException('Спершу підключіть Telegram');
    return this.status(auth);
  }

  async setShopPref(auth: AuthContext, { shopId, kind, on }: TelegramShopPref) {
    if (!(await this.prisma.shop.count({ where: { id: shopId, organizationId: auth.organizationId } }))) throw new NotFoundException('Магазин не знайдено');
    await this.prisma.$transaction(async (tx) => {
      const link = await tx.telegramLink.findFirst({ where: { membership: this.mine(auth), chatId: { not: null } }, select: { id: true } });
      if (!link) throw new BadRequestException('Спершу підключіть Telegram');
      // Two quick clicks must not undo each other.
      await tx.$queryRaw`SELECT 1 FROM "TelegramLink" WHERE "id" = ${link.id}::uuid FOR UPDATE`;
      const { muted } = await tx.telegramLink.findUniqueOrThrow({ where: { id: link.id }, select: { muted: true } });
      const key = muteKey(kind, shopId);
      const rest = muted.filter((m) => m !== key);
      await tx.telegramLink.update({ where: { id: link.id }, data: { muted: on ? rest : [...rest, key] } });
    });
    return this.status(auth);
  }

  async disconnect(auth: AuthContext) {
    const { count } = await this.prisma.telegramLink.deleteMany({ where: { membership: this.mine(auth) } });
    if (count) await this.audit.record(auth, { action: 'telegram.disconnected', entityType: 'user', entityId: auth.userId });
  }

  /** A text from a private chat with the bot. Returns the answer. */
  async handleText(chatId: string, text: string): Promise<string> {
    const [command, arg] = text.trim().split(/\s+/);
    if (command === '/start' && arg) return this.connect(chatId, arg);
    if (command === '/stop') {
      const { count } = await this.prisma.telegramLink.deleteMany({ where: { chatId } });
      return count ? 'Сповіщення вимкнено. Підключити знову можна в CRM, розділ «Налаштування».' : 'Сповіщення й так не підключені.';
    }
    const connected = await this.prisma.telegramLink.count({ where: { chatId } });
    return connected
      ? 'Сповіщення підключені. Вибрати, про що писати, можна в CRM, розділ «Налаштування». Вимкнути все: /stop\n\nПокупцям відповідайте в CRM: я лише повідомляю.'
      : 'Вітаю! Я пишу про нові замовлення, чати без відповіді й незабрані посилки.\n\nЩоб підключити магазин, відкрийте CRM, розділ «Налаштування», і натисніть «Підключити Telegram».';
  }

  private async connect(chatId: string, code: string): Promise<string> {
    const invalid = 'Посилання вже недійсне. Відкрийте CRM, розділ «Налаштування», і натисніть «Підключити Telegram» ще раз.';
    const codeHash = CryptoService.sha256(code);
    const link = await this.prisma.telegramLink.findUnique({ where: { codeHash }, include: { membership: { include: { user: true, organization: true } } } });
    if (!link || !link.codeExpiresAt || link.codeExpiresAt < new Date() || !link.membership.user.isActive) return invalid;
    // Conditional: the code works once, even if "Start" is pressed twice at the same moment.
    const { count } = await this.prisma.telegramLink.updateMany({
      where: { id: link.id, codeHash },
      data: { chatId, connectedAt: new Date(), codeHash: null, codeExpiresAt: null },
    });
    if (!count) return invalid;
    const { userId, organizationId, organization } = link.membership;
    await this.audit.record({ userId, organizationId }, { action: 'telegram.connected', entityType: 'user', entityId: userId });
    return `✅ Готово, підключено: <b>${esc(organization.name)}</b>\n\nПисатиму про нові замовлення, чати без відповіді й незабрані посилки. Вночі, з 22:00 до 8:00, без звуку.\n\nВимкнути: /stop`;
  }

  private mine(auth: AuthContext) {
    return { userId: auth.userId, organizationId: auth.organizationId };
  }
}
