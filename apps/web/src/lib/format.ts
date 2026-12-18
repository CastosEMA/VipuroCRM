import type { Marketplace, OfferWarning, OrderStatus, PaymentStatus, Role } from './types';

const money = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: 2 });
const moneyShort = new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH', maximumFractionDigits: 0 });

export const fmtMoney = (minor: number, short = false) => (short ? moneyShort : money).format(minor / 100);

/** "1 299,50" -> kopiyky */
export const parseMoney = (v: string) => Math.round(Number(v.replace(/\s/g, '').replace(',', '.') || 0) * 100);

/** Basis points: 1250 -> "12,5%" */
export const fmtPercent = (bp: number) => `${(bp / 100).toLocaleString('uk-UA', { maximumFractionDigits: 1 })}%`;

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });

export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' });

/** "Сьогодні", "Вчора", "11 грудня", with the year once it is not this one. */
export function fmtDayTitle(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return 'Сьогодні';
  if (d.toDateString() === yesterday.toDateString()) return 'Вчора';
  return d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
}

/** "2026-11" -> "листопад", with the year once it is not this one. */
export function fmtMonth(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const name = new Date(y, m - 1, 1).toLocaleDateString('uk-UA', { month: 'long' });
  return y === new Date().getFullYear() ? name : `${name} ${y}`;
}

export function fmtRelative(iso: string | null | undefined) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return 'щойно';
  if (min < 60) return `${min} хв`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} год`;
  const d = new Date(iso);
  return d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });
}

export function fmtPhone(digits: string | null | undefined) {
  if (!digits) return '—';
  let d = digits.replace(/\D/g, '');
  if (d.length === 10 && d.startsWith('0')) d = `38${d}`;
  if (d.length === 12 && d.startsWith('380')) return `+38 (${d.slice(2, 5)}) ${d.slice(5, 8)}-${d.slice(8, 10)}-${d.slice(10)}`;
  return digits;
}

export const STATUS_LABEL: Record<OrderStatus, string> = {
  NEW: 'Нове',
  CONFIRMED: 'Підтверджене',
  PAID: 'Оплачене',
  SHIPPED: 'Відправлене',
  DELIVERED: 'Доставлене',
  COMPLETED: 'Виконане',
  CANCELED: 'Скасоване',
  RETURNED: 'Повернення',
};

export const STATUS_ACTION: Record<OrderStatus, string> = {
  NEW: 'Нове',
  CONFIRMED: 'Підтвердити',
  PAID: 'Оплачено',
  SHIPPED: 'Відправити',
  DELIVERED: 'Доставлено',
  COMPLETED: 'Виконано',
  CANCELED: 'Скасувати',
  RETURNED: 'Повернення',
};

export const STATUS_DOT: Record<OrderStatus, string> = {
  NEW: 'bg-blue-600',
  CONFIRMED: 'bg-violet-500',
  PAID: 'bg-emerald-500',
  SHIPPED: 'bg-amber-500',
  DELIVERED: 'bg-teal-500',
  COMPLETED: 'bg-green-600',
  CANCELED: 'bg-slate-400',
  RETURNED: 'bg-rose-500',
};

export const PAYMENT_LABEL: Record<PaymentStatus, string> = { UNPAID: 'Не оплачено', PAID: 'Оплачено', REFUNDED: 'Повернено', PAID_OUT: 'Виплачено' };

/** Fixed per marketplace, whatever else is on the chart. Checked to be told apart by colour-blind people. */
export const MARKETPLACE_COLOR: Partial<Record<Marketplace, string>> = { PROM: '#7b2fd0', ROZETKA: '#00a046' };

export const MARKETPLACE_LABEL: Record<Marketplace, string> = { PROM: 'Prom.ua', ROZETKA: 'Rozetka', OLX: 'OLX' };

/** A shop's name for plain text, where no logo tells the marketplace. */
export function shopLabel(s: { name: string; marketplace: Marketplace }) {
  const mp = MARKETPLACE_LABEL[s.marketplace].replace('.ua', '');
  return s.name.toLowerCase().includes(mp.toLowerCase()) ? s.name : `${mp}: ${s.name}`;
}

export const ROLE_LABEL: Record<Role, string> = { OWNER: 'Власник', ADMIN: 'Адміністратор', MANAGER: 'Менеджер', OPERATOR: 'Оператор' };
const RANK: Record<Role, number> = { OWNER: 4, ADMIN: 3, MANAGER: 2, OPERATOR: 1 };
export const hasRole = (actual: Role | null | undefined, required: Role) => Boolean(actual) && RANK[actual!] >= RANK[required];

const NOTE = 'bg-slate-100 text-slate-600';
const WARN = 'bg-amber-50 text-amber-800';
export const OFFER_WARNING: Record<OfferWarning, { text: string; tone: string }> = {
  NO_COST: { text: 'немає собівартості', tone: NOTE },
  NO_COMMISSION: { text: 'комісія невідома', tone: NOTE },
  NO_PRICE: { text: 'пресет не може порахувати ціну', tone: WARN },
  CURRENCY: { text: 'ціна не в гривні, пропускаємо', tone: WARN },
  LOSS: { text: 'продаж у збиток', tone: 'bg-red-50 text-red-700' },
  BIG_CHANGE: { text: 'різка зміна ціни', tone: WARN },
  ZERO_STOCK: { text: 'зникне з продажу', tone: WARN },
};
