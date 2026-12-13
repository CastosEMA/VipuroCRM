import type { OrderOutcome } from '../generated/prisma/enums.js';

/** Older orders say little about the person today. */
const MEMORY_MS = 365 * 86_400_000;

export interface BuyerOrder {
  id: string;
  placedAt: Date;
  outcome: OrderOutcome | null;
  buyerRating: number | null;
}

export interface BuyerHistory {
  received: number;
  notCollected: number;
  canceled: number;
  /** Rozetka's own estimate over all its sellers: 1 usually collects, 3 rarely. */
  rating: number | null;
  /** Worth a call before shipping. One refusal, or two, is everyone's right and never sets it. */
  risky: boolean;
}

/**
 * Facts about a buyer from this organization's own orders. Only what the buyer did
 * counts: "out of stock" or a seller's cancellation is not in `outcome` at all.
 * `exceptId` is the order being looked at: it is not its own history.
 */
export function assessBuyer(orders: BuyerOrder[], exceptId?: string, now = new Date()): BuyerHistory | null {
  const recent = orders.filter((o) => now.getTime() - o.placedAt.getTime() < MEMORY_MS);
  const past = recent.filter((o) => o.id !== exceptId);
  const count = (outcome: OrderOutcome) => past.filter((o) => o.outcome === outcome).length;
  const received = count('RECEIVED');
  const notCollected = count('NOT_COLLECTED');
  const canceled = count('BUYER_CANCELED');
  const rated = recent.filter((o) => o.buyerRating !== null).sort((a, b) => b.placedAt.getTime() - a.placedAt.getTime());
  const rating = rated[0]?.buyerRating ?? null;
  if (!received && !notCollected && !canceled && rating === null) return null;
  const failed = notCollected + canceled;
  // The seller's own good experience outweighs Rozetka's estimate.
  const risky = (rating === 3 && received <= failed) || (failed >= 3 && failed >= received);
  return { received, notCollected, canceled, rating, risky };
}
