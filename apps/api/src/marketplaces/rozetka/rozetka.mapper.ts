import { parseKyivDateTime } from '../../common/kyiv-time.js';
import { toMinor } from '../../common/money.js';
import type { ListingStatus, OrderOutcome, OrderStatus, PaymentStatus } from '../../generated/prisma/enums.js';
import type { ExternalCategory, ListingAttribute, NormalizedConversation, NormalizedListing, NormalizedMessage, NormalizedOrder } from '../marketplace.types.js';
import type { RozetkaCategory, RozetkaChat, RozetkaGoods, RozetkaMessage, RozetkaOrder, RozetkaParam, RozetkaPerson } from './rozetka.types.js';

// ── Statuses ──
const ids = (status: OrderStatus, list: number[]) => list.map((id) => [id, status] as const);

/** Rozetka has ~90 statuses; anything not listed falls back to its status group. */
const STATUS_BY_ID = new Map<number, OrderStatus>([
  ...ids('NEW', [1, 46, 52, 79]),
  ...ids('CONFIRMED', [2, 26, 27, 37, 47, 53, 54, 55, 57, 61, 62, 69, 70, 78, 80]),
  ...ids('SHIPPED', [3, 4, 56, 58, 59, 60, 63, 64, 65, 66, 67, 81, 82]),
  ...ids('DELIVERED', [5, 73, 74, 76]),
  ...ids('COMPLETED', [6, 68, 87]),
  ...ids('RETURNED', [11, 12, 19, 71, 72, 83, 84, 85, 86, 89, 90, 91]),
  ...ids('CANCELED', [13, 16, 17, 18, 20, 24, 25, 28, 29, 30, 31, 33, 38, 40, 42, 43, 44, 45, 49, 50, 51, 75, 77, 88]),
]);

export function mapRozetkaStatus(id: number, group?: number | null): OrderStatus {
  const known = STATUS_BY_ID.get(id);
  if (known) return known;
  return group === 3 ? 'CANCELED' : group === 2 ? 'COMPLETED' : group === 1 ? 'CONFIRMED' : 'NEW';
}

/** Cancel reasons are separate order statuses on Rozetka; the value is the status id. */
export const ROZETKA_CANCEL_REASONS = [
  { value: '42', label: 'Немає в наявності' },
  { value: '18', label: 'Не вдалося зв’язатися з покупцем' },
  { value: '40', label: 'Покупець передумав' },
  { value: '38', label: 'Не підходить товар' },
  { value: '29', label: 'Змінилася ціна' },
  { value: '17', label: 'Не влаштовує оплата' },
  { value: '33', label: 'Не влаштовує доставка' },
  { value: '28', label: 'Некоректні контакти' },
  { value: '43', label: 'Брак' },
] as const;

// ── Orders ──
/** Only what the buyer did for sure. "Could not reach", "fake order" and the like are the seller's word, so they are left out. */
const OUTCOME = new Map<number, OrderOutcome>([
  [6, 'RECEIVED'],
  [68, 'RECEIVED'],
  [11, 'NOT_COLLECTED'], // did not come for the order
  [12, 'NOT_COLLECTED'], // refused at the counter
  [40, 'BUYER_CANCELED'], // changed their mind
  [45, 'BUYER_CANCELED'], // canceled by the buyer
  [50, 'BUYER_CANCELED'], // never paid
]);

const personName = (p: RozetkaPerson | string | null | undefined) =>
  typeof p === 'string' ? p.trim() : p?.full_name?.trim() || [p?.last_name, p?.first_name, p?.second_name].filter(Boolean).join(' ').trim();

