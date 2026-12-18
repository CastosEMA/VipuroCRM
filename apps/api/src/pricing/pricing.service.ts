import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CryptoService } from '../crypto/crypto.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MarketplaceRegistry } from '../marketplaces/marketplace.registry.js';
import { assertWritable, type ListingUpdate, MarketplaceAuthError, MarketplaceError } from '../marketplaces/marketplace.types.js';
import { computePrice, computeProfit, computeQuantity, isBigPriceChange } from './pricing.rules.js';

const listingInclude = {
  shop: { select: { id: true, name: true, marketplace: true, preset: true, autoPushStock: true, writeLocked: true } },
  product: { select: { id: true, sku: true, name: true, price: true, cost: true, stockOnHand: true, stockReserved: true } },
  preset: true,
} satisfies Prisma.ListingInclude;
type ListingWithRefs = Prisma.ListingGetPayload<{ include: typeof listingInclude }>;

export type OfferWarning = 'NO_COST' | 'NO_COMMISSION' | 'NO_PRICE' | 'CURRENCY' | 'LOSS' | 'BIG_CHANGE' | 'ZERO_STOCK';

export interface OfferPlan {
  listingId: string;
  title: string;
  imageUrl: string | null;
  url: string | null;
  externalId: string;
  externalSku: string | null;
  status: string;
  shop: { id: string; name: string; marketplace: string; writeLocked: boolean };
  product: { id: string; sku: string; name: string };
  packSize: number;
  preset: { id: string; name: string; inherited: boolean } | null;
  manualPrice: number | null;
  commissionBp: number | null;
  currentPrice: number;
  /** null = nothing to change the price to. */
  newPrice: number | null;
  currentQuantity: number | null;
  newQuantity: number;
  currentProfit: number | null;
  newProfit: number | null;
  priceChanged: boolean;
  quantityChanged: boolean;
  pushError: string | null;
  warnings: OfferWarning[];
}

const MAX_LISTINGS = 5000;

