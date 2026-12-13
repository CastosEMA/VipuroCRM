import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { BuyerHistory } from '../components/BuyerHistory';
import { Messengers } from '../components/Messengers';
import { Empty, ErrorNote, Loading, MarketplaceBadge, PageHeader, Pagination, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate, fmtMoney, fmtPhone, fmtRelative } from '../lib/format';
import type { BuyerHistory as History, Customer, Marketplace, OrderStatus, Page } from '../lib/types';

export function CustomersPage() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['customers', q, page],
    queryFn: () => api<Page<Customer>>('/customers', { query: { q, page, pageSize: 50 } }),
    placeholderData: keepPreviousData,
  });
  return (
    <>
      <PageHeader title="Клієнти" subtitle="Об'єднані за телефоном з усіх магазинів і маркетплейсів" />
      <div className="card">
        <div className="border-b border-slate-100 p-3">
          <input className="input sm:w-80" placeholder="Ім'я, телефон, email…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        {list.isPending ? (
          <Loading />
        ) : !list.data?.items.length ? (
          <Empty icon={<Users className="size-8" />} title="Клієнтів поки немає" hint="Клієнти створюються автоматично із замовлень і чатів." />
        ) : (
          <table className="rows w-full">
            <thead className="bg-slate-50/60">
              <tr><th className="th">Клієнт</th><th className="th">Телефон</th><th className="th text-right">Замовлень</th><th className="th text-right">Сума покупок</th><th className="th">Останнє</th></tr>
            </thead>
            <tbody>
              {list.data.items.map((c) => (
                <tr key={c.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => navigate(`/customers/${c.id}`)}>
                  <td className="td full font-medium">{c.name}<div className="text-xs font-normal text-slate-500">{c.email}</div></td>
                  <td data-label="Телефон" className="td tabular">{fmtPhone(c.phone)}</td>
                  <td data-label="Замовлень" className="td text-right tabular">{c._count?.orders ?? 0}</td>
                  <td data-label="Сума" className="td text-right font-medium tabular">{fmtMoney(c.lifetimeValue, true)}</td>
                  <td data-label="Останнє" className="td text-sm text-slate-500">{c.lastOrderAt ? fmtRelative(c.lastOrderAt) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list.data && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      </div>
    </>
  );
}

interface CustomerDetail extends Customer {
  buyer: History | null;
  completedOrders: number;
  orders: { id: string; number: string; status: OrderStatus; total: number; placedAt: string; shop: { name: string; marketplace: Marketplace } }[];
  conversations: { id: string; title: string; lastMessageAt: string | null; lastMessageText: string | null; shop: { name: string; marketplace: Marketplace } }[];
}

export function CustomerPage() {
  const { id } = useParams();
  const c = useQuery({ queryKey: ['customer', id], queryFn: () => api<CustomerDetail>(`/customers/${id}`) });
  if (c.isPending) return <Loading />;
  if (!c.data) return <ErrorNote error={c.error} />;
  const d = c.data;
  return (
    <>
      <Link to="/customers" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Клієнти</Link>
      <PageHeader title={d.name} subtitle={`${fmtPhone(d.phone)}${d.email ? ` · ${d.email}` : ''} · клієнт з ${new Date(d.createdAt).toLocaleDateString('uk-UA')}`} actions={<Messengers phone={d.phone} />} />
      <div className="mb-5 empty:hidden"><BuyerHistory buyer={d.buyer} /></div>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 max-sm:[&>*:first-child]:col-span-2">
        <div className="card p-4"><div className="text-xs text-slate-500">Сума покупок</div><div className="mt-1 text-2xl font-semibold tabular">{fmtMoney(d.lifetimeValue, true)}</div></div>
        <div className="card p-4"><div className="text-xs text-slate-500">Замовлень (без скасованих)</div><div className="mt-1 text-2xl font-semibold tabular">{d.completedOrders}</div></div>
        <div className="card p-4"><div className="text-xs text-slate-500">Середній чек</div><div className="mt-1 text-2xl font-semibold tabular">{fmtMoney(d.completedOrders ? Math.round(d.lifetimeValue / d.completedOrders) : 0, true)}</div></div>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <div className="border-b border-slate-100 px-5 py-3 font-medium">Замовлення</div>
          <table className="rows w-full">
            <tbody>
              {d.orders.map((o) => (
                <tr key={o.id} className="border-t border-slate-100 first:border-0">
                  <td className="td max-md:basis-full"><Link to={`/orders/${o.id}`} className="font-medium text-brand-700 hover:underline">{o.number}</Link><div className="text-xs text-slate-500">{fmtDate(o.placedAt)}</div></td>
                  <td className="td"><MarketplaceBadge marketplace={o.shop.marketplace} name={o.shop.name} /></td>
                  <td className="td"><StatusBadge status={o.status} /></td>
                  <td className="td text-right font-medium tabular">{fmtMoney(o.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.orders.length === 0 && <div className="px-5 py-6 text-sm text-slate-500">Замовлень немає</div>}
        </div>
        <div className="card">
          <div className="border-b border-slate-100 px-5 py-3 font-medium">Чати</div>
          {d.conversations.map((cv) => (
            <Link key={cv.id} to={`/inbox/${cv.id}`} className="block border-t border-slate-100 px-5 py-3 first:border-0 hover:bg-slate-50">
              <div className="flex items-center justify-between"><MarketplaceBadge marketplace={cv.shop.marketplace} name={cv.shop.name} /><span className="text-xs text-slate-400">{fmtRelative(cv.lastMessageAt)}</span></div>
              <div className="mt-1 truncate text-sm text-slate-600">{cv.lastMessageText}</div>
            </Link>
          ))}
          {d.conversations.length === 0 && <div className="px-5 py-6 text-sm text-slate-500">Чатів немає</div>}
        </div>
      </div>
    </>
  );
}
