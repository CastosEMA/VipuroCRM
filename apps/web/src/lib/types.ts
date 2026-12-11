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
  organizations: { id: string; name: string; slug: string; plan: string; role: Role }[];
}

export interface ShopRef {
  id: string;
  name: string;
  marketplace: Marketplace;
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
  createdAt: string;
  _count?: { orders: number; conversations: number; listings: number };
  lastRuns?: SyncRun[];
}

export interface MarketplaceInfo {
  marketplace: Marketplace;
  available: boolean;
  pushableStatuses: OrderStatus[];
  cancelReasons: { value: string; label: string }[];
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
  placedAt: string;
  shop: ShopRef;
  _count: { items: number };
}

export interface OrderEvent {
  id: string;
  type: 'CREATED' | 'STATUS_CHANGED' | 'PAYMENT_CHANGED' | 'TRACKING_SET' | 'NOTE' | 'ASSIGNED' | 'SYNC_UPDATED';
  userId: string | null;
  data: Record<string, unknown>;
  createdAt: string;
}

export interface OrderDetail extends Omit<OrderRow, '_count'> {
  subtotal: number;
  deliveryCost: number;
  commission: number;
  paymentMethod: string | null;
  customerEmail: string | null;
  customerNote: string | null;
  deliveryMethod: string | null;
  deliveryProvider: string | null;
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
    unitPrice: number;
    total: number;
    product: { id: string; sku: string; name: string; stockOnHand: number; stockReserved: number } | null;
  }[];
  events: OrderEvent[];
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
  _count?: { listings: number };
}

export interface Listing {
  id: string;
  externalId: string;
  externalSku: string | null;
  title: string;
  price: number;
  status: string;
  imageUrl: string | null;
  shop: ShopRef;
  product: { id: string; sku: string; name: string } | null;
}

export interface Member {
  id: string;
  role: Role;
  createdAt: string;
  user: { id: string; email: string; name: string; isActive: boolean; lastLoginAt: string | null };
}
