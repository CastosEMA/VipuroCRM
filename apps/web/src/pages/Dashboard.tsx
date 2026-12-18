import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Banknote, PackageX, Store } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Losses, type LossesData } from '../components/Losses';
import { MonthPicker } from '../components/MonthPicker';
import { RevenueChart, type ChartDay } from '../components/RevenueChart';
import { Empty, Loading, MarketplaceBadge, PageHeader, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMoney, fmtMonth, shopLabel } from '../lib/format';
import type { Marketplace, OrderStatus } from '../lib/types';

interface Summary {
  from: string;
  to: string;
  firstMonth: string;
  /** Set when the period begins before the orders that were loaded. */
  completeFrom: string | null;
  orders: number;
  revenue: number;
  commission: number;
  losses: LossesData;
  averageOrderValue: number;
  openOrders: number;
  unreadConversations: number;
  lowStockProducts: number;
  byStatus: Partial<Record<OrderStatus, number>>;
  byShop: { shop: { id: string; name: string; marketplace: Marketplace } | null; orders: number; revenue: number }[];
  daily: ChartDay[];
  shopsWithErrors: { id: string; name: string; marketplace: Marketplace; status: string; lastError: string | null }[];
  /** Now, not for the period. */
  money: { count: number; sum: number; late: number; noTransfer: number };
  returns: { count: number; oldest: string | null };
}

const PERIODS = [7, 30, 90];

