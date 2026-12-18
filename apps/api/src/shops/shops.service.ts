import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { type AuthContext, hasRole } from '../auth/auth.types.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Marketplace, SyncKind } from '../generated/prisma/enums.js';
import { MarketplaceRegistry } from '../marketplaces/marketplace.registry.js';
import { MarketplaceError } from '../marketplaces/marketplace.types.js';
import { PricingService } from '../pricing/pricing.service.js';
import { SyncScheduler } from '../sync/sync.scheduler.js';

const PUBLIC_SELECT = {
  id: true,
  marketplace: true,
  name: true,
  externalAccountId: true,
  status: true,
  lastError: true,
  syncEnabled: true,
  syncState: true,
  presetId: true,
  autoPushStock: true,
  writeLocked: true,
  pushTracking: true,
  autoComplete: true,
  postSenderId: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class ShopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly registry: MarketplaceRegistry,
    private readonly scheduler: SyncScheduler,
    private readonly audit: AuditService,
    private readonly pricing: PricingService,
  ) {}

  async list(organizationId: string) {
    const shops = await this.prisma.shop.findMany({
      where: { organizationId },
      orderBy: [{ marketplace: 'asc' }, { name: 'asc' }],
      select: { ...PUBLIC_SELECT, _count: { select: { orders: true, conversations: true, listings: true } } },
    });
    const lastRuns = await this.prisma.syncRun.findMany({
      where: { shopId: { in: shops.map((s) => s.id) } },
      orderBy: { startedAt: 'desc' },
      distinct: ['shopId', 'kind'],
    });
    return shops.map((s) => ({ ...s, lastRuns: lastRuns.filter((r) => r.shopId === s.id) }));
  }

  async get(organizationId: string, id: string) {
    const shop = await this.prisma.shop.findFirst({ where: { id, organizationId }, select: PUBLIC_SELECT });
    if (!shop) throw new NotFoundException('Shop not found');
    return shop;
  }

  async create(auth: AuthContext, input: { marketplace: Marketplace; name: string; credentials: unknown; skipConnectionTest?: boolean }) {
    await this.ensureNameFree(auth.organizationId, input.marketplace, input.name);
    const adapter = this.registry.get(input.marketplace);
    const creds = this.parseCreds(adapter.credentialsSchema, input.credentials);
    const info = input.skipConnectionTest ? {} : await this.testOrThrow(() => adapter.testConnection(creds));

    const shop = await this.prisma.shop.create({
      data: {
        organizationId: auth.organizationId,
        marketplace: input.marketplace,
        name: input.name,
        externalAccountId: info.externalAccountId,
        credentialsEncrypted: this.crypto.encryptJson(creds),
      },
      select: PUBLIC_SELECT,
    });
    await this.audit.record(auth, { action: 'shop.connected', entityType: 'Shop', entityId: shop.id, data: { marketplace: shop.marketplace, name: shop.name } });
    await this.scheduler.ensure(shop);
    await this.scheduler.triggerNow(shop.id);
    return shop;
  }

  async update(auth: AuthContext, id: string, input: { name?: string; syncEnabled?: boolean; credentials?: unknown; presetId?: string | null; autoPushStock?: boolean; writeLocked?: boolean; autoComplete?: boolean; pushTracking?: boolean; postSenderId?: string | null }) {
    const current = await this.prisma.shop.findFirst({ where: { id, organizationId: auth.organizationId } });
    if (!current) throw new NotFoundException('Shop not found');
    const data: Record<string, unknown> = {};
    if (input.name !== undefined) {
      await this.ensureNameFree(auth.organizationId, current.marketplace, input.name, id);
      data.name = input.name;
    }
    if (input.syncEnabled !== undefined) data.syncEnabled = input.syncEnabled;
    if (input.presetId) await this.pricing.ensurePreset(auth.organizationId, input.presetId);
    if (input.presetId !== undefined) data.presetId = input.presetId;
    if (input.postSenderId && !(await this.prisma.postSender.findFirst({ where: { id: input.postSenderId, organizationId: auth.organizationId }, select: { id: true } }))) {
      throw new BadRequestException('Такого відправника немає');
    }
    if (input.postSenderId !== undefined) data.postSenderId = input.postSenderId;
    const locked = input.writeLocked ?? current.writeLocked;
    if (input.writeLocked !== undefined) {
      if (!input.writeLocked && !hasRole(auth.role, 'OWNER')) throw new ForbiddenException('Відкрити магазин для змін може лише власник');
      data.writeLocked = input.writeLocked;
      // So that unlocking later never silently resumes what worked by itself.
      if (input.writeLocked) Object.assign(data, { autoPushStock: false, autoComplete: false });
    }
    if (input.pushTracking !== undefined) {
      if (input.pushTracking && !hasRole(auth.role, 'OWNER')) throw new ForbiddenException('Дозволити передавати номери ТТН може лише власник');
      data.pushTracking = input.pushTracking;
    }
    if (input.autoPushStock !== undefined) {
      if (input.autoPushStock && locked) throw new BadRequestException('Магазин закрито від змін. Спершу власник має його відкрити.');
      if (input.autoPushStock && !this.registry.get(current.marketplace).capabilities.listingsPush) throw new BadRequestException('This marketplace does not accept stock updates');
      data.autoPushStock = input.autoPushStock;
    }
    if (input.autoComplete !== undefined) {
      if (input.autoComplete && locked) throw new BadRequestException('Магазин закрито від змін. Спершу власник має його відкрити.');
      data.autoComplete = input.autoComplete;
      if (input.autoComplete && !current.autoComplete) data.autoCompleteSince = new Date();
    }
    if (input.credentials !== undefined) {
      const adapter = this.registry.get(current.marketplace);
      const creds = this.parseCreds(adapter.credentialsSchema, input.credentials);
      await this.testOrThrow(() => adapter.testConnection(creds));
      data.credentialsEncrypted = this.crypto.encryptJson(creds);
      data.status = 'ACTIVE';
      data.lastError = null;
    }
    const shop = await this.prisma.shop.update({ where: { id }, data, select: PUBLIC_SELECT });
    await this.audit.record(auth, {
      action: 'shop.updated',
      entityType: 'Shop',
      entityId: id,
      data: { name: input.name, syncEnabled: input.syncEnabled, presetId: input.presetId, autoPushStock: input.autoPushStock, writeLocked: input.writeLocked, autoComplete: input.autoComplete, pushTracking: input.pushTracking, postSenderId: input.postSenderId, credentialsChanged: input.credentials !== undefined },
    });
    await this.scheduler.ensure(shop);
    return shop;
  }

  private async ensureNameFree(organizationId: string, marketplace: Marketplace, name: string, exceptId?: string) {
    const taken = await this.prisma.shop.findFirst({ where: { organizationId, marketplace, name, id: { not: exceptId } }, select: { id: true } });
    if (taken) throw new ConflictException(`Магазин з назвою «${name}» на цьому майданчику вже є. Виберіть іншу назву.`);
  }

  async remove(auth: AuthContext, id: string) {
    const shop = await this.get(auth.organizationId, id);
    await this.scheduler.remove(id);
    await this.prisma.shop.delete({ where: { id } });
    await this.audit.record(auth, { action: 'shop.deleted', entityType: 'Shop', entityId: id, data: { name: shop.name, marketplace: shop.marketplace } });
  }

  async test(organizationId: string, id: string) {
    const shop = await this.prisma.shop.findFirst({ where: { id, organizationId } });
    if (!shop) throw new NotFoundException('Shop not found');
    const adapter = this.registry.get(shop.marketplace);
    try {
      await adapter.testConnection(this.crypto.decryptJson(shop.credentialsEncrypted));
      if (shop.status === 'AUTH_ERROR') await this.prisma.shop.update({ where: { id }, data: { status: 'ACTIVE', lastError: null } });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async syncNow(organizationId: string, id: string, kinds?: SyncKind[]) {
    await this.get(organizationId, id);
    await this.scheduler.triggerNow(id, kinds);
    return { queued: kinds ?? ['ORDERS', 'CONVERSATIONS', 'LISTINGS'] };
  }

  async syncRuns(organizationId: string, id: string) {
    await this.get(organizationId, id);
    return this.prisma.syncRun.findMany({ where: { shopId: id }, orderBy: { startedAt: 'desc' }, take: 50 });
  }

  private parseCreds<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, value: unknown): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new BadRequestException(`Invalid credentials: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
    return parsed.data;
  }

  private async testOrThrow<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof MarketplaceError) throw new BadRequestException(`Не вдалося підключити. ${err.message}`);
      throw err;
    }
  }
}
