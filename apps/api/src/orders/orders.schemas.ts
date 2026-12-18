import { z } from 'zod';
import { pageQuery } from '../common/pagination.js';

export const orderStatus = z.enum(['NEW', 'CONFIRMED', 'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELED', 'RETURNED']);

const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess((v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v), z.array(item)).optional();

export const listOrdersQuery = pageQuery.extend({
  status: csv(orderStatus),
  shopId: csv(z.uuid()),
  marketplace: csv(z.enum(['PROM', 'ROZETKA', 'OLX'])),
  paymentStatus: csv(z.enum(['UNPAID', 'PAID', 'REFUNDED', 'PAID_OUT'])),
  assigneeId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  sort: z.enum(['placedAt', '-placedAt', 'total', '-total']).default('-placedAt'),
  /** money: the parcel was collected and its cash on delivery is not in yet; returns: a refused parcel waits for the seller. */
  parcel: z.enum(['money', 'returns']).optional(),
});
export type ListOrdersQuery = z.infer<typeof listOrdersQuery>;

export const changeStatusBody = z.object({
  status: orderStatus,
  cancelReason: z.string().max(64).optional(),
  cancelText: z.string().max(500).optional(),
});
export const trackingBody = z.object({
  trackingNumber: z.string().trim().regex(/^[0-9A-Za-z-]{6,40}$/, 'Invalid tracking number'),
  provider: z.enum(['nova_poshta', 'ukrposhta', 'meest']).optional(),
});
export const codPaidBody = z.object({ paid: z.boolean() });
export const noteBody = z.object({ text: z.string().trim().min(1).max(4000) });
export const updateOrderBody = z.object({
  managerNote: z.string().max(4000).nullable().optional(),
  assigneeId: z.uuid().nullable().optional(),
});
