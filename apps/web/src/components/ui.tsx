import clsx from 'clsx';
import { Loader2, Lock, Package, X } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { MARKETPLACE_LABEL, STATUS_DOT, STATUS_LABEL } from '../lib/format';
import type { Marketplace, OrderStatus } from '../lib/types';

export function Badge({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={clsx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap', className)}>{children}</span>;
}

export const StatusBadge = ({ status }: { status: OrderStatus }) => (
  <span className={clsx('inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap', status === 'CANCELED' ? 'text-slate-500' : 'text-slate-800')}>
    <span className={clsx('size-2 shrink-0 rounded-full', STATUS_DOT[status])} />
    {STATUS_LABEL[status]}
  </span>
);

const LOGO: Record<Marketplace, string> = { PROM: '/marketplaces/prom.svg', ROZETKA: '/marketplaces/rozetka.png', OLX: '/marketplaces/olx.svg' };

export const MarketplaceLogo = ({ marketplace, className = 'size-4' }: { marketplace: Marketplace; className?: string }) => (
  <img src={LOGO[marketplace]} alt={MARKETPLACE_LABEL[marketplace]} title={MARKETPLACE_LABEL[marketplace]} className={clsx('shrink-0', className)} />
);

/** A shop: the marketplace's own logo and the name the seller gave it. */
export const MarketplaceBadge = ({ marketplace, name }: { marketplace: Marketplace; name?: string }) => (
  <span className="inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-slate-700">
    <MarketplaceLogo marketplace={marketplace} />
    {name ?? MARKETPLACE_LABEL[marketplace]}
  </span>
);

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={clsx('size-4 animate-spin text-slate-400', className)} />;

export function Loading() {
  return (
    <div className="flex h-40 items-center justify-center">
      <Spinner className="size-6" />
    </div>
  );
}

export function Empty({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      {icon && <div className="text-slate-300">{icon}</div>}
      <div className="font-medium text-slate-700">{title}</div>
      {hint && <div className="max-w-sm text-sm text-slate-500">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-slate-500">{subtitle}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-3 sm:p-4 sm:pt-[10vh]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={clsx('card w-full shadow-xl', wide ? 'max-w-2xl' : 'max-w-md')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button className="btn-ghost -mr-2 p-1" onClick={onClose} aria-label="Закрити">
            <X className="size-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  return (
    <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-sm text-slate-500">
      <span className="tabular">
        {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} з {total}
      </span>
      <div className="flex gap-1">
        <button className="btn-secondary py-1" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Назад
        </button>
        <button className="btn-secondary py-1" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Далі
        </button>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error instanceof Error ? error.message : String(error)}</div>;
}

// ── Toasts ──
interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
}
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

/** Product picture; a box icon when there is none or it fails to load. */
export function Thumb({ src, className = 'size-10' }: { src: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) return <img src={src} alt="" loading="lazy" onError={() => setFailed(src)} className={clsx(className, 'shrink-0 rounded-md bg-slate-100 object-cover')} />;
  return <div className={clsx(className, 'flex shrink-0 items-center justify-center rounded-md bg-slate-100')}><Package className="size-4 text-slate-400" /></div>;
}

/** Prom sends small pictures; the same address has bigger ones. */
export const largerPhoto = (src: string) => (src.startsWith('https://images.prom.ua/') ? src.replace(/_w\d+_h\d+/, '_w640_h640') : src);

/** A picture big enough to tell similar goods apart; a click shows it in full. */
export function Photo({ src, name, className = 'size-28' }: { src: string | null; name: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <Thumb src={null} className={className} />;
  const big = largerPhoto(src);
  const picture = (cls: string) => (
    <img src={big} alt={name} loading="lazy" onError={(e) => (e.currentTarget.src === src ? setFailed(src) : (e.currentTarget.src = src))} className={cls} />
  );
  return (
    <>
      <button type="button" className={clsx(className, 'block shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-slate-200 bg-white')} aria-label={`Збільшити фото: ${name}`} onClick={() => setOpen(true)}>
        {picture('size-full object-contain')}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={name} wide>{picture('mx-auto max-h-[70vh] w-full object-contain')}</Modal>
    </>
  );
}

/** Shown where a change would go to a marketplace but the owner keeps the shop read-only. */
export function LockedNote({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">
      <Lock className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed right-4 bottom-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={clsx('rounded-lg px-4 py-2.5 text-sm shadow-lg', t.tone === 'ok' ? 'bg-slate-900 text-white' : 'bg-red-600 text-white')}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