/** Turns catalog + presets into concrete price/quantity for every linked listing, and sends them out. */
@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly registry: MarketplaceRegistry,
    private readonly audit: AuditService,
  ) {}

  async plan(organizationId: string, filter: { shopId?: string; productId?: string; listingIds?: string[] }): Promise<OfferPlan[]> {
    const listings = await this.prisma.listing.findMany({
      where: {
        organizationId,
        shopId: filter.shopId,
        productId: filter.productId ?? { not: null },
        id: filter.listingIds ? { in: filter.listingIds } : undefined,
        status: { not: 'DELETED' },
      },
      include: listingInclude,
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      take: MAX_LISTINGS,
    });
    return listings.flatMap((l) => (l.product ? [planOffer(l, l.product)] : []));
  }

  /**
   * Sends exactly what the user saw. A row whose numbers moved since then
   * (an order came in, a preset changed) is refused instead of silently sent.
   */
  async apply(auth: AuthContext, items: { listingId: string; price?: number; quantity?: number }[]) {
    const plans = new Map((await this.plan(auth.organizationId, { listingIds: items.map((i) => i.listingId) })).map((p) => [p.listingId, p]));
    const errors: Record<string, string> = {};
    const byShop = new Map<string, { plan: OfferPlan; price?: number; quantity?: number }[]>();
    for (const item of items) {
      const plan = plans.get(item.listingId);
      if (!plan) errors[item.listingId] = 'Оголошення не знайдено або не прив’язане до товару';
      else if ((item.price !== undefined && item.price !== plan.newPrice) || (item.quantity !== undefined && item.quantity !== plan.newQuantity)) {
        errors[item.listingId] = 'Ціна або залишок щойно змінилися. Оновіть сторінку й перевірте ще раз.';
      } else if (item.price !== undefined || item.quantity !== undefined) {
        const list = byShop.get(plan.shop.id) ?? [];
        list.push({ plan, price: item.price, quantity: item.quantity });
        byShop.set(plan.shop.id, list);
      }
    }
    const updated: string[] = [];
    for (const [shopId, rows] of byShop) {
      try {
        const res = await this.push(shopId, rows);
        updated.push(...res.ok);
        Object.assign(errors, res.errors);
      } catch (err) {
        if (!(err instanceof MarketplaceError)) throw err;
        for (const r of rows) errors[r.plan.listingId] = err.message;
      }
    }
    if (updated.length) {
      const sent = items.filter((i) => updated.includes(i.listingId));
      await this.audit.record(auth, { action: 'listings.pushed', entityType: 'Listing', data: { count: updated.length, items: sent.slice(0, 200) } });
    }
    return { updated, errors };
  }

  /**
   * Opt-in protection from overselling: after orders are read, every listing of
   * the shop gets the quantity that is really free. Prices are never touched here.
   */
  async syncStock(shopId: string): Promise<{ updated: number; failed: number }> {
    const shop = await this.prisma.shop.findUnique({ where: { id: shopId }, select: { organizationId: true, autoPushStock: true, writeLocked: true, status: true } });
    if (!shop?.autoPushStock || shop.writeLocked || shop.status !== 'ACTIVE') return { updated: 0, failed: 0 };
    const refused = new Map(
      (await this.prisma.listing.findMany({ where: { shopId, pushError: { not: null } }, select: { id: true, pushedQuantity: true } })).map((l) => [l.id, l.pushedQuantity]),
    );
    const rows = (await this.plan(shop.organizationId, { shopId }))
      .filter((p) => p.quantityChanged && (p.status === 'ACTIVE' || p.status === 'OUT_OF_STOCK'))
      // Already refused with this very number: wait until it changes or a person retries.
      .filter((p) => !refused.has(p.listingId) || refused.get(p.listingId) !== p.newQuantity)
      .map((plan) => ({ plan, quantity: plan.newQuantity }));
    if (!rows.length) return { updated: 0, failed: 0 };
    const res = await this.push(shopId, rows);
    this.logger.log({ shopId, updated: res.ok.length, failed: Object.keys(res.errors).length }, 'Stock pushed');
    return { updated: res.ok.length, failed: Object.keys(res.errors).length };
  }

  private async push(shopId: string, rows: { plan: OfferPlan; price?: number; quantity?: number }[]) {
    const shop = await this.prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    assertWritable(shop); // the last gate before prices and stock leave the CRM
    const adapter = this.registry.get(shop.marketplace);
    if (!adapter.capabilities.listingsPush) throw new BadRequestException('Цей маркетплейс не дозволяє змінювати товари через API');
    const updates: ListingUpdate[] = rows.map((r) => ({
      externalId: r.plan.externalId,
      ...(r.price !== undefined ? { price: r.price } : {}),
      ...(r.quantity !== undefined ? { quantity: r.quantity } : {}),
    }));
    let res;
    try {
      res = await adapter.updateListings(this.crypto.decryptJson(shop.credentialsEncrypted), updates);
    } catch (err) {
      if (err instanceof MarketplaceAuthError) await this.prisma.shop.update({ where: { id: shopId }, data: { status: 'AUTH_ERROR', lastError: err.message } });
      throw err;
    }
    const ok: string[] = [];
    const errors: Record<string, string> = {};
    const accepted = new Set(res.ok);
    await this.prisma.$transaction(
      rows.map((r) => {
        const success = accepted.has(r.plan.externalId);
        const message = success ? null : (res.errors[r.plan.externalId] ?? 'Маркетплейс не підтвердив зміну');
        if (success) ok.push(r.plan.listingId);
        else errors[r.plan.listingId] = message!;
        // A big price jump on Rozetka waits for the seller's confirmation, so the old price is still the live one.
        const priceIsLive = r.price !== undefined && !(shop.marketplace === 'ROZETKA' && isBigPriceChange(r.plan.currentPrice, r.price));
        return this.prisma.listing.update({
          where: { id: r.plan.listingId },
          data: {
            pushedAt: new Date(),
            pushError: message,
            ...(r.quantity !== undefined ? { pushedQuantity: r.quantity } : {}),
            ...(success && priceIsLive ? { price: r.price } : {}),
            ...(success && r.quantity !== undefined ? { quantity: r.quantity, ...stockStatus(r.plan.status, r.quantity) } : {}),
          },
        });
      }),
    );
    return { ok, errors };
  }

  // ── presets ──

  presets(organizationId: string) {
    return this.prisma.pricePreset.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { shops: true, listings: true } }, shops: { select: { id: true, name: true, marketplace: true } } },
    });
  }

  async createPreset(auth: AuthContext, data: Omit<Prisma.PricePresetUncheckedCreateInput, 'organizationId'>) {
    const preset = await this.prisma.pricePreset.create({ data: { ...data, organizationId: auth.organizationId } });
    await this.audit.record(auth, { action: 'preset.created', entityType: 'PricePreset', entityId: preset.id, data: { name: preset.name } });
    return preset;
  }

  async updatePreset(auth: AuthContext, id: string, data: Prisma.PricePresetUncheckedUpdateInput) {
    await this.ensurePreset(auth.organizationId, id);
    const preset = await this.prisma.pricePreset.update({ where: { id }, data });
    await this.audit.record(auth, { action: 'preset.updated', entityType: 'PricePreset', entityId: id, data: data as Prisma.InputJsonValue });
    return preset;
  }

  async deletePreset(auth: AuthContext, id: string) {
    const preset = await this.ensurePreset(auth.organizationId, id);
    await this.prisma.pricePreset.delete({ where: { id } });
    await this.audit.record(auth, { action: 'preset.deleted', entityType: 'PricePreset', entityId: id, data: { name: preset.name } });
  }

  async ensurePreset(organizationId: string, id: string) {
    const preset = await this.prisma.pricePreset.findFirst({ where: { id, organizationId } });
    if (!preset) throw new NotFoundException('Preset not found');
    return preset;
  }
}

