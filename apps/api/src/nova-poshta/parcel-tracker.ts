import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { toMinor } from '../common/money.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../database/prisma.service.js';
import { COMPLETABLE, OrdersService } from '../orders/orders.service.js';
import { NovaPoshtaApi, type NpStatus } from './nova-poshta.api.js';
import { COD_PAID, isCollected, isWaiting, parseNpDate, REFUSED } from './nova-poshta.rules.js';

const EVERY_MS = 10 * 60_000;
const RECHECK_MS = 25 * 60_000;
/** Nova Poshta's limit per request. */
const BATCH = 100;
const MAX_PER_TICK = 1000;
const MAX_AGE_DAYS = 60;
/** Refused parcels are asked once a day for their price, for the losses in the overview. */
const PRICE_AGE_DAYS = 365;
const MAX_PRICES_PER_TICK = 200;
/** A collected parcel is asked again now and then until its money is in, or its refusal until the parcel is back. */
const FOLLOW_MS = 3 * 60 * 60_000;
/** Nova Poshta makes the money transfer at once; a parcel without one this long after has none. */
const NO_COD_DAYS = 3;
const MAX_FOLLOW_PER_TICK = 1000;

interface Due {
  id: string;
  trackingNumber: string;
  parcelNumber: string | null;
  parcelCode: number | null;
}
interface Back {
  id: string;
  returnNumber: string;
}

/**
 * Asks Nova Poshta where the parcels of open orders are (public: only the number is sent), and completes the orders
 * whose parcels were collected, in the shops that switched it on. After that it follows the cash on delivery until it is
 * paid out, and a refused parcel on its way back until the seller collects it.
 */
