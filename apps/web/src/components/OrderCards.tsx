import clsx from 'clsx';
import { Link } from 'react-router';
import { PAYMENT_LABEL, fmtDayTitle, fmtMoney, fmtPhone, fmtTime } from '../lib/format';
import type { OrderRow } from '../lib/types';
import { BuyerTag } from './BuyerHistory';
import { MoneyState, ParcelState, ReturnState, Tracking } from './Carrier';
import { MarketplaceLogo, StatusBadge, Thumb } from './ui';

/** Orders on a phone: separate cards under the day they came in. */
export function OrderCards({ orders }: { orders: OrderRow[] }) {
  const days: { title: string; orders: OrderRow[] }[] = [];
  for (const o of orders) {
    const title = fmtDayTitle(o.placedAt);
    if (days.at(-1)?.title === title) days.at(-1)!.orders.push(o);
    else days.push({ title, orders: [o] });
  }
  return days.map((d, i) => (
    <section key={`${d.title}-${i}`} className="mb-5">
      <h2 className="mb-2 px-1 text-sm font-semibold text-slate-500">{d.title}</h2>
      <div className="space-y-3">{d.orders.map((o) => <OrderCard key={o.id} order={o} />)}</div>
    </section>
  ));
}

function OrderCard({ order: o }: { order: OrderRow }) {
  const more = o._count.items - o.items.length;
  const closed = o.status === 'CANCELED' || o.status === 'RETURNED';
  return (
    <Link to={`/orders/${o.id}`} className="card block p-3.5 shadow-xs active:bg-slate-50">
      <div className="flex items-center gap-2.5">
        <MarketplaceLogo marketplace={o.shop.marketplace} className="size-8" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm leading-tight font-semibold">{o.shop.name}</div>
          <div className="mt-0.5 truncate text-xs text-slate-500">{fmtTime(o.placedAt)} · {o.number}</div>
        </div>
        <StatusBadge status={o.status} />
      </div>

      <div className="mt-3 space-y-2">
        {o.items.map((i) => (
          <div key={i.id} className="flex items-center gap-3">
            <Thumb src={i.imageUrl} className={o.items.length > 1 ? 'size-16' : 'size-20'} />
            <div className="line-clamp-2 min-w-0 flex-1 text-sm leading-snug break-words">{i.name}</div>
            {i.quantity > 1 && <div className="shrink-0 rounded-md bg-slate-900 px-1.5 py-0.5 text-xs font-semibold text-white">{i.quantity} шт</div>}
          </div>
        ))}
        {more > 0 && <div className="text-xs text-slate-500">і ще {more}</div>}
      </div>

      <div className="mt-3 flex items-end justify-between gap-3 border-t border-slate-100 pt-3">
        <div className="min-w-0">
          <div className="truncate text-sm">{o.customerName}</div>
          <div className="text-xs text-slate-500">{fmtPhone(o.customerPhone)}</div>
        </div>
        <div className="shrink-0 text-right">
          <div className={clsx('text-base leading-tight font-semibold tabular', closed && 'text-slate-400')}>{fmtMoney(o.total).replace(',00', '')}</div>
          <div className={clsx('mt-0.5 text-xs', o.paymentStatus === 'PAID' || o.paymentStatus === 'PAID_OUT' ? 'text-emerald-700' : 'text-slate-500')}>{PAYMENT_LABEL[o.paymentStatus]}</div>
        </div>
      </div>
      <BuyerTag order={o} />
      <Tracking order={o} className="mt-2 text-xs text-slate-600" />
      <ParcelState order={o} className="mt-0.5 text-xs" />
      <MoneyState order={o} className="mt-0.5 text-xs" />
      <ReturnState order={o} className="mt-0.5 text-xs" />
    </Link>
  );
}
