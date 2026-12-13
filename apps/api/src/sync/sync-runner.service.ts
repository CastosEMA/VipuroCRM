import { Injectable, Logger } from '@nestjs/common';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { SyncKind } from '../generated/prisma/enums.js';
import { MarketplaceRegistry } from '../marketplaces/marketplace.registry.js';
import { HISTORY_DAYS, INITIAL_ORDERS_DAYS, MarketplaceAuthError, type MarketplaceAdapter } from '../marketplaces/marketplace.types.js';
import { PricingService } from '../pricing/pricing.service.js';
import { ConversationIngestService } from './conversation-ingest.service.js';
import { ListingIngestService } from './listing-ingest.service.js';
import { OrderIngestService, type IngestResult, type IngestShop } from './order-ingest.service.js';
import { CURSOR_OVERLAP_MS, HISTORY_BUDGET_MS, HISTORY_KEY, HISTORY_STEP_DAYS, STALE_RUN_MS } from './sync.constants.js';

const MAX_ITEM_ERRORS = 25;
const DAY = 86_400_000;

@Injectable()
export class SyncRunner {
  private readonly logger = new Logger(SyncRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly registry: MarketplaceRegistry,
    private readonly orders: OrderIngestService,
    private readonly conversations: ConversationIngestService,
    private readonly listings: ListingIngestService,
    private readonly pricing: PricingService,
  ) {}

