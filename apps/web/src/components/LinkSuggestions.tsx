import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Link2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMoney, hasRole } from '../lib/format';
import type { Doubt, Suggestions } from '../lib/types';
import { Hint } from './Hint';
import { Badge, Empty, ErrorNote, Loading, MarketplaceBadge, useToast } from './ui';

const REASON = { SKU: 'той самий артикул', CODE: 'той самий код моделі', SKU_PART: 'схожий артикул', TITLE: 'схожа назва', MEMORY: 'таку пару вже підтверджували' } as const;
const DOUBT: Record<Doubt, string> = {
  SIZE: 'інший розмір',
  COLOR: 'інший колір',
  MODEL: 'інша модель',
  MEASURE: "інший об'єм, вага або довжина",
  PACK: 'інша кількість у наборі',
  PRICE: 'дуже різна ціна',
  SIZE_UNKNOWN: 'розмір вказано лише в одній назві',
  TWINS: 'у каталозі є ще один дуже схожий товар',
  VAGUE: 'у назвах замало точних прикмет',
};
type Choice = { productId: string; packSize: number };

/** "Is this the same product?" — the CRM proposes, a person confirms. */
export function LinkSuggestions() {
  const qc = useQueryClient();
  const toast = useToast();
  const { role } = useAuth();
  const canEdit = hasRole(role, 'MANAGER');
  const [edited, setEdited] = useState<Record<string, Choice>>({});
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const q = useQuery({ queryKey: ['listings', 'suggestions'], queryFn: () => api<Suggestions>('/listings/suggestions') });
  const link = useMutation({
    mutationFn: (items: ({ listingId: string } & Choice)[]) => api<{ linked: number }>('/listings/link', { method: 'POST', body: { items } }),
    onSuccess: (r) => {
      toast(`Зв'язано: ${r.linked}`);
      for (const key of ['listings', 'products', 'pricing']) void qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const notSame = useMutation({
    mutationFn: (v: { listingId: string; productId: string }) => api(`/listings/${v.listingId}/not-same`, { method: 'POST', body: { productId: v.productId } }),
    onSuccess: (_, v) => {
      setEdited(({ [v.listingId]: _gone, ...rest }) => rest);
      toast("Запам'ятали, більше цю пару не запропонуємо");
      return qc.invalidateQueries({ queryKey: ['listings', 'suggestions'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  const items = q.data.items.filter((s) => !hidden.has(s.listing.id));
  const busy = link.isPending || notSame.isPending;
  const choice = (s: Suggestions['items'][number]): Choice => edited[s.listing.id] ?? { productId: s.candidates[0]!.productId, packSize: s.candidates[0]!.packSize };
  const strong = items.filter((s) => s.candidates[0]!.strong);
  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
        <p className="text-sm text-slate-600">
          Схоже, це ті самі товари під різними назвами. Перевірте й підтвердьте.
          {q.data.unmatched > 0 && <> Ще <Link className="text-brand-700 hover:underline" to="/products?tab=listings&unlinked=1">{q.data.unmatched} без пари в каталозі</Link>.</>}
        </p>
        {canEdit && strong.length > 1 && <button className="btn-primary" disabled={busy} onClick={() => link.mutate(strong.map((s) => ({ listingId: s.listing.id, ...choice(s) })))}><Link2 className="size-4" /> Зв'язати всі впевнені ({strong.length})</button>}
      </div>
      {!items.length ? (
        <Empty icon={<Check className="size-8" />} title="Немає що підтверджувати" hint="Нові пари з'являться після синхронізації товарів." />
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((s) => {
            const c = choice(s);
            const current = s.candidates.find((x) => x.productId === c.productId)!;
            const set = (patch: Partial<Choice>) => setEdited((e) => ({ ...e, [s.listing.id]: { ...c, ...patch } }));
            return (
              <li key={s.listing.id} className="grid items-center gap-3 p-4 lg:grid-cols-[1fr_1fr_auto]">
                <div>
                  <MarketplaceBadge marketplace={s.listing.shop.marketplace} name={s.listing.shop.name} />
                  <div className="mt-1 font-medium">{s.listing.title}</div>
                  <div className="text-xs text-slate-500">{s.listing.externalSku ?? 'без артикула'} · {fmtMoney(s.listing.price, true)}</div>
                </div>
                <div>
                  <select className="input" aria-label={`Товар каталогу для «${s.listing.title}»`} value={c.productId} disabled={!canEdit} onChange={(e) => set({ productId: e.target.value, packSize: s.candidates.find((x) => x.productId === e.target.value)!.packSize })}>
                    {s.candidates.map((x) => <option key={x.productId} value={x.productId}>{x.product.name} ({x.product.sku})</option>)}
                  </select>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <Badge className={current.strong ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}>{current.strong ? 'майже напевно' : 'можливо'}</Badge>
                    {REASON[current.reason]}
                    {current.doubts.length > 0 && <span className="text-amber-800">Перевірте: {current.doubts.map((d) => DOUBT[d]).join(', ')}</span>}
                    <label className="ml-auto flex items-center gap-1.5">у наборі
                      <input className="input w-16 py-0.5 text-right" type="number" min={1} max={1000} value={c.packSize} disabled={!canEdit} onChange={(e) => set({ packSize: Math.max(1, Math.round(Number(e.target.value) || 1)) })} /> шт
                    </label>
                  </div>
                </div>
                {canEdit && (
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-secondary" disabled={busy} onClick={() => link.mutate([{ listingId: s.listing.id, ...c }])}>Так, це він</button>
                    <Hint text="CRM запам'ятає відповідь і більше не запропонує цю пару. На таких відповідях вона вчиться підбирати точніше.">
                      <button className="btn-ghost" disabled={busy} onClick={() => notSame.mutate({ listingId: s.listing.id, productId: c.productId })}>Ні, інший</button>
                    </Hint>
                    <Hint text="Сховати до наступного відкриття сторінки.">
                      <button className="btn-ghost" onClick={() => setHidden((h) => new Set(h).add(s.listing.id))}>Пізніше</button>
                    </Hint>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
