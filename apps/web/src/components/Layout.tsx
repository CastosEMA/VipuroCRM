import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Boxes, ChevronDown, LayoutDashboard, LogOut, Menu, MessagesSquare, ScrollText, Settings, ShieldCheck, ShoppingBag, Store, Tags, Users, UsersRound, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ROLE_LABEL, hasRole } from '../lib/format';
import type { Role } from '../lib/types';
import { useToast } from './ui';

const NAV: { to: string; label: string; icon: typeof LayoutDashboard; min?: Role; platform?: boolean; badge?: 'unread' }[] = [
  { to: '/', label: 'Огляд', icon: LayoutDashboard },
  { to: '/orders', label: 'Замовлення', icon: ShoppingBag },
  { to: '/inbox', label: 'Чати', icon: MessagesSquare, badge: 'unread' },
  { to: '/customers', label: 'Клієнти', icon: Users },
  { to: '/products', label: 'Товари і склад', icon: Boxes },
  { to: '/pricing', label: 'Ціни', icon: Tags },
  { to: '/shops', label: 'Магазини', icon: Store },
  { to: '/team', label: 'Команда', icon: UsersRound },
  { to: '/audit', label: 'Журнал дій', icon: ScrollText, min: 'ADMIN' },
  { to: '/settings', label: 'Налаштування', icon: Settings },
  { to: '/admin', label: 'Адмін-панель', icon: ShieldCheck, platform: true },
];

export function Layout() {
  const { me, role, logout, switchOrganization, stopImpersonation } = useAuth();
  const toast = useToast();
  const [orgMenu, setOrgMenu] = useState(false);
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMenu(false), [pathname]);
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);
  const unread = useQuery({
    queryKey: ['conversations', 'unread-count'],
    queryFn: () => api<{ unreadTotal: number }>('/conversations', { query: { pageSize: 1 } }),
    refetchInterval: 20_000,
  });

  return (
    <div className="flex h-dvh flex-col lg:flex-row">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-2 lg:hidden">
        <button className="btn-ghost relative size-10 p-0" onClick={() => setMenu(true)} aria-label="Відкрити меню" aria-expanded={menu}>
          <Menu className="size-5" />
          {(unread.data?.unreadTotal ?? 0) > 0 && <span className="absolute top-2 right-1.5 size-2 rounded-full bg-brand-700" aria-hidden />}
        </button>
        <img src="/favicon.svg" alt="" className="size-7" />
        <div className="truncate text-sm font-semibold">{me?.organization?.name}</div>
      </header>
      {menu && <div className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden" onClick={() => setMenu(false)} />}
      <aside
        className={clsx(
          'flex w-72 shrink-0 flex-col border-r border-slate-200 bg-white max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:max-w-[85vw] max-lg:transition-[translate,visibility] lg:w-60',
          !menu && 'max-lg:invisible max-lg:-translate-x-full',
        )}
      >
        <button className="btn-ghost absolute top-3.5 -right-12 size-10 bg-white p-0 lg:hidden" onClick={() => setMenu(false)} aria-label="Закрити меню">
          <X className="size-5" />
        </button>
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
        <nav className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-3">
          {NAV.filter((n) => !n.min || hasRole(role, n.min)).filter((n) => !n.platform || me?.isPlatformAdmin).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              className={({ isActive }) =>
                clsx('flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm font-medium max-lg:py-2.5 max-lg:text-base', isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900')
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
      {/* --bar lets full-height pages (chats) leave room for the banner. */}
      <main className={clsx('min-h-0 min-w-0 flex-1 overflow-y-auto', me?.impersonatedBy && '[--bar:3rem]')}>
        {me?.impersonatedBy && (
          <div className="sticky top-0 z-20 flex items-center h-12 gap-3 bg-amber-400 px-4 text-sm text-amber-950">
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate font-semibold">{me.user.name} ({me.user.email})</div>
              <div className="truncate text-xs">Ви в чужому акаунті, усі дії справжні</div>
            </div>
            <button className="btn-secondary shrink-0" onClick={() => void stopImpersonation().catch((e) => toast(errorMessage(e), 'error'))}>Вийти</button>
          </div>
        )}
        <div className="mx-auto max-w-[1400px] p-4 lg:p-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
