import { toMinor } from '../../common/money.js';
import type { HttpRequest } from '../http.js';
import { MarketplaceError, type MarketplacePost, type MarketplaceWaybillInput, type PostCarrier } from '../marketplace.types.js';
import type { RozetkaCredentials } from './rozetka.types.js';

export interface RozetkaTransport {
  call<T>(creds: RozetkaCredentials, method: HttpRequest['method'], path: string, query?: HttpRequest['query'], body?: unknown): Promise<T>;
  pdf(creds: RozetkaCredentials, method: 'GET' | 'POST', path: string, body?: unknown): Promise<Buffer>;
}

type Dict = Record<string, unknown>;

const NP_KEY = /^[0-9a-f]{32}$/i;
/** Cubic centimetres in a kilogram of volume weight: 15 × 25.5 × 30 is 2.869 in their example. */
const VOLUME_DIVISOR = 4000;

/** Stored settings come as objects or as JSON text, depending on the field. */
function dict(v: unknown): Dict | null {
  if (typeof v === 'string') {
    try {
      return dict(JSON.parse(v));
    } catch {
      return null;
    }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Dict) : null;
}
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const int = (v: unknown) => (Number(v) > 0 ? Math.round(Number(v)) : null);
const joined = (...parts: unknown[]) => parts.map(text).filter(Boolean).join(', ');
/** Without the empty fields: the post services refuse them. */
const filled = (o: Dict) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== ''));
const uah = (minor: number) => minor / 100;

interface OrderInfo {
  deliveryType?: string | null;
  postcode?: string | null;
  country?: string | null;
  region?: string | null;
  district?: string | null;
  city?: string | null;
  street?: string | null;
  houseNumber?: string | null;
  apartmentNumber?: string | null;
  placeNumber?: string | null;
  itemDimensions?: { width?: number; height?: number; length?: number; weight?: number } | null;
}
interface DeliverySettings {
  is_active_insurance?: boolean;
  sender?: Dict | null;
  parcels?: Dict[] | null;
}
interface MadeWaybill {
  ttn?: string | null;
  delivery_price?: string | number | null;
  oriented_delivery_date?: string | null;
}

/**
 * Waybills made by Rozetka itself, with the senders the seller keeps in the Rozetka cabinet.
 * Their API can make and print a waybill, but not change or delete it.
 */
