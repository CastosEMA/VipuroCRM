import type { PresetMode, PriceRounding } from '../generated/prisma/enums.js';

/** Money in minor units, percentages in basis points (1% = 100). */

export interface PresetRule {
  mode: PresetMode;
  percentBp: number;
  fixedAmount: number;
  coverCommission: boolean;
  commissionBp: number | null;
  rounding: PriceRounding;
  stockBuffer: number;
  maxQuantity: number | null;
}

export interface UnitEconomics {
  /** Catalog price and purchase cost of one unit. */
  price: number;
  cost: number;
  packSize: number;
}

const UAH = 100;

/** Always rounds up, so rounding never eats the margin. */
export function roundPrice(minor: number, rounding: PriceRounding): number {
  const uah = Math.ceil(minor / UAH - 1e-9);
  if (rounding === 'TEN') return Math.ceil(uah / 10) * 10 * UAH;
  if (rounding === 'NINE') return (Math.ceil((uah + 1) / 10) * 10 - 1) * UAH;
  return uah * UAH;
}

/** null = the rule cannot produce a price (no catalog price/cost, or commission + margin leave nothing). */
export function computePrice(u: UnitEconomics, rule: PresetRule, commissionBp: number): number | null {
  const commission = commissionBp / 10_000;
  const percent = rule.percentBp / 10_000;
  if (rule.mode === 'MARGIN') {
    if (u.cost <= 0) return null;
    const left = 1 - commission - percent;
    if (left < 0.05) return null;
    return roundPrice((u.cost * u.packSize + rule.fixedAmount) / left, rule.rounding);
  }
  if (u.price <= 0) return null;
  const net = u.price * u.packSize * (1 + percent) + rule.fixedAmount;
  if (net <= 0 || (rule.coverCommission && commission >= 0.95)) return null;
  return roundPrice(rule.coverCommission ? net / (1 - commission) : net, rule.rounding);
}

/** What stays after commission and purchase cost. null when the cost is unknown. */
export function computeProfit(price: number, u: UnitEconomics, commissionBp: number): number | null {
  if (u.cost <= 0) return null;
  return price - Math.round((price * commissionBp) / 10_000) - u.cost * u.packSize;
}

/** How many of this listing can be sold from the free stock. */
export function computeQuantity(available: number, packSize: number, rule: Pick<PresetRule, 'stockBuffer' | 'maxQuantity'> | null): number {
  const free = Math.max(0, available - (rule?.stockBuffer ?? 0));
  const packs = Math.floor(free / Math.max(1, packSize));
  return rule?.maxQuantity == null ? packs : Math.min(packs, rule.maxQuantity);
}

/** Rozetka holds such changes until a manager confirms them; on any marketplace they usually mean a typo. */
export const isBigPriceChange = (from: number, to: number) => from > 0 && (to > from * 1.5 || to * 2 < from);
