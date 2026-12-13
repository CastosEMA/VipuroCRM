import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { LogIn, Users } from 'lucide-react';
import { useState } from 'react';
import { Navigate } from 'react-router';
import { Empty, ErrorNote, Loading, MarketplaceBadge, PageHeader, Pagination, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtRelative, ROLE_LABEL } from '../lib/format';
import type { Marketplace, Page, Role } from '../lib/types';

interface AdminUser {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  isPlatformAdmin: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  memberships: { role: Role; organization: { id: string; name: string; shops: { id: string; name: string; marketplace: Marketplace }[]; _count: { orders: number } } }[];
}

/** Every user of the service. Only the platform admin sees it, and can enter as any of them. */
export function AdminPage() {
  const { me, impersonate } = useAuth();
  const toast = useToast();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ['admin-users', q, page],
    queryFn: () => api<Page<AdminUser>>('/admin/users', { query: { q, page, pageSize: 50 } }),
    placeholderData: keepPreviousData,
    enabled: Boolean(me?.isPlatformAdmin),
  });
  const enter = useMutation({ mutationFn: (v: { userId: string; organizationId: string }) => impersonate(v), onError: (e) => toast(errorMessage(e), 'error') });
  if (me && !me.isPlatformAdmin) return <Navigate to="/" replace />;

  return (
    <>
      <PageHeader title="Адмін-панель" subtitle="Усі користувачі сервісу" />
      <div className="card">
        <div className="border-b border-slate-100 p-3">
          <input className="input sm:w-80" placeholder="Ім'я, email, організація…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        </div>
        {list.isPending ? (
          <Loading />
        ) : list.error ? (
          <div className="p-4"><ErrorNote error={list.error} /></div>
        ) : !list.data.items.length ? (
          <Empty icon={<Users className="size-8" />} title="Нікого не знайдено" />
        ) : (
          <table className="rows w-full">
            <thead className="bg-slate-50/60">
              <tr><th className="th">Користувач</th><th className="th">Організація</th><th className="th">Магазини</th><th className="th text-right">Замовлень</th><th className="th">Заходив</th><th className="th" /></tr>
            </thead>
            <tbody>
              {list.data.items.flatMap((u) =>
                (u.memberships.length ? u.memberships : [null]).map((m) => (
                  <tr key={`${u.id}-${m?.organization.id}`} className="border-t border-slate-100">
                    <td className="td full font-medium">{u.name}<div className="text-xs font-normal break-all text-slate-500">{u.email}</div></td>
                    <td data-label="Організація" className="td">{m?.organization.name ?? '—'}{m && <div className="text-xs text-slate-500">{ROLE_LABEL[m.role]}</div>}</td>
                    <td data-label="Магазини" className="td">
                      {m?.organization.shops.length ? <div className="flex flex-wrap gap-x-3 gap-y-1">{m.organization.shops.map((s) => <MarketplaceBadge key={s.id} marketplace={s.marketplace} name={s.name} />)}</div> : '—'}
                    </td>
                    <td data-label="Замовлень" className="td text-right tabular">{m?.organization._count.orders ?? 0}</td>
                    <td data-label="Заходив" className="td text-sm whitespace-nowrap text-slate-500">{u.lastSeenAt ? fmtRelative(u.lastSeenAt) : 'ще ні'}</td>
                    <td className="td full text-right">
                      {u.id === me?.user.id ? (
                        <span className="text-sm text-slate-400">це ви</span>
                      ) : u.isPlatformAdmin ? (
                        <span className="text-sm text-slate-400">адміністратор</span>
                      ) : !u.isActive ? (
                        <span className="text-sm text-slate-400">вимкнено</span>
                      ) : m && (
                        <button className="btn-secondary" disabled={enter.isPending} onClick={() => enter.mutate({ userId: u.id, organizationId: m.organization.id })}>
                          <LogIn className="size-4" /> Увійти
                        </button>
                      )}
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        )}
        {list.data && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      </div>
    </>
  );
}
