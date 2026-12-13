/** Raw Rozetka Seller API shapes (subset we use). Source: api-seller.rozetka.com.ua/apidoc */

export interface RozetkaCredentials {
  apiToken: string;
}

export interface RozetkaMeta {
  totalCount: number;
  pageCount: number;
  currentPage: number;
  perPage: number;
}

export interface RozetkaPerson {
  first_name?: string | null;
  last_name?: string | null;
  second_name?: string | null;
  full_name?: string | null;
}

export interface RozetkaPurchase {
  id: number;
  item_id: number | null;
  item_name: string;
  price: string | number;
  price_with_discount?: string | number | null;
  cost: string | number;
  cost_with_discount?: string | number | null;
  quantity: number;
  /** 1 current, 2 returned, 0 removed */
  status?: number | null;
  item?: { article?: string | null; price_offer_id?: string | null } | null;
}

export interface RozetkaOrder {
  id: number;
  created: string;
  changed?: string | null;
  amount: string;
  amount_with_discount?: string | null;
  cost: string;
  cost_with_discount?: string | null;
  status: number;
  /** 1 in progress, 2 success, 3 failed */
  status_group?: number | null;
  comment?: string | null;
  user_phone?: string | null;
  recipient_phone?: string | null;
  user_title?: RozetkaPerson | null;
  recipient_title?: RozetkaPerson | null;
  user?: { id: number; contact_fio?: string | null } | null;
  ttn?: string | null;
  /** Share of orders the buyer collects across Rozetka: 1 high, 2 medium, 3 low. Marked deprecated in their docs. */
  user_rating?: number | null;
  delivery?: {
    delivery_service_name?: string | null;
    recipient_title?: string | RozetkaPerson | null;
    recipient_phone?: string | null;
    city?: { name?: string | null; title?: string | null; name_ua?: string | null } | string | null;
    place_street?: string | null;
    place_number?: string | null;
    place_house?: string | null;
    place_flat?: string | null;
    cost?: string | number | null;
  } | null;
  purchases?: RozetkaPurchase[] | null;
  items_photos?: { id: number; url: string | null }[] | null;
  payment_type_name?: string | null;
  status_payment?: { name?: string | null; title?: string | null } | null;
  status_available?: { child_id: number }[] | null;
}

export interface RozetkaMessage {
  id?: number;
  chat_id: number;
  body: string | null;
  created: string;
  read?: string | null;
  /** 3 buyer, 2 seller, 0/1 automatic notices (derived from the documented examples). */
  sender: number;
  seller?: { fio?: string | null } | null;
  files?: { id: number; name: string; typeName?: string | null }[] | null;
}

export interface RozetkaChat {
  id: number;
  created: string;
  updated: string | null;
  subject: string | null;
  user_id: number | null;
  user?: { id: number; contact_fio?: string | null } | null;
  user_fio?: string | null;
  order_id: number | null;
  item_id: number | null;
  read_market?: string | null;
  trash_market?: number | null;
  messages?: RozetkaMessage[] | null;
}

export interface RozetkaGoods {
  rz_item_id: number | null;
  price_offer_id: string | null;
  item_id: number;
  name: string | null;
  name_ua?: string | null;
  url: string | null;
  article: string | null;
  /** Whole hryvnias. */
  price: number | null;
  commission_percent: number | string | null;
  photo_preview?: string[] | null;
  photo?: string[] | null;
  name_ru?: string | null;
  description?: string | null;
  description_ua?: string | null;
  rz_category?: { id?: number | null; title: string | null; title_ua: string | null } | null;
  price_category?: { title: string | null; title_ua: string | null } | null;
  rz_group_id?: number | null;
  non_editable_fields?: string[] | null;
  rz_sell_status: number | null;
  /** 0 out of stock, 1 in stock, 2 removed from the price list */
  available: number;
  upload_status_title?: string | null;
  stock_quantity: number | null;
}

export interface RozetkaCategory {
  id?: number;
  /** Some endpoints name the id this way. */
  category_id?: number;
  name: string;
  parent_id: number | null;
  parents?: RozetkaCategory[] | Record<string, RozetkaCategory> | null;
  children?: RozetkaCategory[] | Record<string, RozetkaCategory> | null;
}

export interface RozetkaParam {
  id: number;
  title: string | null;
  /** List types: [{ id, value }]; the rest: a plain value. */
  value?: { value: string | number | null }[] | string | number | boolean | null;
  value_ua?: string | null;
  unit?: string | null;
}
