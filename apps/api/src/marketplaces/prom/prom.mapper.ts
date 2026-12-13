import { kyivOffsetMinutes } from '../../common/kyiv-time.js';
import { toMinor } from '../../common/money.js';
import type { ListingStatus, OrderOutcome, OrderStatus, PaymentStatus } from '../../generated/prisma/enums.js';
import type { NormalizedConversation, NormalizedListing, NormalizedMessage, NormalizedOrder } from '../marketplace.types.js';
import type { PromChatMessage, PromChatRoom, PromOrder, PromProduct } from './prom.types.js';

// ── Dates ──
// Prom returns ISO strings; when one lacks a timezone, orders are Kyiv-local
// and chat timestamps are UTC (per spec).
const HAS_TZ = /(Z|[+-]\d{2}:?\d{2})$/i;

export function parsePromDate(value: string | null | undefined, assume: 'kyiv' | 'utc' = 'kyiv'): Date | null {
  if (!value) return null;
  const v = value.trim().replace(' ', 'T');
  if (HAS_TZ.test(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const asUtc = new Date(`${v}Z`);
  if (Number.isNaN(asUtc.getTime())) return null;
  if (assume === 'utc') return asUtc;
  return new Date(asUtc.getTime() - kyivOffsetMinutes(asUtc) * 60_000);
}

/** "YYYY-MM-DDTHH:mm:ss" in the given zone, as Prom query params expect. */
export function formatPromQueryDate(d: Date, zone: 'kyiv' | 'utc'): string {
  const shifted = zone === 'utc' ? d : new Date(d.getTime() + kyivOffsetMinutes(d) * 60_000);
  return shifted.toISOString().slice(0, 19);
}

// ── Orders ──
export const PROM_TO_STATUS: Record<string, OrderStatus> = {
  pending: 'NEW',
  draft: 'NEW',
  received: 'CONFIRMED',
  paid: 'PAID',
  delivered: 'COMPLETED',
  canceled: 'CANCELED',
};

/** Unified → Prom. null = CRM-only status (kept locally, not pushed). */
export const STATUS_TO_PROM: Partial<Record<OrderStatus, string | null>> = {
  CONFIRMED: 'received',
  PAID: 'paid',
  SHIPPED: null,
  DELIVERED: 'delivered',
  COMPLETED: 'delivered',
  CANCELED: 'canceled',
  RETURNED: null,
};

export const PROM_CANCEL_REASONS = [
  { value: 'not_available', label: 'Товару немає в наявності' },
  { value: 'buyers_request', label: 'На прохання покупця' },
  { value: 'duplicate', label: 'Дублікат замовлення' },
  { value: 'invalid_phone_number', label: 'Невірний номер телефону' },
  { value: 'payment_not_received', label: 'Оплату не отримано' },
  { value: 'no_product_variants', label: 'Немає потрібного варіанту' },
  { value: 'another', label: 'Інша причина' },
] as const;

const PAYMENT: Record<string, PaymentStatus> = { paid: 'PAID', unpaid: 'UNPAID', refunded: 'REFUNDED', paid_out: 'PAID_OUT' };

/** `unified_status` values are not documented; these are the ones seen on real orders. A failed payment is not the buyer's refusal. */
function promOutcome(o: PromOrder): OrderOutcome | null {
  const delivery = o.delivery_provider_data?.unified_status;
  if (delivery === 'rejected') return 'NOT_COLLECTED';
  if (o.cancellation?.initiator === 'user' && !/оплат/i.test(o.cancellation.title ?? '')) return 'BUYER_CANCELED';
  return o.status === 'delivered' || delivery === 'delivered' || delivery === 'delivered_cash_cruise' ? 'RECEIVED' : null;
}

export function mapPromOrder(o: PromOrder): NormalizedOrder {
  const name = [o.client_last_name, o.client_first_name, o.client_second_name].filter(Boolean).join(' ').trim();
  const items = (o.products ?? []).map((p) => {
    const quantity = Math.max(1, Math.round(Number(p.quantity) || 1));
    const unitPrice = toMinor(p.price);
    const total = toMinor(p.total_price) || unitPrice * quantity;
    return {
      externalId: p.id != null ? String(p.id) : null,
      sku: p.sku || p.external_id || null,
      name: p.name,
      imageUrl: p.image || null,
      quantity,
      unitPrice,
      total,
    };
  });
  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const total = toMinor(o.price) || subtotal;
  const deliveryCost = toMinor(o.delivery_cost ?? 0);
  const commission = o.cpa_commission?.is_refunded ? 0 : toMinor(o.cpa_commission?.amount ?? 0);

  return {
    externalId: String(o.id),
    number: `P-${o.id}`,
    status: PROM_TO_STATUS[o.status] ?? 'NEW',
    externalStatus: o.status,
    paymentStatus: o.payment_data ? (PAYMENT[o.payment_data.status] ?? 'UNPAID') : 'UNPAID',
    paymentMethod: o.payment_option?.name ?? null,
    currency: 'UAH',
    subtotal,
    deliveryCost,
    total,
    commission,
    customer: {
      name: name || `Покупець Prom #${o.client_id ?? o.id}`,
      phone: o.phone || null,
      email: o.email || null,
      note: o.client_notes || null,
    },
    deliveryMethod: o.delivery_option?.name ?? null,
    deliveryProvider: o.delivery_provider_data?.provider ?? null,
    deliveryAddress: o.delivery_address || null,
    trackingNumber: o.delivery_provider_data?.declaration_number || null,
    outcome: promOutcome(o),
    buyerRating: null,
    placedAt: parsePromDate(o.date_created) ?? new Date(),
    externalUpdatedAt: parsePromDate(o.date_modified ?? null),
    items,
    raw: o,
  };
}

// ── Chat ──
export function mapPromMessage(m: PromChatMessage): NormalizedMessage {
  const kind = m.type === 'context' ? 'CONTEXT' : m.type === 'attachment' ? 'ATTACHMENT' : m.type === 'message' ? 'TEXT' : 'SYSTEM';
  const payload =
    kind === 'CONTEXT'
      ? { itemType: m.context_item_type, itemId: m.context_item_id, imageUrl: m.context_item_image_url }
      : kind === 'ATTACHMENT'
        ? { attachments: (m.attachments ?? []).map((a) => ({ name: a.attachment_name, type: a.attachment_type, mime: a.attachment_mime_type, url: a.attachment_url })) }
        : null;
  return {
    externalId: String(m.id),
    direction: m.is_sender ? 'OUTBOUND' : 'INBOUND',
    kind,
    body: m.body,
    authorName: m.user_name,
    isRead: m.is_sender || m.status === 'read',
    sentAt: parsePromDate(m.date_sent, 'utc') ?? new Date(),
    payload,
  };
}

export function mapPromRoom(room: PromChatRoom, messages: PromChatMessage[]): NormalizedConversation {
  const buyer = messages.find((m) => !m.is_sender && m.user_name);
  return {
    externalId: room.ident,
    externalUserId: buyer?.user_ident ?? null,
    title: buyer?.user_name ?? `Покупець #${room.buyer_client_id ?? room.id}`,
    customerPhone: messages.find((m) => !m.is_sender && m.user_phone)?.user_phone ?? null,
    archived: room.status !== 'active',
    lastMessageAt: parsePromDate(room.date_sent, 'utc'),
    messages: messages.map(mapPromMessage),
  };
}

// ── Listings ──
export function mapPromProduct(p: PromProduct): NormalizedListing {
  let status: ListingStatus;
  if (p.status === 'deleted' || p.status === 'deleted_by_moderator') status = 'DELETED';
  else if (p.status === 'approval_pending' || p.status === 'editing_required') status = 'MODERATION';
  else if (p.status !== 'on_display') status = 'HIDDEN';
  else if (p.presence === 'not_available' || !p.in_stock) status = 'OUT_OF_STOCK';
  else status = 'ACTIVE';
  return {
    externalId: String(p.id),
    externalSku: p.sku || p.external_id || null,
    title: p.name,
    price: toMinor(p.price ?? 0),
    currency: p.currency || 'UAH',
    quantity: p.quantity_in_stock ?? null,
    status,
    externalStatus: p.status,
    url: null,
    imageUrl: p.main_image || null,
    variantGroup: p.variation_group_id ? String(p.variation_group_id) : null,
    content: {
      titleUk: p.name_multilang?.uk || (p.name_multilang?.ru ? null : p.name) || null,
      titleRu: p.name_multilang?.ru || null,
      descriptionUk: p.description_multilang?.uk || (p.description_multilang?.ru ? null : p.description) || null,
      descriptionRu: p.description_multilang?.ru || null,
      keywords: p.keywords || null,
      category: p.category?.caption || null,
      categoryId: p.category?.id ? String(p.category.id) : null,
      ownCategory: p.group?.name || null,
      images: [...new Set([p.main_image, ...(p.images ?? []).map((i) => i.url)].filter((u): u is string => Boolean(u?.startsWith('https://'))))],
      lockedFields: [],
    },
  };
}