  async run(shopId: string, kind: SyncKind, opts: { manual?: boolean } = {}) {
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId } });
    if (!shop) return { skipped: 'shop-deleted' as const };
    if (!opts.manual && (!shop.syncEnabled || shop.status !== 'ACTIVE')) return { skipped: 'disabled' as const };
    if (!this.registry.isSupported(shop.marketplace)) return { skipped: 'unsupported' as const };

    // One run per shop+kind at a time; recover runs orphaned by a crash.
    await this.prisma.syncRun.updateMany({
      where: { shopId, kind, status: 'RUNNING', startedAt: { lt: new Date(Date.now() - STALE_RUN_MS) } },
      data: { status: 'FAILED', finishedAt: new Date(), error: 'Abandoned (worker stopped)' },
    });
    const running = await this.prisma.syncRun.findFirst({ where: { shopId, kind, status: 'RUNNING' }, select: { id: true } });
    if (running) return { skipped: 'already-running' as const };

    const adapter = this.registry.get(shop.marketplace);
    const creds = this.crypto.decryptJson<unknown>(shop.credentialsEncrypted);
    const state = (shop.syncState ?? {}) as Record<string, string>;
    const cursor = state[kind] ? new Date(new Date(state[kind]).getTime() - CURSOR_OVERLAP_MS) : undefined;
    const startedAt = new Date();
    const run = await this.prisma.syncRun.create({ data: { shopId, kind, startedAt } });
    const ingestShop = { id: shop.id, organizationId: shop.organizationId, connectedAt: shop.createdAt };

    const counts = { created: 0, updated: 0 };
    const itemErrors: string[] = [];
    const tally = (r: IngestResult) => {
      if (r === 'created') counts.created++;
      else if (r === 'updated') counts.updated++;
    };
    const guard = async (id: string, fn: () => Promise<IngestResult>) => {
      try {
        tally(await fn());
      } catch (err) {
        itemErrors.push(`${id}: ${(err as Error).message}`);
        this.logger.error({ shopId, kind, id, err }, 'Failed to ingest item');
        if (itemErrors.length >= MAX_ITEM_ERRORS) throw new Error(`Too many item errors, aborting: ${itemErrors[0]}`);
      }
    };

    try {
      if (kind === 'ORDERS') {
        for await (const o of adapter.fetchOrders(creds, { modifiedSince: cursor })) await guard(o.externalId, () => this.orders.ingest(ingestShop, o));
      } else if (kind === 'CONVERSATIONS') {
        for await (const c of adapter.fetchConversations(creds, { since: cursor })) await guard(c.externalId, () => this.conversations.ingest(ingestShop, c));
      } else {
        for await (const l of adapter.fetchListings(creds, { modifiedSince: cursor })) await guard(l.externalId, () => this.listings.ingest(ingestShop, l));
      }

      if (kind === 'ORDERS' && !itemErrors.length) counts.created += await this.loadHistory(adapter, creds, ingestShop, state[HISTORY_KEY]);

      // Advance the cursor only if every item made it in; otherwise retry the window next time.
      await this.prisma.$transaction([
        ...(itemErrors.length ? [] : [this.saveState(shopId, { [kind]: startedAt.toISOString() })]),
        this.prisma.shop.update({ where: { id: shopId }, data: { status: 'ACTIVE', lastError: null } }),
        this.prisma.syncRun.update({
          where: { id: run.id },
          data: {
            status: itemErrors.length ? 'FAILED' : 'SUCCEEDED',
            finishedAt: new Date(),
            ...counts,
            error: itemErrors.length ? itemErrors.slice(0, 10).join('\n') : null,
          },
        }),
      ]);
      if (kind === 'ORDERS') await this.pushStock(shopId);
      return { runId: run.id, ...counts, errors: itemErrors.length };
    } catch (err) {
      const message = (err as Error).message.slice(0, 2000);
      const isAuth = err instanceof MarketplaceAuthError;
      await this.prisma.$transaction([
        this.prisma.syncRun.update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), ...counts, error: message } }),
        this.prisma.shop.update({ where: { id: shopId }, data: { lastError: message, ...(isAuth ? { status: 'AUTH_ERROR' as const } : {}) } }),
      ]);
      this.logger.warn({ shopId, kind, err: message, isAuth }, 'Sync run failed');
      return { runId: run.id, ...counts, failed: message };
    }
  }

  /**
   * Orders older than the first sync, a month at a time from newest to oldest, over as many runs as it takes.
   * Only adds what is missing. A failure here never fails the sync: the next run goes on from the same month.
   */
  private async loadHistory(adapter: MarketplaceAdapter, creds: unknown, shop: IngestShop & { connectedAt: Date }, reached?: string) {
    const floor = shop.connectedAt.getTime() - HISTORY_DAYS * DAY;
    const deadline = Date.now() + HISTORY_BUDGET_MS;
    // A day of overlap with what the first sync has loaded.
    let to = reached ? Date.parse(reached) : Date.now() - (INITIAL_ORDERS_DAYS - 1) * DAY;
    let created = 0;
    try {
      while (to > floor && Date.now() < deadline) {
        const from = Math.max(floor, to - HISTORY_STEP_DAYS * DAY);
        let failed = 0;
        for await (const o of adapter.fetchOrders(creds, { placed: { from: new Date(from), to: new Date(to) } })) {
          const known = await this.prisma.order.findUnique({ where: { shopId_externalId: { shopId: shop.id, externalId: o.externalId } }, select: { id: true } });
          if (known) continue;
          try {
            await this.orders.ingest({ ...shop, past: true }, o);
            created++;
          } catch (err) {
            // One broken old order must not keep the rest away.
            this.logger.error({ shopId: shop.id, id: o.externalId, err }, 'Failed to ingest a past order');
            if (++failed >= MAX_ITEM_ERRORS) throw err;
          }
        }
        to = from;
        await this.saveState(shop.id, { [HISTORY_KEY]: new Date(to).toISOString() });
      }
    } catch (err) {
      this.logger.warn({ shopId: shop.id, err: (err as Error).message }, 'Loading past orders stopped, will go on later');
    }
    return created;
  }

  /** Merged in the database: syncs of different kinds run side by side and must not undo each other's marks. */
  private saveState(shopId: string, patch: Record<string, string>) {
    return this.prisma.$executeRaw`UPDATE "Shop" SET "syncState" = "syncState" || ${JSON.stringify(patch)}::jsonb WHERE id = ${shopId}::uuid`;
  }

  /** Orders are already saved, so a failed push must not fail the sync; it is retried on the next run. */
  private async pushStock(shopId: string) {
    try {
      await this.pricing.syncStock(shopId);
    } catch (err) {
      this.logger.warn({ shopId, err: (err as Error).message }, 'Stock push failed');
      await this.prisma.shop.update({ where: { id: shopId }, data: { lastError: `Залишки не передано: ${(err as Error).message}`.slice(0, 2000) } });
    }
  }
}
