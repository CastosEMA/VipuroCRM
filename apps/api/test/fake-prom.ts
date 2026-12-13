import { PromAdapter } from '../src/marketplaces/prom/prom.adapter.js';
import { RozetkaAdapter } from '../src/marketplaces/rozetka/rozetka.adapter.js';
import type { ExternalCategory, FetchOrdersOptions, ListingAttribute, ListingUpdate, NormalizedConversation, NormalizedListing, NormalizedOrder } from '../src/marketplaces/marketplace.types.js';
import type { OrderStatus } from '../src/generated/prisma/enums.js';
import { MarketplaceAuthError } from '../src/marketplaces/marketplace.types.js';

/** Prom adapter with the real mapping rules but in-memory data instead of HTTP. */
export class FakePromAdapter extends PromAdapter {
  orders: NormalizedOrder[] = [];
  /** Older than the first sync reaches: given out only when a period is asked for. */
  past: NormalizedOrder[] = [];
  pastDown = false;
  conversations: NormalizedConversation[] = [];
  pushed: { externalId: string; status: OrderStatus }[] = [];
  sent: { room: string; body: string }[] = [];
  listings: NormalizedListing[] = [];
  updates: ListingUpdate[] = [];
  refuse: Record<string, string> = {};
  rejectToken = false;
  failPush = false;

  override async testConnection() {
    if (this.rejectToken) throw new MarketplaceAuthError();
    return {};
  }

  override async *fetchOrders(_c: unknown, { placed }: FetchOrdersOptions) {
    if (this.rejectToken) throw new MarketplaceAuthError();
    if (placed) {
      for (const o of this.past.filter((p) => p.placedAt >= placed.from && p.placedAt <= placed.to)) {
        if (this.pastDown) throw new Error('Prom is down');
        yield structuredClone(o);
      }
      return;
    }
    for (const o of this.orders) yield structuredClone(o);
  }

  override async *fetchConversations() {
    for (const c of this.conversations) yield structuredClone(c);
  }

  override async *fetchListings() {
    for (const l of this.listings) yield structuredClone(l);
  }

  override async updateListings(_c: unknown, updates: ListingUpdate[]) {
    return recordUpdates(this, updates);
  }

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

/** Rozetka without HTTP: real capabilities and cancel reasons, in-memory data. */
export class FakeRozetkaAdapter extends RozetkaAdapter {
  orders: NormalizedOrder[] = [];
  listings: NormalizedListing[] = [];
  updates: ListingUpdate[] = [];
  refuse: Record<string, string> = {};
  attributes: ListingAttribute[] | Error = [];
  categories: ExternalCategory[] = [];

  override async findCategories(_c: unknown, q: { id?: string; name?: string }) {
    return this.categories.filter((c) => (q.id ? c.id === q.id : c.name.toLowerCase().includes(q.name!.toLowerCase())));
  }

  override async fetchListingAttributes() {
    if (this.attributes instanceof Error) throw this.attributes;
    return this.attributes;
  }

  override async testConnection() {
    return {};
  }

  override async *fetchOrders(_c: unknown, { placed }: FetchOrdersOptions) {
    if (placed) return;
    for (const o of this.orders) yield structuredClone(o);
  }

  override async *fetchConversations() {}

  override async *fetchListings() {
    for (const l of this.listings) yield structuredClone(l);
  }

  override async updateListings(_c: unknown, updates: ListingUpdate[]) {
    return recordUpdates(this, updates);
  }
}

function recordUpdates(fake: { updates: ListingUpdate[]; refuse: Record<string, string> }, updates: ListingUpdate[]) {
  fake.updates.push(...updates);
  const refused = updates.filter((u) => fake.refuse[u.externalId]);
  return { ok: updates.filter((u) => !refused.includes(u)).map((u) => u.externalId), errors: Object.fromEntries(refused.map((u) => [u.externalId, fake.refuse[u.externalId]!])) };
}
