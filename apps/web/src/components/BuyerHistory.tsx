import { ShieldAlert } from 'lucide-react';
import type { BuyerHistory as History, OrderRow } from '../lib/types';

/** The parcel has not left yet, so a warning still helps. */
export const canStillAct = (status: OrderRow['status']) => status === 'NEW' || status === 'CONFIRMED' || status === 'PAID';

function facts(b: History) {
  const shipped = b.received + b.notCollected;
  return [
    b.notCollected > 0 ? `Не забрав ${b.notCollected} з ${shipped} посилок` : b.received > 0 ? `Забрав усі посилки: ${b.received}` : null,
    b.canceled > 0 ? `Сам скасував замовлень: ${b.canceled}` : null,
    b.rating === 3 ? 'За даними Rozetka, рідко викуповує замовлення' : b.rating === 2 ? 'За даними Rozetka, викуповує не завжди' : b.rating === 1 ? 'За даними Rozetka, зазвичай викуповує' : null,
  ].filter((v): v is string => Boolean(v));
}

/** Plain facts about the buyer. `warn` is off once the parcel is on its way: there is nothing left to decide. */
export function BuyerHistory({ buyer, warn = true }: { buyer: History | null | undefined; warn?: boolean }) {
  if (!buyer) return null;
  const list = facts(buyer);
  if (!buyer.risky || !warn) return <div className="text-xs text-slate-500">{list.map((f) => <div key={f}>{f}</div>)}</div>;
  return (
    <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
      <div>
        <div className="font-medium">Може не забрати замовлення</div>
        {list.map((f) => <div key={f}>{f}</div>)}
        <div className="mt-1 text-xs text-amber-800">Зателефонуйте перед відправкою.</div>
      </div>
    </div>
  );
}

/** The same warning for a table row. */
export function BuyerTag({ order }: { order: Pick<OrderRow, 'status' | 'outcome' | 'buyer'> }) {
  if (order.outcome === 'NOT_COLLECTED') {
    // Prom keeps such an order open, so without this nobody notices the parcel is coming back.
    return order.status === 'RETURNED' || order.status === 'CANCELED' ? null : <Tag text="посилку не забрали" />;
  }
  return order.buyer?.risky && canStillAct(order.status) ? <Tag text="може не забрати" title={facts(order.buyer).join('. ')} /> : null;
}

const Tag = ({ text, title }: { text: string; title?: string }) => (
  <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-900" title={title}>
    <ShieldAlert className="size-3" /> {text}
  </span>
);