export function mapRozetkaOrder(o: RozetkaOrder): NormalizedOrder {
  const photos = new Map((o.items_photos ?? []).map((p) => [p.id, p.url]));
  const all = o.purchases ?? [];
  // Removed/returned lines leave the order, unless that would empty it (then the order status tells the story).
  const current = all.filter((p) => p.status === undefined || p.status === null || p.status === 1);
  const items = (current.length ? current : all).map((p) => {
    const quantity = Math.max(1, Math.round(Number(p.quantity) || 1));
    const unitPrice = toMinor(p.price_with_discount ?? p.price);
    return {
      externalId: p.item_id != null ? String(p.item_id) : null,
      sku: p.item?.article || p.item?.price_offer_id || null,
      name: p.item_name,
      imageUrl: (p.item_id != null && photos.get(p.item_id)) || null,
      quantity,
      unitPrice,
      total: toMinor(p.cost_with_discount ?? p.cost) || unitPrice * quantity,
    };
  });
  const subtotal = items.reduce((s, i) => s + i.total, 0);
  const d = o.delivery;
  const city = typeof d?.city === 'string' ? d.city : (d?.city?.name_ua ?? d?.city?.title ?? d?.city?.name);
  const address = [
    city,
    d?.place_street,
    d?.place_house && `буд. ${d.place_house}`,
    d?.place_flat && `кв. ${d.place_flat}`,
    d?.place_number && `відділення №${d.place_number}`,
  ].filter(Boolean);

  return {
    externalId: String(o.id),
    number: `R-${o.id}`,
    status: mapRozetkaStatus(o.status, o.status_group),
    externalStatus: String(o.status),
    paymentStatus: mapPayment(o),
    paymentMethod: o.payment_type_name ?? null,
    currency: 'UAH',
    subtotal,
    deliveryCost: toMinor(d?.cost ?? 0),
    total: toMinor(o.cost_with_discount ?? o.cost) || subtotal,
    commission: 0, // Not part of the order; estimated from the listing where profit is shown.
    customer: {
      name: personName(o.user_title) || personName(o.recipient_title) || personName(d?.recipient_title) || o.user?.contact_fio || `Покупець Rozetka #${o.user?.id ?? o.id}`,
      phone: o.user_phone || o.recipient_phone || d?.recipient_phone || null,
      email: null,
      note: o.comment || null,
    },
    deliveryMethod: d?.delivery_service_name ?? null,
    deliveryProvider: mapProvider(d?.delivery_service_name),
    deliveryAddress: address.length ? address.join(', ') : null,
    trackingNumber: o.ttn || null,
    outcome: OUTCOME.get(o.status) ?? null,
    buyerRating: [1, 2, 3].includes(Number(o.user_rating)) ? Number(o.user_rating) : null,
    placedAt: parseKyivDateTime(o.created) ?? new Date(),
    externalUpdatedAt: parseKyivDateTime(o.changed),
    items,
    raw: o,
  };
}

function mapPayment(o: RozetkaOrder): PaymentStatus {
  if (o.status === 72) return 'REFUNDED';
  return o.status_payment?.name === 'paid' ? 'PAID' : 'UNPAID';
}

function mapProvider(name: string | null | undefined) {
  const n = name?.toLowerCase() ?? '';
  if (/нова пошта|новая почта|nova poshta/.test(n)) return 'nova_poshta';
  if (/укрпошта|укрпочта/.test(n)) return 'ukrposhta';
  if (/meest|міст|мист/.test(n)) return 'meest';
  if (/rozetka|розетк/.test(n)) return 'rozetka_delivery';
  return null;
}

// ── Chats ──
const stripHtml = (s: string | null) =>
  s
    ?.replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim() || null;

const chatTitle = (c: RozetkaChat) => c.user_fio || c.user?.contact_fio || `Покупець #${c.user_id ?? c.id}`;

export function mapRozetkaMessage(m: RozetkaMessage, chat: RozetkaChat): NormalizedMessage {
  const fromSeller = m.sender === 2 || Boolean(m.seller);
  const system = !fromSeller && (m.sender === 0 || m.sender === 1);
  const sentAt = parseKyivDateTime(m.created) ?? new Date();
  const readMarket = parseKyivDateTime(chat.read_market);
  const files = m.files ?? [];
  const body = stripHtml(m.body);
  return {
    // The documented message examples carry no id; time + sender is stable inside a chat.
    externalId: m.id != null ? String(m.id) : `${sentAt.getTime()}-${m.sender}`,
    direction: fromSeller ? 'OUTBOUND' : 'INBOUND',
    kind: system ? 'SYSTEM' : files.length && !body ? 'ATTACHMENT' : 'TEXT',
    body,
    authorName: fromSeller ? (m.seller?.fio ?? null) : system ? 'Rozetka' : chatTitle(chat),
    isRead: fromSeller || system || Boolean(m.read) || (readMarket !== null && readMarket >= sentAt),
    sentAt,
    payload: files.length ? { attachments: files.map((f) => ({ name: f.name, type: f.typeName ?? null, mime: null, url: null })) } : null,
  };
}

