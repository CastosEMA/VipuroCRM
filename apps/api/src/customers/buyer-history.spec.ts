import type { OrderOutcome } from '../generated/prisma/enums.js';
import { assessBuyer, type BuyerOrder } from './buyer-history.rules.js';

const now = new Date('2026-12-13T12:00:00Z');
let n = 0;
const order = (outcome: OrderOutcome | null, over: Partial<BuyerOrder> = {}): BuyerOrder => ({ id: `o${++n}`, placedAt: new Date('2026-12-01T00:00:00Z'), outcome, buyerRating: null, ...over });
const many = (k: number, outcome: OrderOutcome) => Array.from({ length: k }, () => order(outcome));

describe('assessBuyer', () => {
  it('knows nothing about a first-time buyer', () => {
    expect(assessBuyer([order(null)], undefined, now)).toBeNull();
  });

  it('does not blame for one or two refusals', () => {
    expect(assessBuyer(many(1, 'NOT_COLLECTED'), undefined, now)).toMatchObject({ notCollected: 1, risky: false });
    expect(assessBuyer([...many(1, 'NOT_COLLECTED'), ...many(1, 'BUYER_CANCELED')], undefined, now)).toMatchObject({ risky: false });
  });

  it('warns when refusals are a habit, not when a regular buyer has a few', () => {
    expect(assessBuyer([...many(2, 'NOT_COLLECTED'), ...many(1, 'BUYER_CANCELED')], undefined, now)).toMatchObject({ risky: true });
    expect(assessBuyer([...many(4, 'NOT_COLLECTED'), ...many(4, 'RECEIVED')], undefined, now)).toMatchObject({ risky: true }); // every second one
    expect(assessBuyer([...many(3, 'NOT_COLLECTED'), ...many(8, 'RECEIVED')], undefined, now)).toMatchObject({ received: 8, risky: false });
  });

  it('trusts the latest Rozetka rating, even on the order being looked at', () => {
    const current = order(null, { buyerRating: 3 });
    expect(assessBuyer([current], current.id, now)).toEqual({ received: 0, notCollected: 0, canceled: 0, rating: 3, risky: true });
    const old = order('RECEIVED', { buyerRating: 3, placedAt: new Date('2026-06-01T00:00:00Z') });
    expect(assessBuyer([old, order(null, { buyerRating: 1 })], undefined, now)).toMatchObject({ rating: 1, risky: false });
  });

  it('does not scare with a low rating when the buyer always collected from this seller', () => {
    expect(assessBuyer([...many(4, 'RECEIVED'), order(null, { buyerRating: 3 })], undefined, now)).toMatchObject({ received: 4, rating: 3, risky: false });
  });

  it('leaves out the order itself and everything older than a year', () => {
    const orders = [...many(3, 'NOT_COLLECTED'), order('NOT_COLLECTED', { placedAt: new Date('2025-01-01T00:00:00Z') })];
    expect(assessBuyer(orders, orders[0]!.id, now)).toMatchObject({ notCollected: 2, risky: false });
  });
});
