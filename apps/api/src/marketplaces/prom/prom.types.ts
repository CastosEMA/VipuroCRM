/** Raw Prom.ua API v1 shapes (subset we use). Source: official OpenAPI spec. */

export interface PromOrderProduct {
  id: number;
  external_id: string | null;
  image: string | null;
  quantity: number;
  price: string;
  url: string | null;
  name: string;
  total_price: string;
  measure_unit: string | null;
  sku: string | null;
}

export interface PromOrder {
  id: number;
  date_created: string;
  date_modified?: string;
  client_first_name: string | null;
  client_second_name: string | null;
  client_last_name: string | null;
  client_id: number | null;
  client_notes: string | null;
  products: PromOrderProduct[];
  phone: string | null;
  email: string | null;
  price: string;
  full_price?: string | null;
  delivery_option: { id: number; name: string; shipping_service?: string | null } | null;
  delivery_provider_data: {
    provider: string | null;
    type: string | null;
    sender_warehouse_id: string | null;
    recipient_warehouse_id: string | null;
    declaration_number: string | null;
    unified_status?: string | null;
  } | null;
  delivery_address: string | null;
  delivery_cost?: number | null;
  payment_option: { id: number; name: string } | null;
  payment_data: { type: string; status: 'paid' | 'unpaid' | 'refunded' | 'paid_out'; status_modified: string } | null;
  status: string;
  status_name?: string | null;
  cancellation?: { title?: string | null; initiator?: string | null } | null;
  source?: string | null;
  cpa_commission?: { amount: string | null; is_refunded?: boolean } | null;
}

export interface PromChatRoom {
  id: number;
  ident: string;
  date_sent: string | null;
  status: 'active' | 'archived' | 'banned';
  last_message_id: number | null;
  buyer_client_id: number | null;
}

export interface PromChatMessage {
  id: number;
  room_id: string;
  room_ident: string;
  body: string | null;
  date_sent: string;
  type: 'message' | 'context' | 'notification' | 'system' | 'attachment';
  status: 'new' | 'read';
  context_item_id: number | null;
  context_item_image_url: string | null;
  context_item_type: 'product' | 'order' | 'file' | null;
  attachments: { attachment_name: string; attachment_type: string; attachment_mime_type: string; attachment_url: string | null }[] | null;
  user_name: string | null;
  user_ident: string | null;
  user_phone: string | null;
  buyer_client_id: number | null;
  is_sender: boolean;
}

export interface PromProduct {
  id: number;
  external_id: string | null;
  name: string;
  sku: string | null;
  presence: 'available' | 'not_available' | 'order' | 'service' | 'waiting';
  in_stock: boolean;
  price: number | null;
  currency: string | null;
  main_image: string | null;
  images?: { url: string }[] | null;
  name_multilang?: Record<string, string | null> | null;
  description?: string | null;
  description_multilang?: Record<string, string | null> | null;
  keywords?: string | null;
  category?: { id: number; caption: string } | null;
  group?: { id: number; name: string | null } | null;
  variation_group_id?: number | null;
  status: string;
  quantity_in_stock: number | null;
}

export interface PromCredentials {
  apiToken: string;
}