export function mapRozetkaChat(c: RozetkaChat): NormalizedConversation {
  const messages = (c.messages ?? []).map((m) => mapRozetkaMessage(m, c)).sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
  return {
    externalId: String(c.id),
    externalUserId: c.user_id != null ? String(c.user_id) : c.user ? String(c.user.id) : null,
    title: chatTitle(c),
    customerPhone: null,
    archived: c.trash_market === 1,
    lastMessageAt: parseKyivDateTime(c.updated),
    messages,
  };
}

// ── Listings ──
/** null = the item is in the seller's price list but not published on Rozetka yet. */
export function mapRozetkaGoods(g: RozetkaGoods): NormalizedListing | null {
  if (g.rz_item_id == null) return null;
  let status: ListingStatus;
  if (g.available === 2 || g.rz_sell_status === 8) status = 'HIDDEN';
  else if (g.available === 0 || [0, 5, 6, 7].includes(g.rz_sell_status ?? -1)) status = 'OUT_OF_STOCK';
  else status = 'ACTIVE';
  const commission = g.commission_percent == null || g.commission_percent === '' ? NaN : Number(g.commission_percent);
  const image = g.photo_preview?.[0];
  return {
    externalId: String(g.rz_item_id),
    externalSku: g.article || g.price_offer_id || null,
    title: g.name_ua || g.name || `Товар ${g.rz_item_id}`,
    price: toMinor(g.price),
    currency: 'UAH',
    quantity: g.stock_quantity ?? null,
    status,
    externalStatus: g.upload_status_title ?? String(g.rz_sell_status ?? ''),
    url: g.url || null,
    imageUrl: image?.startsWith('https://') ? image : null,
    commissionBp: Number.isFinite(commission) ? Math.round(commission * 100) : null,
    variantGroup: g.rz_group_id ? String(g.rz_group_id) : null,
    content: {
      titleUk: g.name_ua || null,
      titleRu: g.name_ru || null,
      descriptionUk: g.description_ua || null,
      descriptionRu: g.description || null,
      keywords: null,
      category: g.rz_category?.title_ua || g.rz_category?.title || null,
      categoryId: g.rz_category?.id ? String(g.rz_category.id) : null,
      ownCategory: g.price_category?.title_ua || g.price_category?.title || null,
      images: [...new Set((g.photo?.length ? g.photo : (g.photo_preview ?? [])).filter((u) => u?.startsWith('https://')))],
      lockedFields: g.non_editable_fields ?? [],
    },
  };
}

export function mapRozetkaCategory(c: RozetkaCategory): ExternalCategory {
  const parents = new Map(Object.values(c.parents ?? {}).map((p) => [p.id ?? p.category_id, p]));
  const path: string[] = [];
  for (let p = parents.get(c.parent_id ?? 0); p && path.length < 10; p = parents.get(p.parent_id ?? 0)) path.unshift(p.name);
  return { id: String(c.id ?? c.category_id), name: c.name, path, leaf: Object.keys(c.children ?? {}).length === 0 };
}

export function mapRozetkaParams(params: RozetkaParam[]): ListingAttribute[] {
  return params.flatMap((p) => {
    const raw = p.value_ua || p.value;
    const value = Array.isArray(raw)
      ? raw.map((v) => v.value).filter((v) => v !== null && v !== undefined && v !== '').join(', ')
      : typeof raw === 'boolean'
        ? raw ? 'так' : 'ні'
        : String(raw ?? '').trim();
    return value && p.title ? [{ id: String(p.id), title: p.title, value, unit: p.unit || null }] : [];
  });
}
