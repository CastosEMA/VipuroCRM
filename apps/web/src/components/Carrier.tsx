import { Truck } from 'lucide-react';
import type { OrderRow } from '../lib/types';

/** Post services the marketplaces work with. Every picture is the same square, so the text beside it never shifts. */
const CARRIERS: { match: RegExp; name: string; src: string }[] = [
  { match: /nova_?posh?ta|нова пошта|новая почта/i, name: 'Нова пошта', src: '/carriers/nova-poshta.svg' },
  { match: /ukrposhta|укрпошта|укрпочта/i, name: 'Укрпошта', src: '/carriers/ukrposhta.svg' },
  { match: /meest|міст|мист/i, name: 'Meest Пошта', src: '/carriers/meest.png' },
  { match: /delivery_auto|делівері|деливери/i, name: 'Делівері', src: '/carriers/delivery.png' },
  { match: /rozetka|розетк/i, name: 'Rozetka', src: '/carriers/rozetka.png' },
];

type Delivery = Pick<OrderRow, 'deliveryProvider' | 'deliveryMethod'>;

const carrierOf = (o: Delivery) => {
  const find = (s: string | null) => (s ? CARRIERS.find((c) => c.match.test(s)) : undefined);
  return find(o.deliveryProvider) ?? find(o.deliveryMethod);
};

export function CarrierLogo({ order }: { order: Delivery }) {
  const c = carrierOf(order);
  const box = 'size-4.5 shrink-0 rounded-[4px]';
  if (c) return <img src={c.src} alt={c.name} title={c.name} className={`${box} outline-1 -outline-offset-1 outline-black/10`} />;
  return <span title={order.deliveryMethod ?? undefined} className={`${box} inline-flex items-center justify-center bg-slate-100 text-slate-500`}><Truck className="size-3" /></span>;
}

/** The parcel number with the logo of the post that carries it. */
export function Tracking({ order, className = '' }: { order: Delivery & Pick<OrderRow, 'trackingNumber'>; className?: string }) {
  if (!order.trackingNumber) return null;
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <CarrierLogo order={order} />
      <span className="tabular whitespace-nowrap">ТТН {order.trackingNumber}</span>
    </div>
  );
}
