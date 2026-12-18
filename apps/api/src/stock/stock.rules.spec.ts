import { reconcileLine } from './stock.rules.js';

const line = (reservedQty = 0, shippedQty = 0) => ({ quantity: 2, reservedQty, shippedQty });

describe('reconcileLine', () => {
  it('reserves on a new order', () => {
    const r = reconcileLine('NEW', line());
    expect(r.next).toEqual({ reservedQty: 2, shippedQty: 0 });
    expect(r.deltas).toEqual([{ deltaReserved: 2, deltaOnHand: 0, reason: 'ORDER_RESERVED' }]);
  });

  it('is idempotent', () => {
    expect(reconcileLine('CONFIRMED', line(2, 0)).deltas).toEqual([]);
  });

  it('moves reservation to shipment', () => {
    const r = reconcileLine('SHIPPED', line(2, 0));
    expect(r.next).toEqual({ reservedQty: 0, shippedQty: 2 });
    expect(r.deltas).toEqual([
      { deltaReserved: -2, deltaOnHand: 0, reason: 'ORDER_RELEASED' },
      { deltaReserved: 0, deltaOnHand: -2, reason: 'ORDER_SHIPPED' },
    ]);
  });

  it('handles skipped steps (NEW straight to COMPLETED)', () => {
    const r = reconcileLine('COMPLETED', line(0, 0));
    expect(r.deltas).toEqual([{ deltaReserved: 0, deltaOnHand: -2, reason: 'ORDER_SHIPPED' }]);
  });

  it('returns goods to stock on RETURNED', () => {
    const r = reconcileLine('RETURNED', line(0, 2));
    expect(r.deltas).toEqual([{ deltaReserved: 0, deltaOnHand: 2, reason: 'ORDER_RETURNED' }]);
  });

  it('releases reservation on cancel', () => {
    expect(reconcileLine('CANCELED', line(2, 0)).deltas).toEqual([{ deltaReserved: -2, deltaOnHand: 0, reason: 'ORDER_RELEASED' }]);
  });
});
