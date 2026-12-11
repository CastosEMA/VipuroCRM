import { PromAdapter } from '../src/marketplaces/prom/prom.adapter.js';
import type { NormalizedConversation, NormalizedOrder } from '../src/marketplaces/marketplace.types.js';
import type { OrderStatus } from '../src/generated/prisma/enums.js';
import { MarketplaceAuthError } from '../src/marketplaces/marketplace.types.js';

/** Prom adapter with the real mapping rules but in-memory data instead of HTTP. */
export class FakePromAdapter extends PromAdapter {
  orders: NormalizedOrder[] = [];
  conversations: NormalizedConversation[] = [];
  pushed: { externalId: string; status: OrderStatus }[] = [];
  sent: { room: string; body: string }[] = [];
  rejectToken = false;
  failPush = false;

  override async testConnection() {
    if (this.rejectToken) throw new MarketplaceAuthError();
    return {};
  }

  override async *fetchOrders() {
    if (this.rejectToken) throw new MarketplaceAuthError();
    for (const o of this.orders) yield structuredClone(o);
  }

  override async *fetchConversations() {
    for (const c of this.conversations) yield structuredClone(c);
  }

  override async *fetchListings() {}

  override async pushOrderStatus(_c: unknown, externalId: string, status: OrderStatus) {
    if (this.failPush) throw new (await import('../src/marketplaces/marketplace.types.js')).MarketplaceError('Prom is down', 503, true);
    this.pushed.push({ externalId, status });
    const map: Partial<Record<OrderStatus, string | null>> = { CONFIRMED: 'received', PAID: 'paid', SHIPPED: null, COMPLETED: 'delivered', CANCELED: 'canceled', DELIVERED: 'delivered', RETURNED: null };
    return map[status] ?? null;
  }

  override async pushTracking() {}

  override async sendMessage(_c: unknown, conv: { externalId: string }, body: string) {
    this.sent.push({ room: conv.externalId, body });
    return { externalId: `sent-${this.sent.length}` };
  }
}