export function DashboardPage() {
  const { me } = useAuth();
  const [days, setDays] = useState(30);
  const [month, setMonth] = useState('');
  const { data, isPending, isPlaceholderData } = useQuery({
    queryKey: ['dashboard', month || days],
    queryFn: () => api<Summary>('/dashboard', { query: month ? { month } : { days } }),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const label = month ? `за ${fmtMonth(month)}` : `за ${days} днів`;

  return (
    <>
      <PageHeader
        title="Огляд"
        actions={
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5">
            {PERIODS.map((p) => (
              <button key={p} onClick={() => { setDays(p); setMonth(''); }} className={`rounded-md px-3 py-1 text-sm whitespace-nowrap max-md:py-2 ${!month && p === days ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
                {p} днів
              </button>
            ))}
            <MonthPicker value={month} first={data?.firstMonth ?? '9999'} onChange={setMonth} />
          </div>
        }
      />
      {isPending || !data ? (
        <Loading />
      ) : (
        <div className={`space-y-5 ${isPlaceholderData ? 'opacity-60' : ''}`}>
          {data.shopsWithErrors.length > 0 && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              <div>
                <b>Проблеми з синхронізацією:</b>{' '}
                {data.shopsWithErrors.map(shopLabel).join(', ')}.{' '}
                <Link to="/shops" className="font-medium underline">Перевірити магазини</Link>
              </div>
            </div>
          )}

          <div className="card p-4 sm:p-5">
            <div className="text-sm text-slate-500">Виручка {label} (без скасованих)</div>
            <div className="mt-1 text-4xl sm:text-5xl font-semibold tracking-tight tabular">{fmtMoney(data.revenue, true)}</div>
            {data.completeFrom && <div className="mt-1 text-xs text-slate-500">Старіші замовлення ще завантажуються. Поки є з {new Date(data.completeFrom).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })}</div>}
            <div className="mt-6">
              <RevenueChart data={data.daily} label={label} split={me?.splitChart ?? true} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
            <Kpi label="Замовлень" value={String(data.orders)} />
            <Kpi label="Середній чек" value={fmtMoney(data.averageOrderValue, true)} />
            <Kpi label="Комісія маркетплейсів" value={fmtMoney(data.commission, true)} />
            <Kpi label="В роботі зараз" value={String(data.openOrders)} to="/orders?status=NEW,CONFIRMED,PAID,SHIPPED" />
            <Kpi label="Непрочитані чати" value={String(data.unreadConversations)} to="/inbox" />
          </div>

          <Parcels money={data.money} returns={me?.showReturns ? data.returns : null} />

          <Losses data={data.losses} revenue={data.revenue} label={label} />

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="card">
              <div className="border-b border-slate-100 px-5 py-3 font-medium">Магазини</div>
              {data.byShop.length === 0 ? (
                <Empty icon={<Store className="size-8" />} title="Ще немає замовлень" hint="Підключіть магазин, і замовлення підтягнуться автоматично." action={<Link to="/shops" className="btn-primary">Підключити магазин</Link>} />
              ) : (
                <table className="rows w-full">
                  <thead><tr><th className="th">Магазин</th><th className="th text-right">Замовлень</th><th className="th text-right">Виручка</th></tr></thead>
                  <tbody>
                    {data.byShop.map((s, i) => (
                      <tr key={s.shop?.id ?? i} className="border-t border-slate-100">
                        <td className="td full">{s.shop && <MarketplaceBadge marketplace={s.shop.marketplace} name={s.shop.name} />}</td>
                        <td data-label="Замовлень" className="td text-right tabular">{s.orders}</td>
                        <td data-label="Виручка" className="td text-right font-medium tabular">{fmtMoney(s.revenue, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="card">
              <div className="border-b border-slate-100 px-5 py-3 font-medium">Статуси замовлень за період</div>
              <div className="divide-y divide-slate-100">
                {(Object.entries(data.byStatus) as [OrderStatus, number][])
                  .sort((a, b) => b[1] - a[1])
                  .map(([status, count]) => (
                    <Link key={status} to={`/orders?status=${status}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-slate-50">
                      <StatusBadge status={status} />
                      <span className="text-sm font-medium tabular">{count}</span>
                    </Link>
                  ))}
                {Object.keys(data.byStatus).length === 0 && <div className="px-5 py-6 text-sm text-slate-500">Немає даних</div>}
              </div>
              {data.lowStockProducts > 0 && (
                <Link to="/products?stock=low" className="flex items-center gap-2 border-t border-slate-100 px-5 py-3 text-sm text-amber-800 hover:bg-amber-50">
                  <AlertTriangle className="size-4" /> Закінчується товарів: <b>{data.lowStockProducts}</b>
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function Kpi({ label, value, to }: { label: string; value: string; to?: string }) {
  const body = (
    <>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight tabular">{value}</div>
    </>
  );
  return to ? (
    <Link to={to} className="card p-4 last:odd:max-lg:col-span-2 hover:border-slate-300">{body}</Link>
  ) : (
    <div className="card p-4">{body}</div>
  );
}

/** What waits after delivery: cash on delivery not in yet, refused parcels to collect. Nothing when all is fine. */
function Parcels({ money, returns }: { money: Summary['money']; returns: Summary['returns'] | null }) {
  if (!money.count && !returns?.count) return null;
  const days = returns?.oldest ? Math.floor((Date.now() - Date.parse(returns.oldest)) / 86_400_000) : 0;
  return (
    <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
      {money.count > 0 && (
        <Link to="/orders?parcel=money" className="card flex gap-3 p-4 hover:bg-slate-50 sm:p-5">
          <Banknote className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <div>
            <div className="text-sm text-slate-500">Гроші за післяплату ще не прийшли</div>
            <div className="mt-0.5 text-2xl font-semibold tabular">{fmtMoney(money.sum, true)}</div>
            <div className="mt-1 text-sm text-slate-600">
              Посилку забрали, а гроші не видано: {money.count}.
              {money.late > 0 && <> <b className="text-red-700">Чекають понад 3 дні: {money.late}.</b></>}
              {money.noTransfer > 0 && <> Без переказу від Нової Пошти: {money.noTransfer}, звірте з рахунком.</>}
            </div>
          </div>
        </Link>
      )}
      {returns && returns.count > 0 && (
        <Link to="/orders?parcel=returns" className="card flex gap-3 p-4 hover:bg-slate-50 sm:p-5">
          <PackageX className="mt-0.5 size-5 shrink-0 text-red-600" />
          <div>
            <div className="text-sm text-slate-500">Повернення чекають у відділенні</div>
            <div className="mt-0.5 text-2xl font-semibold tabular">{returns.count}</div>
            <div className="mt-1 text-sm text-slate-600">Покупці відмовились, посилки вже повернулись. {days > 0 ? `Найдовше лежить: ${days} дн. ` : ''}Заберіть їх, поки не почали брати гроші за зберігання.</div>
          </div>
        </Link>
      )}
    </div>
  );
}
