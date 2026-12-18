import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Marketplace, SyncKind } from '../generated/prisma/enums.js';
import { MarketplaceRegistry } from '../marketplaces/marketplace.registry.js';
import { SyncQueue } from './sync-queue.js';

const KINDS: SyncKind[] = ['ORDERS', 'CONVERSATIONS', 'LISTINGS'];

/** Keeps one repeating sync schedule per shop and sync kind. */
@Injectable()
export class SyncScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(SyncScheduler.name);

  constructor(
    private readonly queue: SyncQueue,
    private readonly prisma: PrismaService,
    private readonly registry: MarketplaceRegistry,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap() {
    if (!this.env.SYNC_WORKERS_ENABLED) return;
    const shops = await this.prisma.shop.findMany({ select: { id: true, marketplace: true, syncEnabled: true, status: true } });
    for (const shop of shops) await this.ensure(shop).catch((err) => this.logger.error({ err, shopId: shop.id }, 'Scheduler setup failed'));
    this.logger.log(`Sync schedules ensured for ${shops.length} shop(s) [${this.env.QUEUE_DRIVER}]`);
  }

  async ensure(shop: { id: string; marketplace: Marketplace; syncEnabled: boolean; status: string }) {
    if (!shop.syncEnabled || shop.status !== 'ACTIVE' || !this.registry.isSupported(shop.marketplace)) return this.remove(shop.id);
    const caps = this.registry.get(shop.marketplace).capabilities;
    const enabled: Record<SyncKind, boolean> = { ORDERS: caps.orders, CONVERSATIONS: caps.conversations, LISTINGS: caps.listings };
    for (const kind of KINDS) {
      if (enabled[kind]) await this.queue.upsertSchedule(shop.id, kind, this.everyMs(kind));
      else await this.queue.removeSchedule(shop.id, kind);
    }
  }

  async remove(shopId: string) {
    for (const kind of KINDS) await this.queue.removeSchedule(shopId, kind);
  }

  async triggerNow(shopId: string, kinds: SyncKind[] = KINDS) {
    for (const kind of kinds) await this.queue.enqueueNow(shopId, kind);
  }

  private everyMs(kind: SyncKind) {
    const s =
      kind === 'ORDERS' ? this.env.SYNC_ORDERS_EVERY_SECONDS : kind === 'CONVERSATIONS' ? this.env.SYNC_CONVERSATIONS_EVERY_SECONDS : this.env.SYNC_LISTINGS_EVERY_SECONDS;
    return s * 1000;
  }
}
