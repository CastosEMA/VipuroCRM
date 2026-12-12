import type { OrderStatus, StockMovementReason } from '../generated/prisma/enums.js';

export const RESERVING: ReadonlySet<OrderStatus> = new Set(['NEW', 'CONFIRMED', 'PAID']);
const SHIPPED: ReadonlySet<OrderStatus> = new Set(['SHIPPED', 'DELIVERED', 'COMPLETED']);

/** How much of a line's quantity should be reserved / shipped for a status. */
export function stockTargets(status: OrderStatus, quantity: number) {
  return {
    reserved: RESERVING.has(status) ? quantity : 0,
    shipped: SHIPPED.has(status) ? quantity : 0,
  };
}

export interface LineState {
  quantity: number;
  reservedQty: number;
  shippedQty: number;
}

export interface StockDelta {
  deltaReserved: number;
  /** Change of stockOnHand (shipping decreases it). */
  deltaOnHand: number;
  reason: StockMovementReason;
}

/**
 * Moves a line from what is already applied to what its status requires.
 * Idempotent: running it twice yields no further deltas. Works for any
 * transition, including skipped steps and reversals (e.g. COMPLETED → RETURNED).
 */
export function reconcileLine(status: OrderStatus, line: LineState): { next: { reservedQty: number; shippedQty: number }; deltas: StockDelta[] } {
  const target = stockTargets(status, line.quantity);
  const dRes = target.reserved - line.reservedQty;
  const dShip = target.shipped - line.shippedQty;
  const deltas: StockDelta[] = [];
  if (dRes !== 0) deltas.push({ deltaReserved: dRes, deltaOnHand: 0, reason: dRes > 0 ? 'ORDER_RESERVED' : 'ORDER_RELEASED' });
  if (dShip !== 0) deltas.push({ deltaReserved: 0, deltaOnHand: -dShip, reason: dShip > 0 ? 'ORDER_SHIPPED' : 'ORDER_RETURNED' });
  return { next: { reservedQty: target.reserved, shippedQty: target.shipped }, deltas };
}
