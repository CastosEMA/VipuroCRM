import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { kyivDay, parseKyivDateTime } from '../../common/kyiv-time.js';
import type { OrderStatus } from '../../generated/prisma/enums.js';
import { type HttpClientOptions, type HttpRequest, requestJson } from '../http.js';
import {
  type ExternalCategory,
  type ListingAttribute,
  type ListingUpdate,
  type ListingUpdateResult,
  type MarketplaceAdapter,
  MarketplaceAuthError,
  MarketplaceError,
  type NormalizedConversation,
  type NormalizedListing,
  type NormalizedOrder,
  type StatusChangeOptions,
  INITIAL_ORDERS_DAYS,
  type FetchOrdersOptions,
} from '../marketplace.types.js';
import { ROZETKA_CANCEL_REASONS, mapRozetkaChat, mapRozetkaGoods, mapRozetkaCategory, mapRozetkaOrder, mapRozetkaParams, mapRozetkaStatus } from './rozetka.mapper.js';
import { rozetkaPost } from './rozetka.post.js';
import type { RozetkaChat, RozetkaCredentials, RozetkaGoods, RozetkaCategory, RozetkaMeta, RozetkaOrder, RozetkaParam } from './rozetka.types.js';

const BASE = 'https://api-seller.rozetka.com.ua';
const ORDER_EXPAND = 'user,delivery,purchases,payment_type_name,status_payment';
const INITIAL_CHAT_DAYS = 30;
const MAX_PAGES = 1000;
const GOODS_PAGE = 100;
const UPDATE_BATCH = 50;
/** A repeated request would make a second message or a second waybill. */
const ONCE = new Set(['/messages/create', '/ukrposhta/create-ttn', '/delivery-rozetka/create-order-ttn']);
const WRITE_MS = 60_000;
const AUTH_CODES = new Set([1004, 1020, 5401]);

interface RozetkaErrors {
  message?: string;
  code?: number;
  description?: string;
  details?: unknown;
  [itemId: string]: unknown;
}
interface Envelope<T> {
  success: boolean;
  content?: T;
  errors?: RozetkaErrors;
}

/**
 * Rozetka Seller API. Auth uses a token generated in the seller cabinet
 * (Settings → API security), so the CRM never holds the seller's password.
 * A token expires after 24 idle hours; regular sync keeps it alive.
 */
@Injectable()
export class RozetkaAdapter implements MarketplaceAdapter<RozetkaCredentials> {
  readonly marketplace = 'ROZETKA' as const;
  readonly capabilities = { orders: true, orderStatusPush: true, tracking: true, conversations: true, listings: true, listingsPush: true, listingAttributes: true };
  readonly credentialsSchema = z.object({ apiToken: z.string().trim().min(20, 'Rozetka API token looks too short').max(2000) });
  readonly pushableStatuses: readonly OrderStatus[] = ['CONFIRMED', 'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELED', 'RETURNED'];
  readonly cancelReasons = ROZETKA_CANCEL_REASONS;
  readonly post = rozetkaPost({ call: (...args) => this.call(...args), pdf: (...args) => this.pdf(...args) });

  /** Overridable in tests. */
  httpOptions: HttpClientOptions = {};

  async testConnection(creds: RozetkaCredentials) {
    await this.call(creds, 'GET', '/orders/search', { page: 1, types: 1 });
    return {};
  }

