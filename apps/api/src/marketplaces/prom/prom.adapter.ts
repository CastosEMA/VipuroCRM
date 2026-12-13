import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { OrderStatus } from '../../generated/prisma/enums.js';
import { type HttpClientOptions, requestJson } from '../http.js';
import {
  type ExternalCategory,
  type ListingAttribute,
  type ListingUpdate,
  type ListingUpdateResult,
  type MarketplaceAdapter,
  MarketplaceAuthError,
  MarketplaceError,
  MarketplaceUnsupportedError,
  type NormalizedConversation,
  type NormalizedListing,
  type NormalizedOrder,
  type StatusChangeOptions,
  INITIAL_ORDERS_DAYS,
  type FetchOrdersOptions,
} from '../marketplace.types.js';
import {
  PROM_CANCEL_REASONS,
  STATUS_TO_PROM,
  formatPromQueryDate,
  mapPromOrder,
  mapPromProduct,
  mapPromRoom,
} from './prom.mapper.js';
import type { PromChatMessage, PromChatRoom, PromCredentials, PromOrder, PromProduct } from './prom.types.js';

const BASE = 'https://my.prom.ua/api/v1';
const PAGE = 100;
const ROOMS_PAGE = 20; // API maximum
const INITIAL_CHAT_DAYS = 30;
const MAX_ROOMS_PER_RUN = 400;
const TRACKING_PROVIDERS = new Set(['nova_poshta', 'ukrposhta', 'meest']);

@Injectable()
export class PromAdapter implements MarketplaceAdapter<PromCredentials> {
  readonly marketplace = 'PROM' as const;
  readonly capabilities = { orders: true, orderStatusPush: true, tracking: true, conversations: true, listings: true, listingsPush: true, listingAttributes: false };
  readonly credentialsSchema = z.object({ apiToken: z.string().trim().min(20, 'Prom API token looks too short').max(500) });
  readonly pushableStatuses: readonly OrderStatus[] = ['CONFIRMED', 'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELED', 'RETURNED'];
  readonly cancelReasons = PROM_CANCEL_REASONS;

  /** Overridable in tests. */
  httpOptions: HttpClientOptions = {};

  async testConnection(creds: PromCredentials) {
    await this.call<{ orders: PromOrder[] }>(creds, 'GET', '/orders/list', { limit: 1 });
    return {};
  }

  async *fetchOrders(creds: PromCredentials, opts: FetchOrdersOptions): AsyncIterable<NormalizedOrder> {
    const filter = opts.placed
      ? { date_from: formatPromQueryDate(opts.placed.from, 'kyiv'), date_to: formatPromQueryDate(opts.placed.to, 'kyiv') }
      : opts.modifiedSince
      ? { last_modified_from: formatPromQueryDate(opts.modifiedSince, 'kyiv') }
      : { date_from: formatPromQueryDate(new Date(Date.now() - INITIAL_ORDERS_DAYS * 86_400_000), 'kyiv') };
    let lastId: number | undefined;
    for (;;) {
      const { orders } = await this.call<{ orders: PromOrder[] }>(creds, 'GET', '/orders/list', {
        ...filter,
        limit: PAGE,
        last_id: lastId,
        sort_dir: 'desc',
      });
      for (const o of orders ?? []) yield mapPromOrder(o);
      if (!orders || orders.length < PAGE) return;
      const minId = Math.min(...orders.map((o) => o.id));
      if (lastId !== undefined && minId - 1 >= lastId) return; // no progress guard
      lastId = minId - 1;
    }
  }

  async pushOrderStatus(creds: PromCredentials, externalId: string, status: OrderStatus, opts: StatusChangeOptions) {
    if (!(status in STATUS_TO_PROM)) throw new MarketplaceUnsupportedError(`status ${status}`);
    const promStatus = STATUS_TO_PROM[status];
    if (promStatus === null || promStatus === undefined) return null;
    const body: Record<string, unknown> = { status: promStatus, ids: [Number(externalId)] };
    if (promStatus === 'canceled') {
      body.cancellation_reason = opts.cancelReason ?? 'another';
      if (body.cancellation_reason === 'another') body.cancellation_text = (opts.cancelText || 'Скасовано продавцем').slice(0, 500);
    }
    const res = await this.call<{ processed_ids?: number[]; warning_message?: string | null }>(creds, 'POST', '/orders/set_status', undefined, body);
    if (!res.processed_ids?.includes(Number(externalId))) {
      throw new MarketplaceError(`Prom did not accept status change${res.warning_message ? `: ${res.warning_message}` : ''}`, 422);
    }
    return promStatus;
  }

  async pushTracking(creds: PromCredentials, externalId: string, trackingNumber: string, provider: string | null) {
    const deliveryType = provider && TRACKING_PROVIDERS.has(provider) ? provider : 'nova_poshta';
    await this.call(creds, 'POST', '/delivery/save_declaration_id', undefined, {
      order_id: Number(externalId),
      declaration_id: trackingNumber,
      delivery_type: deliveryType,
    });
  }

