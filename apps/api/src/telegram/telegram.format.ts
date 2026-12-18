import type { Marketplace } from '../generated/prisma/enums.js';

const MARKETPLACE: Record<Marketplace, string> = { PROM: 'Prom', ROZETKA: 'Rozetka', OLX: 'OLX' };
const MAX_LINES = 5;

/** Text goes out as HTML: names and messages come from strangers. */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const cut = (s: string, n: number) => {
  const chars = [...s.trim()];
  return chars.length > n ? `${chars.slice(0, n - 1).join('').trimEnd()}…` : chars.join('');
};
export const hryvnia = (minor: number) => `${(minor / 100).toLocaleString('uk-UA', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })} грн`;

export interface ShopRef {
  name: string;
  marketplace: Marketplace;
}
const shopLabel = (s: ShopRef) => (s.name.toLowerCase().includes(MARKETPLACE[s.marketplace].toLowerCase()) ? s.name : `${MARKETPLACE[s.marketplace]}: ${s.name}`);

export interface OrderNotice {
  number: string;
  total: number;
  customerName: string;
  customerNote: string | null;
  shop: ShopRef;
  items: { name: string; quantity: number }[];
}

function orderBody(o: OrderNotice) {
  const lines = o.items.slice(0, MAX_LINES).map((i) => `${esc(cut(i.name, 80))}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`);
  if (o.items.length > MAX_LINES) lines.push(`і ще ${o.items.length - MAX_LINES}`);
  return [`${esc(o.number)} · ${esc(cut(shopLabel(o.shop), 40))}`, '', ...lines, '', `<b>${hryvnia(o.total)}</b>`, esc(cut(o.customerName, 60))];
}

export const newOrderText = (o: OrderNotice, risky: boolean) =>
  [
    '🛒 <b>Нове замовлення</b>',
    ...orderBody(o),
    ...(o.customerNote ? [`Коментар: ${esc(cut(o.customerNote, 150))}`] : []),
    ...(risky ? ['', '⚠️ Може не забрати посилку. Краще подзвонити перед відправкою.'] : []),
  ].join('\n');

export const parcelText = (o: OrderNotice) => ['📦 <b>Посилку не забрали</b>', ...orderBody(o)].join('\n');

export const chatText = (c: { title: string; shop: ShopRef; body: string | null; waitingMinutes: number }) =>
  ['💬 <b>Покупець чекає на відповідь</b>', `${esc(cut(c.title, 60))} · ${esc(cut(shopLabel(c.shop), 40))} · чекає ${waiting(c.waitingMinutes)}`, '', c.body ? esc(cut(c.body, 300)) : 'Надіслано файл або картку товару'].join('\n');

const waiting = (min: number) => (min < 60 ? `${min} хв` : `${Math.floor(min / 60)} год`);

/** Prom stores a 100 px preview; the same address with another size gives a picture worth looking at. */
export const largerPhoto = (url: string) => (url.startsWith('https://images.prom.ua/') ? url.replace('_w100_h100', '_w640_h640') : url);

/** Nights in Kyiv: messages still arrive, without a sound. */
export function isQuiet(now: Date) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' }).format(now));
  return hour >= 22 || hour < 8;
}
