import type { ZodType } from 'zod';
import type {
  ListingStatus,
  Marketplace,
  MessageDirection,
  MessageKind,
  OrderOutcome, OrderStatus,
  PaymentStatus,
} from '../generated/prisma/enums.js';

/** How far back the first order sync of a newly connected shop goes. Older orders follow in the background. */
export const INITIAL_ORDERS_DAYS = 90;
/** How far back that background load goes. */
export const HISTORY_DAYS = 3 * 365;

export interface FetchOrdersOptions {
  /** Orders changed since this moment. */
  modifiedSince?: Date;
  /** Orders placed in this period, whole days included. Used to load the past piece by piece. */
  placed?: { from: Date; to: Date };
}

/** Marketplace-agnostic shapes every adapter produces. Money in minor units. */

export interface NormalizedOrderItem {
  externalId: string | null;
  sku: string | null;
  name: string;
  imageUrl: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface NormalizedOrder {
  externalId: string;
  number: string;
  status: OrderStatus;
  externalStatus: string;
  paymentStatus: PaymentStatus;
  paymentMethod: string | null;
  currency: string;
  subtotal: number;
  deliveryCost: number;
  total: number;
  commission: number;
  customer: { name: string; phone: string | null; email: string | null; note: string | null };
  deliveryMethod: string | null;
  deliveryProvider: string | null;
  deliveryAddress: string | null;
  trackingNumber: string | null;
  outcome: OrderOutcome | null;
  buyerRating: number | null;
  placedAt: Date;
  externalUpdatedAt: Date | null;
  items: NormalizedOrderItem[];
  raw: unknown;
}

export interface NormalizedMessage {
  externalId: string;
  direction: MessageDirection;
  kind: MessageKind;
  body: string | null;
  authorName: string | null;
  isRead: boolean;
  sentAt: Date;
  payload: unknown;
}

export interface NormalizedConversation {
  externalId: string;
  externalUserId: string | null;
  title: string;
  customerPhone: string | null;
  archived: boolean;
  lastMessageAt: Date | null;
  messages: NormalizedMessage[];
}

export interface NormalizedListing {
  externalId: string;
  externalSku: string | null;
  title: string;
  price: number;
  currency: string;
  quantity: number | null;
  status: ListingStatus;
  externalStatus: string;
  url: string | null;
  imageUrl: string | null;
  /** Commission in basis points, when the marketplace reports it per listing. */
  commissionBp?: number | null;
  /** Same value for listings the marketplace treats as variants of one product. */
  variantGroup?: string | null;
  content?: NormalizedContent;
}

/** Texts and photos of a listing. Descriptions are untrusted HTML. */
export interface NormalizedContent {
  titleUk: string | null;
  titleRu: string | null;
  descriptionUk: string | null;
  descriptionRu: string | null;
  keywords: string | null;
  category: string | null;
  categoryId?: string | null;
  ownCategory?: string | null;
  images: string[];
  lockedFields: string[];
}

export interface ExternalCategory {
  id: string;
  name: string;
  /** Names of the parents, top first. */
  path: string[];
  /** Products can only be placed in an end category. */
  leaf: boolean;
}

export interface ListingAttribute {
  id: string;
  title: string;
  value: string;
  unit: string | null;
}

/** Price (minor units) and/or quantity to set on a published listing. */
export interface ListingUpdate {
  externalId: string;
  price?: number;
  quantity?: number;
}

export interface ListingUpdateResult {
  ok: string[];
  /** externalId -> reason */
  errors: Record<string, string>;
}

export interface StatusChangeOptions {
  trackingNumber?: string | null;
  cancelReason?: string;
  cancelText?: string;
}

export interface AdapterCapabilities {
  orders: boolean;
  orderStatusPush: boolean;
  tracking: boolean;
  conversations: boolean;
  listings: boolean;
  /** Can change price and quantity of published listings. */
  listingsPush: boolean;
  /** Characteristics of a listing can be read. */
  listingAttributes: boolean;
}

export interface MarketplaceAdapter<C = unknown> {
  readonly marketplace: Marketplace;
  readonly capabilities: AdapterCapabilities;
  /** Validates credentials submitted when connecting a shop. */
  readonly credentialsSchema: ZodType<C>;
  /** Unified statuses an operator may set; each maps to something the marketplace accepts (or is CRM-only). */
  readonly pushableStatuses: readonly OrderStatus[];
  readonly cancelReasons: readonly { value: string; label: string }[];

  testConnection(creds: C): Promise<{ externalAccountId?: string }>;
  fetchOrders(creds: C, opts: FetchOrdersOptions): AsyncIterable<NormalizedOrder>;
  /** Returns the new marketplace-native status, or null when the status is CRM-only. */
  pushOrderStatus(creds: C, externalId: string, status: OrderStatus, opts: StatusChangeOptions): Promise<string | null>;
  pushTracking(creds: C, externalId: string, trackingNumber: string, provider: string | null): Promise<void>;
  fetchConversations(creds: C, opts: { since?: Date }): AsyncIterable<NormalizedConversation>;
  sendMessage(creds: C, conversation: { externalId: string; externalUserId: string | null }, body: string): Promise<{ externalId: string }>;
  fetchListings(creds: C, opts: { modifiedSince?: Date }): AsyncIterable<NormalizedListing>;
  /** Looks up the marketplace's category tree by id or by name. */
  findCategories(creds: C, query: { id?: string; name?: string }): Promise<ExternalCategory[]>;
  fetchListingAttributes(creds: C, externalId: string): Promise<ListingAttribute[]>;
  updateListings(creds: C, updates: ListingUpdate[]): Promise<ListingUpdateResult>;
}

// ── Errors ──
export class MarketplaceError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'MarketplaceError';
  }
}

/** Credentials rejected: shop goes to AUTH_ERROR and sync stops until fixed. */
export class MarketplaceAuthError extends MarketplaceError {
  constructor(message = 'Marketplace rejected the credentials') {
    super(message, 401, false);
    this.name = 'MarketplaceAuthError';
  }
}

/** The marketplace's bot protection turned our server away before looking at the token. Retrying does not help. */
export class MarketplaceBlockedError extends MarketplaceError {
  constructor(readonly byRegion: boolean, status: number) {
    super(
      byRegion
        ? 'Маркетплейс не приймає запити з країни, де стоїть сервер CRM. Ваш токен тут ні до чого.'
        : 'Захист маркетплейсу від ботів не пропустив запит сервера CRM. Ваш токен тут ні до чого, спробуйте пізніше.',
      status,
      false,
    );
    this.name = 'MarketplaceBlockedError';
  }
}

/** The owner keeps this shop read-only: nothing was sent to the marketplace. */
export class ShopLockedError extends MarketplaceError {
  constructor(shopName: string) {
    super(`Магазин «${shopName}» закрито від змін, на маркетплейс нічого не відправлено. Відкрити його може власник у розділі «Магазини».`, 400, false);
    this.name = 'ShopLockedError';
  }
}

export function assertWritable(shop: { name: string; writeLocked: boolean }) {
  if (shop.writeLocked) throw new ShopLockedError(shop.name);
}

export class MarketplaceUnsupportedError extends MarketplaceError {
  constructor(what: string) {
    super(`Not supported by this marketplace: ${what}`, 400, false);
    this.name = 'MarketplaceUnsupportedError';
  }
}
