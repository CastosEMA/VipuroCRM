import type { PrismaService } from '../database/prisma.service.js';
import type { BuyerOrder } from './buyer-history.rules.js';

/** Every order of the given customers that can tell something about them. Never crosses organizations. */
export async function buyerOrders(prisma: PrismaService, organizationId: string, customerIds: (string | null)[]): Promise<Map<string, BuyerOrder[]>> {
  const ids = [...new Set(customerIds.filter((v): v is string => Boolean(v)))];
  const byCustomer = new Map<string, BuyerOrder[]>(ids.map((id) => [id, []]));
  if (!ids.length) return byCustomer;
  const rows = await prisma.order.findMany({
    where: { organizationId, customerId: { in: ids }, OR: [{ outcome: { not: null } }, { buyerRating: { not: null } }] },
    select: { id: true, customerId: true, placedAt: true, outcome: true, buyerRating: true },
  });
  for (const { customerId, ...o } of rows) byCustomer.get(customerId!)?.push(o);
  return byCustomer;
}