  async *fetchConversations(creds: PromCredentials, opts: { since?: Date }): AsyncIterable<NormalizedConversation> {
    const since = opts.since ?? new Date(Date.now() - INITIAL_CHAT_DAYS * 86_400_000);
    let offset = 0;
    while (offset < MAX_ROOMS_PER_RUN) {
      const res = await this.chat<{ rooms: PromChatRoom[] }>(creds, 'GET', '/chat/rooms', {
        date_from: formatPromQueryDate(since, 'utc'),
        limit: ROOMS_PAGE,
        offset,
        sort: 'desc',
      });
      const rooms = res.rooms ?? [];
      for (const room of rooms) {
        const history = await this.chat<{ messages: PromChatMessage[] }>(creds, 'GET', '/chat/messages_history', {
          room_ident: room.ident,
          limit: 100,
          sort: 'desc',
        });
        const messages = [...(history.messages ?? [])].reverse();
        yield mapPromRoom(room, messages);
      }
      if (rooms.length < ROOMS_PAGE) return;
      offset += ROOMS_PAGE;
    }
  }

  async sendMessage(creds: PromCredentials, conversation: { externalId: string; externalUserId: string | null }, body: string) {
    const res = await this.chat<{ message_id: number }>(creds, 'POST', '/chat/send_message', undefined, {
      room_ident: conversation.externalId,
      ...(conversation.externalUserId ? { user_id: conversation.externalUserId } : {}),
      body,
    });
    return { externalId: String(res.message_id) };
  }

  async *fetchListings(creds: PromCredentials, opts: { modifiedSince?: Date }): AsyncIterable<NormalizedListing> {
    let lastId: number | undefined;
    for (;;) {
      const { products } = await this.call<{ products: PromProduct[] }>(creds, 'GET', '/products/list', {
        limit: PAGE,
        last_id: lastId,
        ...(opts.modifiedSince ? { last_modified_from: formatPromQueryDate(opts.modifiedSince, 'kyiv') } : {}),
      });
      for (const p of products ?? []) yield mapPromProduct(p);
      if (!products || products.length < PAGE) return;
      const minId = Math.min(...products.map((p) => p.id));
      if (lastId !== undefined && minId - 1 >= lastId) return;
      lastId = minId - 1;
    }
  }

  async findCategories(): Promise<ExternalCategory[]> {
    throw new MarketplaceUnsupportedError('category search');
  }

  async fetchListingAttributes(): Promise<ListingAttribute[]> {
    throw new MarketplaceUnsupportedError('listing attributes');
  }

  async updateListings(creds: PromCredentials, updates: ListingUpdate[]): Promise<ListingUpdateResult> {
    const result: ListingUpdateResult = { ok: [], errors: {} };
    for (let i = 0; i < updates.length; i += PAGE) {
      const batch = updates.slice(i, i + PAGE);
      const res = await this.call<{ processed_ids?: number[]; errors?: Record<string, unknown> }>(
        creds,
        'POST',
        '/products/edit',
        undefined,
        batch.map((u) => ({
          id: Number(u.externalId),
          ...(u.price !== undefined ? { price: u.price / 100 } : {}),
          ...(u.quantity !== undefined ? { quantity_in_stock: u.quantity, presence: u.quantity > 0 ? 'available' : 'not_available', in_stock: u.quantity > 0 } : {}),
        })),
      );
      const processed = new Set((res.processed_ids ?? []).map(String));
      for (const { externalId } of batch) {
        const err = res.errors?.[externalId];
        if (processed.has(externalId) && !err) result.ok.push(externalId);
        else result.errors[externalId] = err ? (typeof err === 'string' ? err : JSON.stringify(err)).slice(0, 300) : 'Prom не підтвердив зміну';
      }
    }
    return result;
  }

  // ── transport ──

  private async call<T>(creds: PromCredentials, method: 'GET' | 'POST', path: string, query?: Record<string, string | number | undefined>, body?: unknown): Promise<T> {
    const data = await requestJson<T & { error?: unknown }>(
      { method, url: `${BASE}${path}`, query, body, once: path === '/chat/send_message', headers: { Authorization: `Bearer ${creds.apiToken}`, 'X-LANGUAGE': 'uk' } },
      this.httpOptions,
    );
    // Prom sometimes reports errors with HTTP 200 and an "error" field.
    if (data && typeof data === 'object' && 'error' in data && data.error) {
      const msg = typeof data.error === 'string' ? data.error : JSON.stringify(data.error);
      if (/token|authori[sz]|auth/i.test(msg)) throw new MarketplaceAuthError(`Prom: ${msg}`);
      throw new MarketplaceError(`Prom: ${msg}`, 422);
    }
    return data;
  }

  /** Chat endpoints wrap payloads as { status: 'ok' | 'error', data }. */
  private async chat<T>(creds: PromCredentials, method: 'GET' | 'POST', path: string, query?: Record<string, string | number | undefined>, body?: unknown): Promise<T> {
    const res = await this.call<{ status?: string; data?: T; message?: string }>(creds, method, path, query, body);
    if (res.status && res.status !== 'ok') throw new MarketplaceError(`Prom chat: ${res.message ?? 'error'}`, 422);
    return (res.data ?? ({} as T)) as T;
  }
}
