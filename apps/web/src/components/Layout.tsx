import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Boxes, ChevronDown, LayoutDashboard, LogOut, MessagesSquare, ScrollText, ShoppingBag, Store, Tags, Users, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ROLE_LABEL, hasRole } from '../lib/format';
import type { Role } from '../lib/types';

const NAV: { to: string; label: string; icon: typeof LayoutDashboard; min?: Role; badge?: 'unread' }[] = [
  { to: '/', label: 'Огляд', icon: LayoutDashboard },
  { to: '/orders', label: 'Замовлення', icon: ShoppingBag },
  { to: '/inbox', label: 'Чати', icon: MessagesSquare, badge: 'unread' },
  { to: '/customers', label: 'Клієнти', icon: Users },
  { to: '/products', label: 'Товари і склад', icon: Boxes },
  { to: '/pricing', label: 'Ціни', icon: Tags },
  { to: '/shops', label: 'Магазини', icon: Store },
  { to: '/team', label: 'Команда', icon: UsersRound },
  { to: '/audit', label: 'Журнал дій', icon: ScrollText, min: 'ADMIN' },
];

export function Layout() {
  const { me, role, logout, switchOrganization } = useAuth();
  const [orgMenu, setOrgMenu] = useState(false);
  const unread = useQuery({
    queryKey: ['conversations', 'unread-count'],
    queryFn: () => api<{ unreadTotal: number }>('/conversations', { query: { pageSize: 1 } }),
    refetchInterval: 20_000,
  });

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="relative border-b border-slate-100 p-3">
          <button className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left hover:bg-slate-50" onClick={() => setOrgMenu((v) => !v)}>
            <img src="/favicon.svg" alt="" className="size-8" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{me?.organization?.name}</div>
              <div className="text-xs text-slate-500">{role ? ROLE_LABEL[role] : ''}</div>
            </div>
            <ChevronDown className="size-4 text-slate-400" />
          </button>
          {orgMenu && (
            <div className="absolute inset-x-3 top-full z-20 mt-1 rounded-lg border border-slate-200 bg-white p-1 shadow-lg">
              {me?.organizations.map((o) => (
                <button
                  key={o.id}
                  className={clsx('w-full rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-slate-50', o.id === me.organization?.id && 'font-semibold')}
                  onClick={() => {
                    setOrgMenu(false);
                    if (o.id !== me.organization?.id) void switchOrganization(o.id);
                  }}
                >
                  {o.name} <span className="text-xs text-slate-400">· {ROLE_LABEL[o.role]}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <nav className="flex-1 space-y-0.5 p-3">
          {NAV.filter((n) => !n.min || hasRole(role, n.min)).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                clsx('flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium', isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900')
              }
            >
              <n.icon className="size-4" />
              <span className="flex-1">{n.label}</span>
              {n.badge === 'unread' && (unread.data?.unreadTotal ?? 0) > 0 && (
                <span className="rounded-full bg-brand-700 px-1.5 py-0.5 text-[11px] leading-none font-semibold text-white tabular">{unread.data!.unreadTotal}</span>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-100 p-3">
          <div className="flex items-center gap-2.5 px-1.5">
            <div className="flex size-8 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">{me?.user.name.slice(0, 1).toUpperCase()}</div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">{me?.user.name}</div>
              <div className="truncate text-xs text-slate-500">{me?.user.email}</div>
            </div>
            <button className="btn-ghost p-1.5" onClick={() => void logout()} title="Вийти" aria-label="Вийти">
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1400px] p-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