export function rozetkaPost(http: RozetkaTransport): MarketplacePost<RozetkaCredentials> {
  const info = (creds: RozetkaCredentials, carrier: PostCarrier, orderId: string) =>
    http.call<OrderInfo>(creds, 'GET', `/${carrier === 'ukrposhta' ? 'ukrposhta' : 'delivery-rozetka'}/get-user-info/${encodeURIComponent(orderId)}`);
  const ukrSettings = async (creds: RozetkaCredentials) => {
    const s = await http.call<Dict>(creds, 'GET', '/ukrposhta/ttn-settings');
    return { sender: dict(s?.selected_sender), cargo: dict(s?.selected_cargo) };
  };
  const rzSettings = (creds: RozetkaCredentials) => http.call<DeliverySettings>(creds, 'GET', '/delivery-rozetka/settings');

  async function ukrposhta(creds: RozetkaCredentials, orderId: string, p: MarketplaceWaybillInput) {
    if (p.cod % 100) throw new MarketplaceError('Укрпошта приймає післяплату лише в цілих гривнях.', 400);
    if (p.cod > p.declared) throw new MarketplaceError('Оціночна вартість не може бути меншою за післяплату.', 400);
    const [o, { sender }] = await Promise.all([info(creds, 'ukrposhta', orderId), ukrSettings(creds)]);
    if (!sender) throw new MarketplaceError('У кабінеті Rozetka не заповнено відправника Укрпошти.', 400);
    if (!text(o.postcode)) throw new MarketplaceError('Rozetka не знає індексу отримувача. Створіть цю ТТН у її кабінеті.', 400);
    const { default_type: _, ...from } = sender;
    const address = { postcode: o.postcode, country: o.country || 'UA', region: o.region, district: o.district, city: o.city, street: o.street, houseNumber: o.houseNumber, apartmentNumber: o.apartmentNumber };
    return () =>
      http.call<MadeWaybill>(creds, 'POST', '/ukrposhta/create-ttn', undefined, {
        order_id: Number(orderId),
        senderData: filled(from),
        recipientData: filled({ type: 'INDIVIDUAL', firstName: p.firstName, lastName: p.lastName, middleName: p.middleName, phoneNumber: p.phone, address: filled(address) }),
        deliveryType: ['W2W', 'W2D', 'D2W', 'D2D'].includes(o.deliveryType ?? '') ? o.deliveryType : 'W2W',
        parcels: [{ weight: String(p.weightGrams), length: String(p.lengthCm), width: String(p.widthCm), height: String(p.heightCm), declaredPrice: String(uah(p.declared)) }],
        paidByRecipient: !p.senderPays,
        ...(p.cod ? { postPay: String(uah(p.cod)) } : {}),
        description: p.description,
        checkOnDelivery: false,
        onFailReceiveType: 'RETURN',
        sms: true,
      });
  }

  async function rozetkaDelivery(creds: RozetkaCredentials, orderId: string, p: MarketplaceWaybillInput) {
    const s = await rzSettings(creds);
    if (!s?.sender?.department) throw new MarketplaceError('У кабінеті Rozetka не заповнено відправника Rozetka Delivery.', 400);
    const { carrier, ...sender } = s.sender;
    return () =>
      http.call<MadeWaybill>(creds, 'POST', '/delivery-rozetka/create-order-ttn', undefined, {
        order_id: Number(orderId),
        // The only payer it takes.
        payer: 'sender',
        places: 1,
        params: {
          weight: p.weightGrams / 1000,
          length: p.lengthCm,
          width: p.widthCm,
          height: p.heightCm,
          volume: Math.round((p.lengthCm * p.widthCm * p.heightCm * 1000) / VOLUME_DIVISOR) / 1000,
        },
        sender: filled(sender),
        description: p.description,
        has_paid: p.cod === 0,
        cost: uah(p.cod),
        carrier: Number(carrier) === 4 ? 4 : 1,
        ...(s.is_active_insurance ? { is_insurance_enabled: true } : {}),
      });
  }

  return {
    labels: ['nova_poshta', 'ukrposhta', 'rozetka_delivery'],
    creates: ['ukrposhta', 'rozetka_delivery'],

    async novaPoshta(creds) {
      const s = await http.call<Dict>(creds, 'GET', '/ttn-settings/setting', { expand: 'conterparty,sender,address,cargo' });
      const apiKey = text(s?.ttn_key);
      if (!NP_KEY.test(apiKey)) return null;
      const cargo = dict(s.cargo) ?? dict(s.selected_cargo);
      const contents = text(cargo?.Description);
      return {
        apiKey,
        senderRef: text(dict(s.conterparty)?.Ref) || null,
        contactRef: text((dict(s.sender) ?? dict(s.selected_sender))?.Ref) || null,
        warehouseRef: s.is_warehouse === false ? null : text((dict(s.address) ?? dict(s.selected_address))?.Ref) || null,
        weightGrams: int(Number(text(cargo?.Weight).replace(',', '.')) * 1000),
        contents: contents.length >= 3 && contents !== 'none' ? contents.slice(0, 100) : null,
        paymentControl: s.is_add_payment_control === true,
      };
    },

    label(creds, carrier, number) {
      const n = encodeURIComponent(number);
      if (carrier === 'ukrposhta') return http.pdf(creds, 'GET', `/ukrposhta/ttn-print/sticker/${n}`);
      if (carrier === 'rozetka_delivery') return http.pdf(creds, 'POST', '/delivery-rozetka/ttn-print-batch', { track_numbers: [number] });
      return http.pdf(creds, 'GET', `/ttns/ttn-print/zebra?ttnNumbers[]=${n}`);
    },

    async draft(creds, carrier, orderId) {
      if (carrier === 'ukrposhta') {
        const [o, { sender, cargo }] = await Promise.all([info(creds, carrier, orderId), ukrSettings(creds)]);
        return {
          sender: sender && ([sender.lastName, sender.firstName].map(text).filter(Boolean).join(' ') || text(sender.name) || 'Відправник із кабінету Rozetka'),
          address: joined(o.postcode, o.city, o.street, o.houseNumber),
          weightGrams: int(cargo?.weight),
          lengthCm: int(cargo?.length),
          widthCm: int(cargo?.width),
          heightCm: int(cargo?.height),
          contents: text(cargo?.description) || null,
          buyerMayPay: true,
        };
      }
      const [o, s] = await Promise.all([info(creds, carrier, orderId), rzSettings(creds)]);
      const p = s?.parcels?.[0];
      const d = o.itemDimensions;
      return {
        sender: s?.sender?.department ? text(s.sender.name) || 'Відправник із кабінету Rozetka' : null,
        address: joined(o.city, o.placeNumber, o.street, o.houseNumber),
        weightGrams: int(Number(p?.weight || d?.weight) * 1000),
        lengthCm: int(p?.length) ?? int(d?.length),
        widthCm: int(p?.width) ?? int(d?.width),
        heightCm: int(p?.height) ?? int(d?.height),
        contents: text(p?.description) || null,
        buyerMayPay: false,
      };
    },

    async prepare(creds, carrier, orderId, input) {
      const send = carrier === 'ukrposhta' ? await ukrposhta(creds, orderId, input) : await rozetkaDelivery(creds, orderId, input);
      return async () => {
        const made = await send();
        const number = text(made?.ttn);
        // It said yes, so the waybill is most likely there: not a refusal.
        if (!number) throw new MarketplaceError('Rozetka не повернула номер ТТН', undefined, true);
        const date = text(made.oriented_delivery_date).slice(0, 10);
        return { number, deliveryCost: made.delivery_price == null ? null : toMinor(made.delivery_price) || null, estimatedDate: date ? date.split('-').reverse().join('.') : null };
      };
    },
  };
}
