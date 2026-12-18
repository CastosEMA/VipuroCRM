import { type PresetRule, computePrice, computeProfit, computeQuantity, isBigPriceChange, roundPrice } from './pricing.rules.js';

const rule = (over: Partial<PresetRule> = {}): PresetRule => ({
  mode: 'MARKUP', percentBp: 0, fixedAmount: 0, coverCommission: false, commissionBp: null, rounding: 'UNIT', stockBuffer: 0, maxQuantity: null, ...over,
});
const unit = { price: 100_00, cost: 60_00, packSize: 1 };

describe('roundPrice', () => {
  it.each([
    [412_01, 'UNIT', 413_00], [412_00, 'UNIT', 412_00],
    [412_00, 'TEN', 420_00], [420_00, 'TEN', 420_00],
    [412_00, 'NINE', 419_00], [419_00, 'NINE', 419_00], [419_50, 'NINE', 429_00], [9_00, 'NINE', 9_00],
  ] as const)('%i %s -> %i', (from, mode, to) => expect(roundPrice(from, mode)).toBe(to));
});

describe('computePrice', () => {
  it('adds percent and a fixed amount', () => {
    expect(computePrice(unit, rule({ percentBp: 1000, fixedAmount: 5_00 }), 0)).toBe(115_00);
  });

  it('keeps the same net income when the buyer covers the commission', () => {
    const price = computePrice(unit, rule({ coverCommission: true }), 2000)!;
    expect(price).toBe(125_00);
    expect(computeProfit(price, unit, 2000)).toBe(computeProfit(unit.price, unit, 0));
  });

  it('reaches the target margin after commission', () => {
    const price = computePrice(unit, rule({ mode: 'MARGIN', percentBp: 2000 }), 2000)!;
    expect(price).toBe(100_00);
    expect(computeProfit(price, unit, 2000)! / price).toBeCloseTo(0.2, 5);
  });

  it('multiplies by the pack', () => {
    expect(computePrice({ ...unit, packSize: 3 }, rule(), 0)).toBe(300_00);
    expect(computeProfit(250_00, { ...unit, packSize: 3 }, 1000)).toBe(250_00 - 25_00 - 180_00);
  });

  it('refuses impossible rules instead of inventing a price', () => {
    expect(computePrice(unit, rule({ mode: 'MARGIN', percentBp: 8000 }), 2000)).toBeNull();
    expect(computePrice({ ...unit, cost: 0 }, rule({ mode: 'MARGIN' }), 0)).toBeNull();
    expect(computePrice({ ...unit, price: 0 }, rule(), 0)).toBeNull();
    expect(computeProfit(100_00, { ...unit, cost: 0 }, 0)).toBeNull();
  });
});

describe('computeQuantity', () => {
  it('counts whole packs from free stock after the buffer', () => {
    expect(computeQuantity(10, 3, null)).toBe(3);
    expect(computeQuantity(10, 3, { stockBuffer: 2, maxQuantity: null })).toBe(2);
    expect(computeQuantity(50, 1, { stockBuffer: 0, maxQuantity: 5 })).toBe(5);
    expect(computeQuantity(-4, 1, null)).toBe(0);
  });
});

it('flags price jumps Rozetka would hold', () => {
  expect(isBigPriceChange(100, 151)).toBe(true);
  expect(isBigPriceChange(100, 150)).toBe(false);
  expect(isBigPriceChange(100, 49)).toBe(true);
  expect(isBigPriceChange(0, 500)).toBe(false);
});