function stockStatus(status: string, quantity: number) {
  if (quantity === 0 && status === 'ACTIVE') return { status: 'OUT_OF_STOCK' as const };
  if (quantity > 0 && status === 'OUT_OF_STOCK') return { status: 'ACTIVE' as const };
  return {};
}

function planOffer(l: ListingWithRefs, product: NonNullable<ListingWithRefs['product']>): OfferPlan {
  const preset = l.preset ?? l.shop.preset;
  const commissionBp = l.commissionBp ?? preset?.commissionBp ?? null;
  const unit = { price: product.price, cost: product.cost, packSize: l.packSize };
  const warnings: OfferWarning[] = [];

  let newPrice: number | null = null;
  if (l.currency !== 'UAH') {
    if (preset || l.manualPrice !== null) warnings.push('CURRENCY');
  } else if (l.manualPrice !== null) newPrice = l.manualPrice;
  else if (preset) {
    newPrice = computePrice(unit, preset, commissionBp ?? 0);
    if (newPrice === null) warnings.push('NO_PRICE');
  }

  const price = newPrice ?? l.price;
  const isUah = l.currency === 'UAH';
  const newProfit = isUah ? computeProfit(price, unit, commissionBp ?? 0) : null;
  const newQuantity = computeQuantity(product.stockOnHand - product.stockReserved, l.packSize, preset);
  if (product.cost <= 0) warnings.push('NO_COST');
  if (commissionBp === null) warnings.push('NO_COMMISSION');
  if (newProfit !== null && newProfit < 0) warnings.push('LOSS');
  if (newPrice !== null && isBigPriceChange(l.price, newPrice)) warnings.push('BIG_CHANGE');
  if (newQuantity === 0 && l.quantity !== 0 && l.status === 'ACTIVE') warnings.push('ZERO_STOCK');

  return {
    listingId: l.id,
    title: l.title,
    imageUrl: l.imageUrl,
    url: l.url,
    externalId: l.externalId,
    externalSku: l.externalSku,
    status: l.status,
    shop: { id: l.shop.id, name: l.shop.name, marketplace: l.shop.marketplace, writeLocked: l.shop.writeLocked },
    product: { id: product.id, sku: product.sku, name: product.name },
    packSize: l.packSize,
    preset: preset ? { id: preset.id, name: preset.name, inherited: !l.preset } : null,
    manualPrice: l.manualPrice,
    commissionBp,
    currentPrice: l.price,
    newPrice,
    currentQuantity: l.quantity,
    newQuantity,
    currentProfit: isUah ? computeProfit(l.price, unit, commissionBp ?? 0) : null,
    newProfit,
    priceChanged: newPrice !== null && newPrice !== l.price,
    quantityChanged: newQuantity !== l.quantity,
    pushError: l.pushError,
    warnings,
  };
}
