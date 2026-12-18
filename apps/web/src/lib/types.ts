export type Role = 'OWNER' | 'ADMIN' | 'MANAGER' | 'OPERATOR';
export type Marketplace = 'PROM' | 'ROZETKA' | 'OLX';
export type OrderStatus = 'NEW' | 'CONFIRMED' | 'PAID' | 'SHIPPED' | 'DELIVERED' | 'COMPLETED' | 'CANCELED' | 'RETURNED';
export type PaymentStatus = 'UNPAID' | 'PAID' | 'REFUNDED' | 'PAID_OUT';

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Me {
  user: { id: string; email: string; name: string };
  organization: { id: string; name: string; slug: string; plan: string } | null;
  role: Role | null;
  /** Bars on the overview are divided by marketplace. */
  splitChart: boolean;
  /** Refused parcels waiting at the post office are shown. */
  showReturns: boolean;
  organizations: { id: string; name: string; slug: string; plan: string; role: Role }[];
  isPlatformAdmin: boolean;
  /** The platform admin signed in as this user. */
  impersonatedBy: { id: string; name: string } | null;
}

export interface ShopRef {
  id: string;
  name: string;
  marketplace: Marketplace;
  /** Sent only where the CRM could change something on the marketplace. */
  writeLocked?: boolean;
  /** The owner lets waybill numbers through while the shop is locked. */
  pushTracking?: boolean;
}

export interface SyncRun {
  id: string;
  shopId: string;
  kind: 'ORDERS' | 'CONVERSATIONS' | 'LISTINGS';
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  startedAt: string;
  finishedAt: string | null;
  created: number;
  updated: number;
  error: string | null;
}

export interface Shop extends ShopRef {
  status: 'ACTIVE' | 'PAUSED' | 'AUTH_ERROR';
  lastError: string | null;
  syncEnabled: boolean;
  presetId: string | null;
  autoPushStock: boolean;
  writeLocked: boolean;
  pushTracking: boolean;
  /** Orders become completed once the buyer collects the parcel. */
  autoComplete: boolean;
  /** null = the common Nova Poshta sender */
  postSenderId: string | null;
  createdAt: string;
  _count?: { orders: number; conversations: number; listings: number };
  lastRuns?: SyncRun[];
}

export interface MarketplaceInfo {
  marketplace: Marketplace;
  available: boolean;
  pushableStatuses: OrderStatus[];
  cancelReasons: { value: string; label: string }[];
  /** Posts whose stickers the marketplace prints and whose waybills it makes. */
  post: { labels: string[]; creates: string[] };
}

export interface BuyerHistory {
  received: number;
  notCollected: number;
  canceled: number;
  /** Rozetka's estimate: 1 usually collects, 3 rarely. */
  rating: number | null;
  risky: boolean;
}

export interface OrderRow {
  id: string;
  number: string;
  status: OrderStatus;
  externalStatus: string | null;
  paymentStatus: PaymentStatus;
  total: number;
  currency: string;
  customerName: string;
  customerPhone: string | null;
  trackingNumber: string | null;
  deliveryMethod: string | null;
  deliveryProvider: string | null;
  /** What Nova Poshta says about `parcelNumber`; means nothing once the order has another number. */
  parcelNumber: string | null;
  parcelCode: number | null;
  parcelStatus: string | null;
  /** The cash on delivery Nova Poshta sends back, minor units, and when it was paid out (or marked by hand). */
  codAmount: number | null;
  codNumber: string | null;
  codPaidAt: string | null;
  /** A refused parcel back at the seller's branch, until they collect it. */
  returnArrivedAt: string | null;
  returnReceivedAt: string | null;
  returnPlace: string | null;
  outcome: 'RECEIVED' | 'NOT_COLLECTED' | 'BUYER_CANCELED' | null;
  buyer: BuyerHistory | null;
  placedAt: string;
  shop: ShopRef;
  /** The first few lines; `_count` has the full number. */
  items: { id: string; name: string; imageUrl: string | null; quantity: number }[];
  _count: { items: number };
}

export interface OrderEvent {
  id: string;
  type: 'CREATED' | 'STATUS_CHANGED' | 'PAYMENT_CHANGED' | 'TRACKING_SET' | 'NOTE' | 'ASSIGNED' | 'SYNC_UPDATED';
  userId: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}