@Injectable()
export class ParcelTracker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ParcelTracker.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: NovaPoshtaApi,
    private readonly orders: OrdersService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap() {
    if (!this.env.SYNC_WORKERS_ENABLED) return;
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
      this.logger.warn(`Parcel tracking failed: ${(err as Error).message}`);
    } finally {
      this.busy = false;
    }
  }

  async tick(now = new Date()) {
    await this.refresh(now);
    await this.complete();
  }

  private async refresh(now: Date) {
    const since = new Date(now.getTime() - MAX_AGE_DAYS * 86_400_000);
    const before = new Date(now.getTime() - RECHECK_MS);
    const due = await this.prisma.$queryRaw<Due[]>`
      SELECT id, "trackingNumber", "parcelNumber", "parcelCode" FROM "Order"
      WHERE status IN ('NEW', 'CONFIRMED', 'PAID', 'SHIPPED', 'DELIVERED') AND "placedAt" > ${since}
        AND "trackingNumber" ~ '^[0-9]{14}$' AND ("deliveryProvider" = 'nova_poshta' OR "deliveryProvider" IS NULL)
        AND ("parcelNumber" IS DISTINCT FROM "trackingNumber" OR ("parcelReceivedAt" IS NULL AND ("parcelCheckedAt" IS NULL OR "parcelCheckedAt" < ${before})))
      ORDER BY "parcelCheckedAt" ASC NULLS FIRST LIMIT ${MAX_PER_TICK}`;
    const unpriced = await this.prisma.$queryRaw<Due[]>`
      SELECT id, "trackingNumber", "parcelNumber", "parcelCode" FROM "Order"
      WHERE outcome = 'NOT_COLLECTED' AND "parcelCost" IS NULL AND "placedAt" > ${new Date(now.getTime() - PRICE_AGE_DAYS * 86_400_000)}
        AND "trackingNumber" ~ '^[0-9]{14}$' AND ("deliveryProvider" = 'nova_poshta' OR "deliveryProvider" IS NULL)
        AND ("parcelCheckedAt" IS NULL OR "parcelCheckedAt" < ${new Date(now.getTime() - 86_400_000)})
      ORDER BY "parcelCheckedAt" ASC NULLS FIRST LIMIT ${MAX_PRICES_PER_TICK}`;
    const follow = await this.prisma.$queryRaw<Due[]>`
      SELECT id, "trackingNumber", "parcelNumber", "parcelCode" FROM "Order"
      WHERE "parcelNumber" = "trackingNumber" AND "placedAt" > ${since}
        AND ("parcelCheckedAt" IS NULL OR "parcelCheckedAt" < ${new Date(now.getTime() - FOLLOW_MS)})
        AND (("parcelCode" = 10 AND "codPaidAt" IS NULL)
          OR ("parcelCode" = 9 AND "codNumber" IS NULL AND "parcelReceivedAt" > ${new Date(now.getTime() - NO_COD_DAYS * 86_400_000)})
          OR ("parcelCode" = ANY(${REFUSED}) AND "returnNumber" IS NULL))
      ORDER BY "parcelCheckedAt" ASC NULLS FIRST LIMIT ${MAX_FOLLOW_PER_TICK}`;
    const ids = new Set<string>();
    const all = [...due, ...unpriced, ...follow].filter((o) => !ids.has(o.id) && ids.add(o.id));
    for (let i = 0; i < all.length; i += BATCH) await this.ask(all.slice(i, i + BATCH), now);

    const back = await this.prisma.$queryRaw<Back[]>`
      SELECT id, "returnNumber" FROM "Order"
      WHERE "returnNumber" IS NOT NULL AND "returnReceivedAt" IS NULL AND "placedAt" > ${new Date(now.getTime() - 2 * MAX_AGE_DAYS * 86_400_000)}
        AND ("returnCheckedAt" IS NULL OR "returnCheckedAt" < ${before})
      ORDER BY "returnCheckedAt" ASC NULLS FIRST LIMIT ${MAX_PER_TICK}`;
    for (let i = 0; i < back.length; i += BATCH) await this.askBack(back.slice(i, i + BATCH), now);
  }

  private async ask(batch: Due[], now: Date) {
    const numbers = [...new Set(batch.map((o) => o.trackingNumber))];
    const statuses = await this.api.call<NpStatus>('', 'TrackingDocument', 'getStatusDocuments', { Documents: numbers.map((DocumentNumber) => ({ DocumentNumber })) });
    // The answer comes in an order of its own.
    const byNumber = new Map(statuses.map((s) => [String(s.Number), s]));
    for (const o of batch) {
      const s = byNumber.get(o.trackingNumber);
      const code = Number(s?.StatusCode);
      if (!s || !code) continue;
      const sameParcel = o.parcelNumber === o.trackingNumber;
      const cost = Math.round(Number(s.DocumentCost) * 100);
      const wasOnItsWay = sameParcel && o.parcelCode !== null;
      const made = s.LastCreatedOnTheBasisDocumentType;
      const madeNumber = s.LastCreatedOnTheBasisNumber?.trim() || null;
      // Another parcel number forgets what was known about the old one.
      const forget = sameParcel ? {} : { codNumber: null, codAmount: null, codFee: null, codCreatedAt: null, codPaidAt: null, codPaidBy: null, returnNumber: null, returnCode: null, returnStatus: null, returnPlace: null, returnArrivedAt: null, returnReceivedAt: null, returnCheckedAt: null };
      const cod = made === 'RedeliveryGM' && madeNumber
        ? { codNumber: madeNumber, codAmount: toMinor(s.LastAmountTransferGM) || null, codFee: toMinor(s.LastAmountReceivedCommissionGM) || null, codCreatedAt: parseNpDate(s.LastCreatedOnTheBasisDateTime) }
        : {};
      const back = made === 'CargoReturn' && madeNumber ? { returnNumber: madeNumber } : {};
      await this.prisma.order.updateMany({
        where: { id: o.id, trackingNumber: o.trackingNumber },
        data: {
          parcelNumber: o.trackingNumber,
          parcelCode: code,
          parcelStatus: s.Status.slice(0, 300),
          parcelCheckedAt: now,
          ...(cost > 0 ? { parcelCost: cost } : {}),
          // Without a date from Nova Poshta it is "just now" only if we saw this parcel on its way before.
          parcelReceivedAt: isCollected(code) ? (parseNpDate(s.RecipientDateTime) ?? (wasOnItsWay ? now : new Date(0))) : null,
          ...(sameParcel ? {} : { completeTries: 0 }),
          ...forget,
          ...cod,
          ...back,
        },
      });
      if (code === COD_PAID) {
        await this.prisma.order.updateMany({ where: { id: o.id, trackingNumber: o.trackingNumber, codPaidAt: null }, data: { codPaidAt: parseNpDate(s.TrackingUpdateDate) ?? now } });
      }
    }
  }

  /** The refused parcels on their way back, by their own numbers. */
  private async askBack(batch: Back[], now: Date) {
    const numbers = [...new Set(batch.map((o) => o.returnNumber))];
    const statuses = await this.api.call<NpStatus>('', 'TrackingDocument', 'getStatusDocuments', { Documents: numbers.map((DocumentNumber) => ({ DocumentNumber })) });
    const byNumber = new Map(statuses.map((s) => [String(s.Number), s]));
    for (const o of batch) {
      const s = byNumber.get(o.returnNumber);
      const code = Number(s?.StatusCode);
      if (!s || !code) {
        await this.prisma.order.updateMany({ where: { id: o.id, returnNumber: o.returnNumber }, data: { returnCheckedAt: now } });
        continue;
      }
      const there = isWaiting(code) || isCollected(code);
      await this.prisma.order.updateMany({
        where: { id: o.id, returnNumber: o.returnNumber },
        data: {
          returnCode: code,
          returnStatus: s.Status.slice(0, 300),
          returnPlace: s.WarehouseRecipient?.slice(0, 300) || null,
          returnArrivedAt: there ? (parseNpDate(s.ActualDeliveryDate) ?? now) : null,
          returnReceivedAt: isCollected(code) ? (parseNpDate(s.RecipientDateTime) ?? now) : null,
          returnCheckedAt: now,
        },
      });
    }
  }

  private async complete() {
    const shops = await this.prisma.shop.findMany({
      where: { autoComplete: true, writeLocked: false, status: 'ACTIVE', autoCompleteSince: { not: null } },
      select: { id: true, autoCompleteSince: true },
    });
    for (const shop of shops) {
      const orders = await this.prisma.order.findMany({
        where: { shopId: shop.id, status: { in: [...COMPLETABLE] }, parcelReceivedAt: { gt: shop.autoCompleteSince! }, parcelNumber: { equals: this.prisma.order.fields.trackingNumber } },
        select: { id: true, number: true },
        orderBy: { parcelReceivedAt: 'asc' },
        take: 500,
      });
      for (const o of orders) {
        try {
          await this.orders.completeCollected(o.id);
        } catch (err) {
          this.logger.warn(`Order ${o.number} not completed: ${(err as Error).message}`);
        }
      }
    }
  }
}