  /**
   * The API filters by calendar day only, so pages come newest-change-first
   * and we stop at the first order older than the cursor.
   */
  async *fetchOrders(creds: RozetkaCredentials, opts: FetchOrdersOptions): AsyncIterable<NormalizedOrder> {
    const filter = opts.placed
      ? { created_from: kyivDay(opts.placed.from), created_to: kyivDay(opts.placed.to), sort: '-id' }
      : opts.modifiedSince
      ? { changed_from: kyivDay(opts.modifiedSince), sort: '-changed' }
      : { created_from: kyivDay(new Date(Date.now() - INITIAL_ORDERS_DAYS * 86_400_000)), sort: '-id' };
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await this.call<{ orders?: RozetkaOrder[]; _meta?: RozetkaMeta }>(creds, 'GET', '/orders/search', { ...filter, types: 1, expand: ORDER_EXPAND, page });
      for (const o of res?.orders ?? []) {
        const changed = parseKyivDateTime(o.changed);
        if (opts.modifiedSince && changed && changed < opts.modifiedSince) return;
        yield mapRozetkaOrder(o);
      }
      if (!res?.orders?.length || page >= (res._meta?.pageCount ?? 1)) return;
    }
  }

  async pushOrderStatus(creds: RozetkaCredentials, externalId: string, status: OrderStatus, opts: StatusChangeOptions) {
    // Rozetka moves these itself (payment, delivery tracking, returns).
    if (status === 'PAID' || status === 'DELIVERED' || status === 'RETURNED') return null;

    const order = await this.orderState(creds, externalId);
    const allowed = new Set((order.status_available ?? []).map((s) => s.child_id));

    if (status === 'CANCELED') {
      const reason = ROZETKA_CANCEL_REASONS.find((r) => r.value === opts.cancelReason);
      if (!reason) throw new MarketplaceError('Оберіть причину скасування для Rozetka', 400);
      if (!allowed.has(Number(reason.value))) {
        const names = ROZETKA_CANCEL_REASONS.filter((r) => allowed.has(Number(r.value))).map((r) => `«${r.label}»`);
        throw new MarketplaceError(
          names.length ? `Rozetka зараз не приймає цю причину. Доступні: ${names.join(', ')}` : 'Rozetka не дозволяє скасувати замовлення в його поточному статусі',
          400,
        );
      }
      await this.putOrder(creds, externalId, { status: Number(reason.value), ...(opts.cancelText ? { seller_comment: opts.cancelText } : {}) });
      return reason.value;
    }

    if (mapRozetkaStatus(order.status, order.status_group) === status) return String(order.status);

    if (status === 'SHIPPED') {
      const ttn = opts.trackingNumber || order.ttn;
      if (!ttn) throw new MarketplaceError('Для відправлення на Rozetka спершу збережіть номер ТТН', 400);
      if (allowed.has(3)) {
        await this.putOrder(creds, externalId, { status: 3, ttn });
        return '3';
      }
      // With a tracking number on the order Rozetka advances it on its own.
      if (order.ttn) return null;
      throw new MarketplaceError('Rozetka не дозволяє перевести замовлення у «Відправлено» з поточного статусу', 400);
    }

    if (status === 'COMPLETED') {
      if (!allowed.has(6)) return null;
      await this.putOrder(creds, externalId, { status: 6 });
      return '6';
    }

    const target = [2, 26].find((s) => allowed.has(s));
    if (target === undefined) throw new MarketplaceError('Rozetka не дозволяє підтвердити замовлення в його поточному статусі', 400);
    await this.putOrder(creds, externalId, { status: target });
    return String(target);
  }

  /** A tracking number can only be sent together with a status that accepts it: 2, 61 or 3. */
  async pushTracking(creds: RozetkaCredentials, externalId: string, trackingNumber: string) {
    const order = await this.orderState(creds, externalId);
    if (order.ttn === trackingNumber) return;
    const allowed = new Set([...(order.status_available ?? []).map((s) => s.child_id), order.status]);
    const status = [2, 61, 3].find((s) => allowed.has(s));
    if (status === undefined) throw new MarketplaceError('Rozetka не приймає ТТН у поточному статусі. Спершу підтвердіть замовлення.', 400);
    await this.putOrder(creds, externalId, { status, ttn: trackingNumber });
  }

  /** Uses search with expanded messages: opening a single chat would mark it as read for the seller. */
  async *fetchConversations(creds: RozetkaCredentials, opts: { since?: Date }): AsyncIterable<NormalizedConversation> {
    const since = opts.since ?? new Date(Date.now() - INITIAL_CHAT_DAYS * 86_400_000);
    for (const msgType of ['orders', 'items'] as const) yield* this.fetchChats(creds, msgType, since);
  }

  private async *fetchChats(creds: RozetkaCredentials, msgType: 'orders' | 'items', since: Date): AsyncIterable<NormalizedConversation> {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await this.call<{ chats?: RozetkaChat[]; _meta?: RozetkaMeta }>(creds, 'GET', '/messages/search', {
        msgType,
        updated_from: kyivDay(since),
        sort: '-updated',
        expand: 'messages,user_fio',
        page,
      });
      for (const c of res?.chats ?? []) {
        const updated = parseKyivDateTime(c.updated);
        if (updated && updated < since) return;
        yield mapRozetkaChat(c);
      }
      if (!res?.chats?.length || page >= (res._meta?.pageCount ?? 1)) return;
    }
  }

  async sendMessage(creds: RozetkaCredentials, conversation: { externalId: string; externalUserId: string | null }, body: string) {
    if (!conversation.externalUserId) throw new MarketplaceError('Rozetka не повідомила, хто покупець у цьому чаті', 400);
    const res = await this.call<{ id?: number; created?: string; sender?: number }>(creds, 'POST', '/messages/create', undefined, {
      chat_id: Number(conversation.externalId),
      receiver_id: Number(conversation.externalUserId),
      body,
    });
    // Same fallback key as the mapper, so the next sync recognises the message.
    const created = parseKyivDateTime(res?.created) ?? new Date();
    return { externalId: res?.id != null ? String(res.id) : `${created.getTime()}-${res?.sender ?? 2}` };
  }

  /** No "changed since" filter exists, so every run reads the whole list. */
  async *fetchListings(creds: RozetkaCredentials): AsyncIterable<NormalizedListing> {
    let seen = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await this.call<{ items?: RozetkaGoods[]; count?: number; _meta?: RozetkaMeta }>(creds, 'GET', '/goods/all', { page, pageSize: GOODS_PAGE, expand: 'description,description_ua' });
      const items = res?.items ?? [];
      for (const g of items) {
        const listing = mapRozetkaGoods(g);
        if (listing) yield listing;
      }
      seen += items.length;
      if (!items.length || seen >= (res._meta?.totalCount ?? res.count ?? seen)) return;
    }
  }

  async findCategories(creds: RozetkaCredentials, query: { id?: string; name?: string }): Promise<ExternalCategory[]> {
    const res = await this.call<{ marketCategorys?: RozetkaCategory[] }>(creds, 'GET', '/market-categories/get-categories-by-parent', { ...query, expand: 'parents,children' });
    return (res?.marketCategorys ?? []).map(mapRozetkaCategory);
  }

  async fetchListingAttributes(creds: RozetkaCredentials, externalId: string): Promise<ListingAttribute[]> {
    type Details = { params?: RozetkaParam[] | null };
    // The docs describe `item` as an object, while their example shows an array.
    const res = await this.call<{ item?: Details | Details[] }>(creds, 'GET', '/goods/details', { rz_item_id: externalId });
    const item = Array.isArray(res?.item) ? res.item[0] : res?.item;
    if (!item) throw new MarketplaceError('Rozetka не знайшла цей товар', 404);
    return mapRozetkaParams(item.params ?? []);
  }

  async updateListings(creds: RozetkaCredentials, updates: ListingUpdate[]): Promise<ListingUpdateResult> {
    const result: ListingUpdateResult = { ok: [], errors: {} };
    for (let i = 0; i < updates.length; i += UPDATE_BATCH) {
      const batch = updates.slice(i, i + UPDATE_BATCH);
      const refused = await this.massUpdate(creds, batch);
      Object.assign(result.errors, refused);
      const rest = batch.filter((u) => !(u.externalId in refused));
      // The docs do not say whether the valid part of a refused batch is saved, so send it again alone.
      if (Object.keys(refused).length && rest.length) Object.assign(result.errors, await this.massUpdate(creds, rest));
      result.ok.push(...rest.filter((u) => !(u.externalId in result.errors)).map((u) => u.externalId));
    }
    return result;
  }

  /** Returns refused items with reasons; throws when the whole call failed. */
  private async massUpdate(creds: RozetkaCredentials, batch: ListingUpdate[]): Promise<Record<string, string>> {
    const res = await this.send<null>(creds, 'PUT', '/items/mass-update', undefined, {
      isIgnoreCheck: false,
      items: batch.map((u) => ({
        item_rz_id: Number(u.externalId),
        ...(u.price !== undefined ? { price: Math.round(u.price / 100) } : {}),
        ...(u.quantity !== undefined ? { stock_quantity: u.quantity } : {}),
      })),
    });
    if (res?.success) return {};
    const errors: Record<string, string> = {};
    for (const u of batch) {
      const e = res?.errors?.[u.externalId];
      if (e) errors[u.externalId] = describeItemError(e);
    }
    if (Object.keys(errors).length === 0) throw toError(res?.errors);
    return errors;
  }

  private orderState(creds: RozetkaCredentials, externalId: string) {
    return this.call<RozetkaOrder>(creds, 'GET', `/orders/${encodeURIComponent(externalId)}`, { expand: 'status_available' });
  }

  private async putOrder(creds: RozetkaCredentials, externalId: string, body: Record<string, unknown>) {
    await this.call(creds, 'PUT', `/orders/${encodeURIComponent(externalId)}`, undefined, body);
  }

  // ── transport ──

  private async call<T>(creds: RozetkaCredentials, method: HttpRequest['method'], path: string, query?: HttpRequest['query'], body?: unknown): Promise<T> {
    const res = await this.send<T>(creds, method, path, query, body);
    if (!res?.success) throw toError(res?.errors);
    return res.content as T;
  }

  /** Errors come as HTTP 200 with success=false, so a bad token is recognised by its code. */
  private async send<T>(creds: RozetkaCredentials, method: HttpRequest['method'], path: string, query?: HttpRequest['query'], body?: unknown) {
    const res = await requestJson<Envelope<T>>(
      { method, url: `${BASE}${path}`, query, body, once: ONCE.has(path), headers: { Authorization: `Bearer ${creds.apiToken}`, 'Content-Language': 'uk' } },
      ONCE.has(path) ? { timeoutMs: WRITE_MS, ...this.httpOptions } : this.httpOptions,
    );
    if (!res?.success) assertToken(res?.errors);
    return res;
  }

  /** A file comes as it is, a refusal as the usual JSON. */
  private async pdf(creds: RozetkaCredentials, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Buffer> {
    const silent = new MarketplaceError('Rozetka не віддала наклейку. Спробуйте за хвилину.', undefined, true);
    let file: Buffer;
    try {
      const res = await (this.httpOptions.fetchImpl ?? fetch)(`${BASE}${path}`, {
        method,
        headers: { Authorization: `Bearer ${creds.apiToken}`, 'Content-Language': 'uk', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(WRITE_MS),
      });
      file = Buffer.from(await res.arrayBuffer());
    } catch {
      throw silent;
    }
    if (file.subarray(0, 1024).includes('%PDF-')) return file;
    let errors: RozetkaErrors | undefined;
    try {
      errors = (JSON.parse(file.toString('utf8')) as Envelope<unknown>).errors;
    } catch {
      // A page instead of data.
    }
    assertToken(errors);
    if (errors?.code === 1019) throw new MarketplaceError('Rozetka не знає такої ТТН. Наклейку можна взяти там, де ТТН створено.', 404);
    throw errors ? toError(errors) : silent;
  }
}

function assertToken(errors: RozetkaErrors | undefined) {
  if (AUTH_CODES.has(Number(errors?.code))) throw new MarketplaceAuthError('Rozetka відхилила токен. Створіть новий у кабінеті продавця.');
}

function toError(errors: RozetkaErrors | undefined) {
  const raw = errors?.details ? JSON.stringify(errors.details) : '[]';
  const details = raw === '[]' || raw === '{}' ? '' : ` ${raw.slice(0, 300)}`;
  return new MarketplaceError(`Rozetka: ${errors?.description ?? errors?.message ?? 'невідома помилка'}${details}`, 422, errors?.code === 0 || errors?.code === 1015);
}

/** { reason: [{ id, value: ["text"] }] } -> "text" */
function describeItemError(e: unknown): string {
  const reasons = (e as { reason?: { value?: unknown }[] }).reason;
  const texts = Array.isArray(reasons) ? reasons.flatMap((r) => (Array.isArray(r.value) ? r.value.map(String) : r.value ? [String(r.value)] : [])) : [];
  return (texts.length ? texts.join('; ') : JSON.stringify(e)).slice(0, 300);
}