/** What was typed in when the waybill was made. */
/** A parcel brought to the door by a courier. */
export interface Door {
  cityRef: string;
  cityName: string;
  streetRef: string;
  streetName: string;
  house: string;
  flat?: string;
}

export interface WaybillForm {
  senderId: string;
  /** A branch or locker, or else `door`. */
  warehouseRef?: string;
  door?: Door;
  codMode?: 'TRANSFER' | 'CONTROL';
  lastName: string;
  firstName: string;
  middleName?: string;
  phone: string;
  description: string;
  senderPays: boolean;
  declared: number;
  cod: number;
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface Waybill {
  /** UNKNOWN: Nova Poshta did not answer, the waybill may exist. */
  state: 'CREATING' | 'CREATED' | 'UNKNOWN';
  number: string | null;
  /** "nova_poshta" is made with the seller's own key, others by the marketplace. */
  carrier: string;
  form: WaybillForm | null;
  senderName: string | null;
  recipientName: string;
  recipientPhone: string;
  address: string;
  senderPays: boolean;
  declared: number;
  cod: number;
  codFee: number | null;
  deliveryCost: number | null;
  estimatedDate: string | null;
}

export interface PostSender {
  id: string;
  name: string;
  /** The common one: for shops without their own. */
  isDefault: boolean;
  /** The person and the branch are chosen: waybills can be made. */
  ready: boolean;
  contactRef: string | null;
  contactName: string | null;
  cityName: string | null;
  warehouseRef: string | null;
  warehouseName: string | null;
  codMode: 'TRANSFER' | 'CONTROL';
  senderPays: boolean;
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  description: string | null;
  updatedAt: string;
}

export interface OrderDetail extends Omit<OrderRow, '_count' | 'items'> {
  subtotal: number;
  codFee: number | null;
  codCreatedAt: string | null;
  /** Who marked the money as in; empty when Nova Poshta said so. */
  codPaidBy: string | null;
  returnNumber: string | null;
  returnStatus: string | null;
  deliveryCost: number;
  commission: number;
  paymentMethod: string | null;
  customerEmail: string | null;
  customerNote: string | null;
  deliveryAddress: string | null;
  managerNote: string | null;
  assigneeId: string | null;
  externalId: string;
  customer: { id: string; name: string; phone: string | null; email: string | null; _count: { orders: number } } | null;
  items: {
    id: string;
    name: string;
    sku: string | null;
    imageUrl: string | null;
    quantity: number;
    packSize: number;
    unitPrice: number;
    total: number;
    product: { id: string; sku: string; name: string; stockOnHand: number; stockReserved: number } | null;
  }[];
  events: OrderEvent[];
  waybill: Waybill | null;
  /** null when some line has no linked product or no purchase cost. */
  profit: { amount: number; cost: number; commission: number; commissionSource: 'ACTUAL' | 'ESTIMATE' | 'UNKNOWN' } | null;
  allowedTransitions: OrderStatus[];
  users: { id: string; name: string }[];
}

export interface Conversation {
  id: string;
  title: string;
  status: 'OPEN' | 'ARCHIVED';
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessageText: string | null;
  shop: ShopRef;
  customer: { id: string; name: string; phone: string | null } | null;
}

export interface Message {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  kind: 'TEXT' | 'CONTEXT' | 'ATTACHMENT' | 'SYSTEM';
  body: string | null;
  authorName: string | null;
  payload: Record<string, unknown> | null;
  delivery: 'PENDING' | 'SENT' | 'FAILED';
  sentAt: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  note: string | null;
  tags: string[];
  createdAt: string;
  lifetimeValue: number;
  lastOrderAt?: string | null;
  _count?: { orders: number };
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  price: number;
  cost: number;
  stockOnHand: number;
  stockReserved: number;
  available: number;
  isArchived: boolean;
  options?: Record<string, string>;
  group?: { name: string; axes: string[] } | null;
  category?: { id: string; name: string } | null;
  _count?: { listings: number };
}

export interface Listing {
  id: string;
  externalId: string;
  externalSku: string | null;
  title: string;
  price: number;
  packSize: number;
  status: string;
  imageUrl: string | null;
  shop: ShopRef;
  product: { id: string; sku: string; name: string } | null;
}

export type OfferWarning = 'NO_COST' | 'NO_COMMISSION' | 'NO_PRICE' | 'CURRENCY' | 'LOSS' | 'BIG_CHANGE' | 'ZERO_STOCK';

/** One listing of a catalog product: what is live now and what the preset wants. */
export interface Offer {
  listingId: string;
  title: string;
  url: string | null;
  externalSku: string | null;
  status: string;
  shop: ShopRef;
  product: { id: string; sku: string; name: string };
  packSize: number;
  preset: { id: string; name: string; inherited: boolean } | null;
  manualPrice: number | null;
  commissionBp: number | null;
  currentPrice: number;
  newPrice: number | null;
  currentQuantity: number | null;
  newQuantity: number;
  currentProfit: number | null;
  newProfit: number | null;
  priceChanged: boolean;
  quantityChanged: boolean;
  pushError: string | null;
  warnings: OfferWarning[];
}

export interface ApplyResult {
  updated: string[];
  errors: Record<string, string>;
}

export interface PricePreset {
  id: string;
  name: string;
  mode: 'MARKUP' | 'MARGIN';
  percentBp: number;
  fixedAmount: number;
  coverCommission: boolean;
  commissionBp: number | null;
  rounding: 'UNIT' | 'TEN' | 'NINE';
  stockBuffer: number;
  maxQuantity: number | null;
  shops?: ShopRef[];
  _count?: { shops: number; listings: number };
}

export interface Category {
  id: string;
  name: string;
  products: number;
  rozetka: { id: string; name: string | null } | null;
  onProm: { name: string; products: number }[];
  onRozetka: { name: string; products: number }[];
  misplacedOnRozetka: number;
}

export interface Categories {
  items: Category[];
  uncategorized: number;
  canSearchRozetka: boolean;
}

export interface RozetkaCategory {
  id: string;
  name: string;
  path: string[];
  products?: number;
}

export type ContentIssue = 'NO_TITLE_UK' | 'NO_DESCRIPTION_UK' | 'TITLE_TOO_LONG' | 'NO_IMAGES' | 'TOO_MANY_IMAGES' | 'NO_KEYWORDS';

/** Texts and photos of one listing as they are on the marketplace. */
export interface Storefront {
  listingId: string;
  shop: ShopRef;
  title: string;
  url: string | null;
  canLoadAttributes: boolean;
  limits: { title: number | null; images: number | null; keywords: boolean };
  content: {
    titleUk: string | null;
    titleRu: string | null;
    descriptionUk: string | null;
    descriptionRu: string | null;
    keywords: string | null;
    category: string | null;
    categoryId: string | null;
    images: string[];
    lockedFields: string[];
    attributes: { id: string; title: string; value: string; unit: string | null }[] | null;
    attributesAt: string | null;
    issues: ContentIssue[];
  } | null;
}

export interface ProductDetail extends Omit<Product, 'group' | 'category'> {
  category: { id: string; name: string; rozetkaId: string | null; rozetkaName: string | null } | null;
  rozetkaCategoryId: string | null;
  rozetkaCategoryName: string | null;
  group: { id: string; name: string; axes: string[]; variants: { id: string; sku: string; name: string; price: number; options: Record<string, string>; available: number }[] } | null;
  groupSuggestion: { id: string; sku: string; name: string }[];
  storefronts: Storefront[];
  offers: Offer[];
  movements: { id: string; reason: string; deltaOnHand: number; deltaReserved: number; orderId: string | null; note: string | null; createdAt: string }[];
}

export type Doubt = 'SIZE' | 'COLOR' | 'MODEL' | 'MEASURE' | 'PACK' | 'PRICE' | 'SIZE_UNKNOWN' | 'TWINS' | 'VAGUE';

export interface Suggestions {
  items: {
    listing: Listing;
    candidates: { productId: string; score: number; strong: boolean; reason: 'SKU' | 'CODE' | 'SKU_PART' | 'TITLE' | 'MEMORY'; doubts: Doubt[]; packSize: number; product: { id: string; sku: string; name: string; price: number } }[];
  }[];
  matched: number;
  unmatched: number;
}

export interface Member {
  id: string;
  role: Role;
  createdAt: string;
  user: { id: string; email: string; name: string; isActive: boolean; lastLoginAt: string | null };
}
