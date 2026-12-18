import type { OrderStatus } from '../generated/prisma/enums.js';

/** Transitions an operator may make by hand. Marketplace sync is not restricted by this. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  NEW: ['CONFIRMED', 'PAID', 'CANCELED'],
  CONFIRMED: ['PAID', 'SHIPPED', 'CANCELED'],
  PAID: ['SHIPPED', 'CANCELED'],
  SHIPPED: ['DELIVERED', 'COMPLETED', 'RETURNED'],
  DELIVERED: ['COMPLETED', 'RETURNED'],
  COMPLETED: ['RETURNED'],
  CANCELED: [],
  RETURNED: [],
};

export const canTransition = (from: OrderStatus, to: OrderStatus) => ORDER_TRANSITIONS[from].includes(to);

export const OPEN_STATUSES: readonly OrderStatus[] = ['NEW', 'CONFIRMED', 'PAID', 'SHIPPED'];
