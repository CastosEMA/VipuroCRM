import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { FilePlus2, Printer, Search, ShoppingBag } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { BuyerTag } from '../components/BuyerHistory';
import { MoneyState, ParcelState, ReturnState, Tracking } from '../components/Carrier';
import { OrderCards } from '../components/OrderCards';
import { Empty, Loading, MarketplaceBadge, Modal, PageHeader, Pagination, StatusBadge, Thumb, useToast } from '../components/ui';
import { PrintPdf } from '../components/Waybill';
import { api, apiFile, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { PAYMENT_LABEL, STATUS_LABEL, fmtDate, fmtMoney, fmtPhone, shopLabel } from '../lib/format';
import type { OrderRow, OrderStatus, Page, Shop } from '../lib/types';

const STATUSES: OrderStatus[] = ['NEW', 'CONFIRMED', 'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELED', 'RETURNED'];

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const status = (params.get('status')?.split(',').filter(Boolean) ?? []) as OrderStatus[];
  const shopId = params.get('shopId') ?? '';
  const parcel = params.get('parcel') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [q, setQ] = useState(params.get('q') ?? '');
  const { me } = useAuth();
  /** Orders picked for one action on all of them; forgotten when the list changes. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => setSelected(new Set()), [params]);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    if (!('page' in patch)) next.delete('page');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const t = setTimeout(() => q !== (params.get('q') ?? '') && update({ q: q || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const shops = useQuery({ queryKey: ['shops'], queryFn: () => api<Shop[]>('/shops') });
  const orders = useQuery({
    queryKey: ['orders', status, shopId, params.get('q'), parcel, page],
    queryFn: () => api<Page<OrderRow>>('/orders', { query: { status, shopId: shopId || undefined, q: params.get('q'), parcel: parcel || undefined, page, pageSize: 50 } }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });

  const toggle = (s: OrderStatus) => update({ status: (status.includes(s) ? status.filter((x) => x !== s) : [...status, s]).join(',') || null });

  return (
    <>
      <PageHeader title="Замовлення" subtitle={orders.data ? `${orders.data.total} замовлень` : undefined} />
      <div className="card max-md:border-0 max-md:bg-transparent">
        <div className="flex flex-wrap items-center gap-2 border-slate-100 max-md:mb-4 md:border-b md:p-3">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-slate-400 max-md:top-3" />
            <input className="input pl-8" placeholder="Номер, ім'я, телефон, ТТН…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="input sm:w-52" value={shopId} onChange={(e) => update({ shopId: e.target.value || null })} aria-label="Магазин">
            <option value="">Усі магазини</option>
            {shops.data?.map((s) => <option key={s.id} value={s.id}>{shopLabel(s)}</option>)}
          </select>
          <div className="flex gap-1 max-md:-mx-4 max-md:w-[calc(100%+2rem)] max-md:gap-1.5 max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:px-4 md:flex-wrap">
            {STATUSES.map((s) => (
              <button
                key={s}
                onClick={() => toggle(s)}
                className={clsx('shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium max-md:py-2', status.includes(s) ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}
              >
                {STATUS_LABEL[s]}
              </button>
            ))}
            {status.length > 0 && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => update({ status: null })}>Скинути</button>}
            <span className="mx-1 w-px shrink-0 self-stretch bg-slate-200" />
            {PARCEL_FILTERS.filter((p) => p.id !== 'returns' || me?.showReturns).map((p) => (
              <button
                key={p.id}
                onClick={() => update({ parcel: parcel === p.id ? null : p.id })}
                className={clsx('shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium max-md:py-2', parcel === p.id ? 'border-amber-700 bg-amber-700 text-white' : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100')}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        {selected.size > 0 && orders.data && <BulkBar ids={[...selected]} orders={orders.data.items} onDone={() => setSelected(new Set())} />}
        {orders.isPending ? (
          <Loading />
        ) : !orders.data?.items.length ? (
          <Empty icon={<ShoppingBag className="size-8" />} title="Замовлень не знайдено" hint="Змініть фільтри або підключіть магазин у розділі «Магазини»." />
        ) : (
          <>
          <div className={clsx('md:hidden', orders.isFetching && 'opacity-70')}><OrderCards orders={orders.data.items} /></div>
          <div className="overflow-x-auto max-md:hidden">
            <table className="w-full">
              <thead className="bg-slate-50/60">
                <tr>
                  <th className="th w-8">
                    <input
                      type="checkbox"
                      aria-label="Обрати всі на сторінці"
                      checked={orders.data.items.every((o) => selected.has(o.id))}
                      onChange={(e) => setSelected(new Set(e.target.checked ? orders.data!.items.map((o) => o.id) : []))}
                    />
                  </th>
                  <th className="th">Замовлення</th>
                  <th className="th">Товари</th>
                  <th className="th">Покупець</th>
                  <th className="th">Статус</th>
                  <th className="th text-right">Сума</th>
                </tr>
              </thead>
              <tbody className={clsx(orders.isFetching && 'opacity-70')}>
                {orders.data.items.map((o) => (
                  <tr key={o.id} className={clsx('cursor-pointer border-t border-slate-100 hover:bg-slate-50', selected.has(o.id) && 'bg-brand-50/50')} onClick={() => navigate(`/orders/${o.id}`)}>
                    <td className="td" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Обрати ${o.number}`}
                        checked={selected.has(o.id)}
                        onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(o.id); else n.delete(o.id); return n; })}
                      />
                    </td>
                    <td className="td">
                      <div className="font-medium">{o.number}</div>
                      <div className="text-xs text-slate-500">{fmtDate(o.placedAt)}</div>
                      <div className="mt-1"><MarketplaceBadge marketplace={o.shop.marketplace} name={o.shop.name} /></div>
                    </td>
                    <td className="td min-w-64">
                      <div className="space-y-1.5">
                        {o.items.map((i) => (
                          <div key={i.id} className="flex items-center gap-2.5">
                            <Thumb src={i.imageUrl} className="size-16" />
                            <div className="min-w-0">
                              <div className="line-clamp-2 text-sm leading-snug">{i.name}</div>
                              {i.quantity > 1 && <div className="text-xs font-semibold">{i.quantity} шт</div>}
                            </div>
                          </div>
                        ))}
                        {o._count.items > o.items.length && <div className="text-xs text-slate-500">і ще {o._count.items - o.items.length}</div>}
                      </div>
                    </td>
                    <td className="td">
                      <div>{o.customerName}</div>
                      <div className="text-xs text-slate-500">{fmtPhone(o.customerPhone)}</div>
                      <BuyerTag order={o} />
                    </td>
                    <td className="td">
                      <StatusBadge status={o.status} />
                      <div className="mt-0.5 text-xs text-slate-600">{PAYMENT_LABEL[o.paymentStatus]}</div>
                      <Tracking order={o} className="mt-1 text-xs text-slate-600" />
                      <ParcelState order={o} className="mt-0.5 text-xs" />
                      <MoneyState order={o} className="mt-0.5 text-xs" />
                      <ReturnState order={o} className="mt-0.5 text-xs" />
                    </td>
                    <td className="td text-right">
                      <div className="font-medium tabular">{fmtMoney(o.total)}</div>
                      <div className="text-xs text-slate-500">{o._count.items} поз.</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
        {orders.data && <Pagination page={page} pageSize={orders.data.pageSize} total={orders.data.total} onPage={(p) => update({ page: String(p) })} />}
      </div>
    </>
  );
}

const PARCEL_FILTERS = [
  { id: 'money', label: 'Гроші не прийшли' },
  { id: 'returns', label: 'Повернення чекають' },
] as const;

interface ManyResult {
  orderId: string;
  number?: string;
  error?: string;
}

/** One action for every picked order: waybills made the way the form would make them, and all stickers in one file. */
function BulkBar({ ids, orders, onDone }: { ids: string[]; orders: OrderRow[]; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [results, setResults] = useState<{ results: ManyResult[]; warnings: string[] } | null>(null);
  const [printing, setPrinting] = useState<string[] | null>(null);
  const [skipped, setSkipped] = useState<string | undefined>();
  const byId = new Map(orders.map((o) => [o.id, o]));
  const withNumber = ids.filter((id) => byId.get(id)?.trackingNumber);
  const without = ids.length - withNumber.length;
  const create = useMutation({
    mutationFn: () => api<{ results: ManyResult[]; warnings: string[] }>('/waybills', { method: 'POST', body: { orderIds: ids.filter((id) => !byId.get(id)?.trackingNumber) } }),
    onSuccess: (r) => {
      setResults(r);
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const print = (orderIds: string[]) => {
    setSkipped(undefined);
    setPrinting(orderIds);
  };
  const made = results?.results.filter((r) => r.number) ?? [];

  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-slate-100 bg-brand-50 px-3 py-2 text-sm">
      <span>Обрано: {ids.length}</span>
      <button className="btn-primary py-1.5" disabled={!without || create.isPending} onClick={() => create.mutate()} title={without ? undefined : 'В усіх обраних уже є ТТН'}>
        <FilePlus2 className="size-4" /> {create.isPending ? 'Створюємо…' : `Створити ТТН${without ? ` (${without})` : ''}`}
      </button>
      <button className="btn-secondary py-1.5" disabled={!withNumber.length} onClick={() => print(withNumber)} title={withNumber.length ? undefined : 'В обраних ще немає ТТН'}>
        <Printer className="size-4" /> Друкувати наклейки{withNumber.length ? ` (${withNumber.length})` : ''}
      </button>
      <button className="btn-ghost py-1.5" onClick={onDone}>Зняти вибір</button>
      {results && (
        <Modal
          open
          wide
          title="Створення ТТН"
          onClose={() => setResults(null)}
          footer={<>
            <button className="btn-secondary" onClick={() => setResults(null)}>Закрити</button>
            {made.length > 0 && <button className="btn-primary" onClick={() => { const n = made.map((r) => r.orderId); setResults(null); print(n); }}><Printer className="size-4" /> Друкувати нові ({made.length})</button>}
          </>}
        >
          <p className="mb-3 text-sm">Створено {made.length} з {results.results.length}.{made.length < results.results.length && ' Решту відкрийте й зробіть по одній: причина поруч.'}</p>
          <ul className="divide-y divide-slate-100 text-sm">
            {results.results.map((r) => (
              <li key={r.orderId} className="flex flex-wrap justify-between gap-x-3 py-1.5">
                <span className="font-medium">{byId.get(r.orderId)?.number ?? r.orderId}</span>
                {r.number ? <span className="tabular text-emerald-700">ТТН {r.number}</span> : <span className="text-red-700">{r.error}</span>}
              </li>
            ))}
          </ul>
          {results.warnings.map((w) => <p key={w} className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{w}</p>)}
        </Modal>
      )}
      {printing && (
        <PrintPdf
          queryKey={['np', 'labels', printing]}
          load={async () => {
            const { blob, headers } = await apiFile('/waybills/labels', { method: 'POST', body: { orderIds: printing } });
            const missed = headers.get('X-Skipped');
            setSkipped(missed ? `Не вдалося взяти наклейки замовлень ${missed.split(',').map(decodeURIComponent).join(', ')}. Відкрийте їх, щоб побачити причину.` : undefined);
            return blob;
          }}
          size100
          note={skipped}
          onClose={() => setPrinting(null)}
        />
      )}
    </div>
  );
}
