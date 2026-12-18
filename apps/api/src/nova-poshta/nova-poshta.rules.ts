import { parseKyivDateTime } from '../common/kyiv-time.js';
import { normalizePhone } from '../common/phone.js';
import type { PaymentStatus } from '../generated/prisma/enums.js';

/** 9 collected, 10 and 11 the same with the money transfer on its way or paid out. */
const COLLECTED = new Set([9, 10, 11]);
export const isCollected = (code: number) => COLLECTED.has(code);
/** The buyer refused it, and it goes back. */
export const REFUSED = [102, 103, 108];
/** 7 waits in a branch, 8 in a parcel locker. */
export const isWaiting = (code: number) => code === 7 || code === 8;
/** 11: the cash on delivery was paid out to the seller. */
export const COD_PAID = 11;

export const isNpNumber = (v: string | null | undefined): v is string => /^\d{14}$/.test(v ?? '');

/** Nova Poshta writes dates in several ways: "2026-12-14 10:24:31", "14.12.2026 10:24:31", "10:24 14.12.2026". */
export function parseNpDate(value: string | null | undefined): Date | null {
  const time = value?.match(/(\d{2}):(\d{2})(?::(\d{2}))?/);
  const iso = value?.match(/(\d{4})-(\d{2})-(\d{2})/);
  const local = value?.match(/(\d{2})[.-](\d{2})[.-](\d{4})/);
  const day = iso ? iso.slice(1) : local ? [local[3], local[2], local[1]] : null;
  if (!day || !time || day[0] === '0001') return null;
  return parseKyivDateTime(`${day.join('-')} ${time[1]}:${time[2]}:${time[3] ?? '00'}`);
}

/** Both marketplaces give "Прізвище Ім'я По батькові". */
export function splitName(full: string) {
  const [lastName = '', firstName = '', ...rest] = full.trim().split(/\s+/);
  return { lastName, firstName, middleName: rest.join(' ') };
}

/** Pays at the post office, so the parcel must carry that sum. */
export function paysOnDelivery(o: { paymentMethod: string | null; paymentStatus: PaymentStatus }) {
  if (o.paymentStatus !== 'UNPAID') return false;
  return /післяплат|накладен|наложен|під час отримання|при отриманні|при получении/i.test(o.paymentMethod ?? '');
}

interface RawDelivery {
  delivery_provider_data?: { recipient_warehouse_id?: string | null } | null;
  delivery?: {
    ref_id?: string | null;
    recipient_title?: string | { full_name?: string | null; last_name?: string | null; first_name?: string | null; second_name?: string | null } | null;
    recipient_phone?: string | null;
  } | null;
}
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Who collects the parcel and where. The marketplaces know the exact branch; the person may differ from the buyer. */
export function recipientOf(o: { customerName: string; customerPhone: string | null; raw: unknown }) {
  const raw = (o.raw ?? {}) as RawDelivery;
  const ref = raw.delivery_provider_data?.recipient_warehouse_id ?? raw.delivery?.ref_id ?? null;
  const t = raw.delivery?.recipient_title;
  const name = typeof t === 'string' ? t.trim() : t?.full_name?.trim() || [t?.last_name, t?.first_name, t?.second_name].filter(Boolean).join(' ');
  return {
    ...splitName(name || o.customerName),
    phone: normalizePhone(raw.delivery?.recipient_phone) ?? normalizePhone(o.customerPhone) ?? '',
    warehouseRef: ref && UUID.test(ref) ? ref : null,
  };
}

/** "14.12.2026" */
export const kyivDate = (d: Date) => new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
