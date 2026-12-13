import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { ArrowRight, Plus, Send, SlidersHorizontal, Tags, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge, Empty, ErrorNote, Field, Loading, LockedNote, MarketplaceBadge, Modal, PageHeader, useToast } from '../components/ui';
import { Hint } from '../components/Hint';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { MARKETPLACE_LABEL, OFFER_WARNING, fmtMoney, fmtPercent, hasRole, parseMoney } from '../lib/format';
import type { ApplyResult, Offer, PricePreset, Shop } from '../lib/types';

const PAGE = 100;

export function PricingPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'presets' ? 'presets' : 'plan';
  return (
    <>
      <PageHeader title="Ціни" subtitle="Одна ціна в каталозі, своя ціна й залишок на кожному маркетплейсі" />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(['plan', 'presets'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setParams(t === 'plan' ? {} : { tab: t })}
            className={clsx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === t ? 'border-brand-700 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}
          >
            {t === 'plan' ? 'Що зміниться' : 'Пресети'}
          </button>
        ))}
      </div>
      {tab === 'plan' ? <Plan /> : <Presets />}
    </>
  );
}

function Plan() {
  const qc = useQueryClient();
  const toast = useToast();
  const { role } = useAuth();
  const canSend = hasRole(role, 'MANAGER');
  const [shopId, setShopId] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const shops = useQuery({ queryKey: ['shops'], queryFn: () => api<Shop[]>('/shops') });
  const plan = useQuery({ queryKey: ['pricing', 'plan', shopId], queryFn: () => api<Offer[]>('/pricing/plan', { query: { shopId } }) });

  const isChanged = (o: Offer) => o.priceChanged || o.quantityChanged;
  const canPick = (o: Offer) => isChanged(o) && !o.shop.writeLocked;
  const locked = [...new Set((plan.data ?? []).filter((o) => o.shop.writeLocked).map((o) => o.shop.name))];
  const rows = useMemo(() => (plan.data ?? []).filter((o) => !onlyChanged || isChanged(o)), [plan.data, onlyChanged]);
  const selected = rows.filter((o) => picked.has(o.listingId) && canPick(o));
  // Selling at a loss, a huge jump or vanishing from sale is picked one by one, never by "select all".
  const safe = rows.filter((o) => canPick(o) && !o.warnings.some((w) => w === 'LOSS' || w === 'BIG_CHANGE' || w === 'ZERO_STOCK'));
  const allSafe = safe.length > 0 && safe.every((o) => picked.has(o.listingId));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });

  const apply = useMutation({
    mutationFn: async () => {
      const total: ApplyResult = { updated: [], errors: {} };
      for (let i = 0; i < selected.length; i += 200) {
        const items = selected.slice(i, i + 200).map((o) => ({
          listingId: o.listingId,
          ...(o.priceChanged ? { price: o.newPrice } : {}),
          ...(o.quantityChanged ? { quantity: o.newQuantity } : {}),
        }));
        const res = await api<ApplyResult>('/pricing/apply', { method: 'POST', body: { items } });
        total.updated.push(...res.updated);
        Object.assign(total.errors, res.errors);
      }
      return total;
    },
    onSuccess: (r) => {
      const failed = Object.values(r.errors);
      if (r.updated.length) toast(`Оновлено оголошень: ${r.updated.length}`);
      if (failed.length) toast(`Не вийшло: ${failed.length}. ${failed[0]}`, 'error');
      setPicked(new Set(Object.keys(r.errors)));
      setConfirming(false);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pricing'] }),
  });

  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-3">
        <select className="input sm:w-56" value={shopId} onChange={(e) => { setShopId(e.target.value); setLimit(PAGE); }} aria-label="Магазин">
          <option value="">Усі магазини</option>
          {shops.data?.map((s) => <option key={s.id} value={s.id}>{s.name} ({MARKETPLACE_LABEL[s.marketplace]})</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Тільки з відмінностями</label>
        <div className="flex-1" />
        {canSend && <Hint dot text="Поставити на маркетплейсах нові ціни й залишки для вибраних оголошень. Перед відправкою ви побачите всі зміни й підтвердите їх."><button className="btn-primary" disabled={!selected.length} onClick={() => setConfirming(true)}><Send className="size-4" /> Відправити{selected.length ? ` (${selected.length})` : ''}</button></Hint>}
      </div>
      {locked.length > 0 && <div className="border-b border-slate-100 p-3"><LockedNote>Закрито від змін: {locked.map((n) => `«${n}»`).join(', ')}. Ціни й залишки тут можна лише переглядати. <Link className="text-brand-700 hover:underline" to="/shops">Магазини</Link></LockedNote></div>}
      {plan.isPending ? (
        <Loading />
      ) : plan.error ? (
        <div className="p-4"><ErrorNote error={plan.error} /></div>
      ) : !plan.data.length ? (
        <Empty icon={<Tags className="size-8" />} title="Ще немає зв'язаних товарів" hint="Зв'яжіть оголошення з каталогом, і тут з'являться ціни та залишки для кожного маркетплейсу." action={<Link className="btn-primary" to="/products?tab=match">Зв'язати товари</Link>} />
      ) : !rows.length ? (
        <Empty title="Усе збігається" hint="Ціни й залишки на маркетплейсах такі, як у каталозі та пресетах." />
      ) : (
        <div className="overflow-x-auto">
          <table className="rows w-full">
            <thead className="bg-slate-50/60">
              <tr>
                {canSend && <th className="th keep w-8"><label><input type="checkbox" aria-label="Вибрати всі безпечні" checked={allSafe} onChange={() => setPicked(allSafe ? new Set() : new Set(safe.map((o) => o.listingId)))} /><span className="md:hidden">Вибрати всі безпечні</span></label></th>}
                <th className="th">Оголошення</th><th className="th">Пресет</th><th className="th text-right">Ціна</th><th className="th text-right">Залишок</th><th className="th text-right"><Hint text="Скільки лишиться вам: ціна мінус комісія маркетплейсу й собівартість">Чистими з продажу</Hint></th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, limit).map((o) => (
                <tr key={o.listingId} className="border-t border-slate-100 align-top">
                  {canSend && <td className="td"><input type="checkbox" aria-label={`Вибрати ${o.title}`} disabled={!canPick(o)} checked={picked.has(o.listingId) && canPick(o)} onChange={() => toggle(o.listingId)} /></td>}
                  <td className="td lead">
                    <div className="flex items-center gap-2 max-md:flex-wrap max-md:gap-y-1"><MarketplaceBadge marketplace={o.shop.marketplace} name={o.shop.name} /><span className="font-medium">{o.title}</span></div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      <Link className="hover:underline" to={`/products/${o.product.id}`}>{o.product.name}</Link>{o.packSize > 1 && ` · ${o.packSize} шт у наборі`}
                    </div>
                    <OfferWarnings offer={o} />
                  </td>
                  <td data-label="Пресет" className="td text-sm text-slate-600">{o.manualPrice !== null ? 'ручна ціна' : (o.preset?.name ?? '—')}</td>
                  <td data-label="Ціна" className="td text-right whitespace-nowrap tabular"><Change from={fmtMoney(o.currentPrice, true)} to={o.priceChanged ? fmtMoney(o.newPrice!, true) : null} /></td>
                  <td data-label="Залишок" className="td text-right whitespace-nowrap tabular"><Change from={o.currentQuantity ?? 'не вказано'} to={o.quantityChanged ? o.newQuantity : null} /></td>
                  <td data-label="Чистими" className="td text-right whitespace-nowrap tabular"><Profit offer={o} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit && <div className="border-t border-slate-100 p-3 text-center"><button className="btn-secondary" onClick={() => setLimit((l) => l + PAGE)}>Показати ще ({rows.length - limit})</button></div>}
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Змінити на маркетплейсах?"
        footer={<><button className="btn-secondary" onClick={() => setConfirming(false)}>Скасувати</button><button className="btn-primary" disabled={apply.isPending} onClick={() => apply.mutate()}>{apply.isPending ? 'Відправляємо…' : 'Так, змінити'}</button></>}
      >
        <div className="space-y-2 text-sm text-slate-600">
          <p>Покупці побачать нові дані у <b>{selected.length}</b> оголошеннях: ціна зміниться у <b>{selected.filter((o) => o.priceChanged).length}</b>, залишок у <b>{selected.filter((o) => o.quantityChanged).length}</b>.</p>
          {selected.some((o) => o.newQuantity === 0 && o.quantityChanged) && <p className="text-amber-700">З них {selected.filter((o) => o.newQuantity === 0 && o.quantityChanged).length} стануть «Немає в наявності».</p>}
          {selected.some((o) => o.warnings.includes('LOSS')) && <p className="text-red-700">Частина продається собі в збиток.</p>}
          {selected.some((o) => o.warnings.includes('BIG_CHANGE') && o.shop.marketplace === 'ROZETKA') && <p className="text-amber-700">Ціну, що виросла більш ніж у 1,5 раза або впала більш ніж удвічі, Rozetka змінить лише після підтвердження.</p>}
        </div>
      </Modal>
    </div>
  );
}

const Change = ({ from, to }: { from: string | number; to: string | number | null }) =>
  to === null ? <span>{from}</span> : <span className="inline-flex items-center gap-1"><span className="text-slate-400">{from}</span><ArrowRight className="size-3 text-slate-400" aria-label="стане" /><b>{to}</b></span>;

export function Profit({ offer: o }: { offer: Offer }) {
  if (o.newProfit === null) return <span className="text-slate-400">—</span>;
  const price = o.newPrice ?? o.currentPrice;
  return (
    <>
      <div className={clsx('font-medium', o.newProfit < 0 ? 'text-red-600' : 'text-emerald-700')}>{fmtMoney(o.newProfit, true)}</div>
      <div className="text-xs text-slate-500">{price > 0 ? fmtPercent(Math.round((o.newProfit / price) * 10_000)) : ''}</div>
    </>
  );
}

export function OfferWarnings({ offer: o }: { offer: Offer }) {
  if (!o.warnings.length && !o.pushError) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {o.warnings.map((w) => <Badge key={w} className={OFFER_WARNING[w].tone}>{OFFER_WARNING[w].text}</Badge>)}
      {o.pushError && <span className="text-xs text-red-700">Маркетплейс відмовив: {o.pushError}</span>}
    </div>
  );
}

// ── Presets ──
export function describePreset(p: PricePreset) {
  const parts = [
    p.mode === 'MARGIN' ? `ціна з чистою маржею ${fmtPercent(p.percentBp)}` : p.percentBp || p.fixedAmount ? `ціна каталогу${p.percentBp ? ` ${p.percentBp > 0 ? '+' : '−'}${fmtPercent(Math.abs(p.percentBp))}` : ''}` : 'ціна каталогу',
    p.fixedAmount ? `${p.fixedAmount > 0 ? '+' : '−'}${fmtMoney(Math.abs(p.fixedAmount), true)}` : null,
    p.mode === 'MARKUP' && p.coverCommission ? 'комісію закладено в ціну' : null,
    p.rounding === 'NINE' ? 'закінчується на 9' : p.rounding === 'TEN' ? 'до десятків' : null,
    p.stockBuffer ? `${p.stockBuffer} шт у запасі` : null,
    p.maxQuantity !== null ? `показувати не більше ${p.maxQuantity} шт` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

function Presets() {
  const { role } = useAuth();
  const canEdit = hasRole(role, 'MANAGER');
  const presets = useQuery({ queryKey: ['pricing', 'presets'], queryFn: () => api<PricePreset[]>('/pricing/presets') });
  const [editing, setEditing] = useState<PricePreset | 'new' | null>(null);
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-slate-500">Пресет каже, як із ціни каталогу зробити ціну для маркетплейсу. Призначте його магазину або окремому оголошенню.</p>
        {canEdit && <button className="btn-primary shrink-0" onClick={() => setEditing('new')}><Plus className="size-4" /> Пресет</button>}
      </div>
      {presets.isPending ? (
        <Loading />
      ) : !presets.data?.length ? (
        <div className="card"><Empty icon={<SlidersHorizontal className="size-8" />} title="Пресетів ще немає" hint="Наприклад: «Rozetka: +10%, комісія в ціні, закінчується на 9»." action={canEdit && <button className="btn-primary" onClick={() => setEditing('new')}>Створити пресет</button>} /></div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {presets.data.map((p) => (
            <button key={p.id} className="card p-4 text-left enabled:hover:border-brand-500" disabled={!canEdit} onClick={() => setEditing(p)}>
              <div className="font-semibold">{p.name}</div>
              <div className="mt-1 text-sm text-slate-600">{describePreset(p)}</div>
              <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-slate-500">
                {p.shops?.map((s) => <MarketplaceBadge key={s.id} marketplace={s.marketplace} name={s.name} />)}
                {(p._count?.listings ?? 0) > 0 && <span>окремих оголошень: {p._count!.listings}</span>}
                {!p.shops?.length && !p._count?.listings && <span>ніде не використовується</span>}
              </div>
            </button>
          ))}
        </div>
      )}
      {editing && <PresetDialog key={editing === 'new' ? 'new' : editing.id} preset={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const bpToText = (bp: number | null) => (bp === null ? '' : String(bp / 100));
const textToBp = (v: string) => Math.round(Number(v.replace(',', '.') || 0) * 100);

function PresetDialog({ preset, onClose }: { preset: PricePreset | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    name: preset?.name ?? '',
    mode: preset?.mode ?? ('MARKUP' as PricePreset['mode']),
    percent: bpToText(preset?.percentBp ?? 0),
    fixed: String((preset?.fixedAmount ?? 0) / 100),
    coverCommission: preset?.coverCommission ?? true,
    commission: bpToText(preset?.commissionBp ?? null),
    rounding: preset?.rounding ?? ('UNIT' as PricePreset['rounding']),
    stockBuffer: String(preset?.stockBuffer ?? 0),
    maxQuantity: preset?.maxQuantity == null ? '' : String(preset.maxQuantity),
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const done = (text: string) => {
    void qc.invalidateQueries({ queryKey: ['pricing'] });
    void qc.invalidateQueries({ queryKey: ['shops'] });
    toast(text);
    onClose();
  };
  const save = useMutation({
    mutationFn: () =>
      api(preset ? `/pricing/presets/${preset.id}` : '/pricing/presets', {
        method: preset ? 'PATCH' : 'POST',
        body: {
          name: f.name,
          mode: f.mode,
          percentBp: textToBp(f.percent),
          fixedAmount: parseMoney(f.fixed),
          coverCommission: f.coverCommission,
          commissionBp: f.commission.trim() ? textToBp(f.commission) : null,
          rounding: f.rounding,
          stockBuffer: Math.max(0, Math.round(Number(f.stockBuffer) || 0)),
          maxQuantity: f.maxQuantity.trim() ? Math.max(0, Math.round(Number(f.maxQuantity) || 0)) : null,
        },
      }),
    onSuccess: () => done('Пресет збережено. На маркетплейси ще нічого не відправлено.'),
  });
  const remove = useMutation({ mutationFn: () => api(`/pricing/presets/${preset!.id}`, { method: 'DELETE' }), onSuccess: () => done('Пресет видалено') });
  return (
    <Modal
      open
      onClose={onClose}
      title={preset ? 'Пресет' : 'Новий пресет'}
      footer={
        <>
          {preset && <button className="btn-ghost mr-auto text-red-600" disabled={remove.isPending} onClick={() => remove.mutate()}><Trash2 className="size-4" /> Видалити</button>}
          <button className="btn-secondary" onClick={onClose}>Скасувати</button>
          <button className="btn-primary" disabled={!f.name.trim() || save.isPending} onClick={() => save.mutate()}>Зберегти</button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Назва"><input className="input" autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Напр. «Rozetka +10%»" /></Field>
        <Field label="Як рахувати ціну">
          <select className="input" value={f.mode} onChange={(e) => set({ mode: e.target.value as PricePreset['mode'] })}>
            <option value="MARKUP">Від ціни каталогу</option>
            <option value="MARGIN">Від собівартості, щоб лишалася маржа</option>
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={f.mode === 'MARGIN' ? 'Чиста маржа, %' : 'Націнка, %'} hint={f.mode === 'MARKUP' ? 'Від’ємне число робить знижку' : undefined}><input className="input" inputMode="decimal" value={f.percent} onChange={(e) => set({ percent: e.target.value })} /></Field>
          <Field label={f.mode === 'MARGIN' ? 'Інші витрати, ₴' : 'Додати, ₴'} hint="Напр. пакування"><input className="input" inputMode="decimal" value={f.fixed} onChange={(e) => set({ fixed: e.target.value })} /></Field>
        </div>
        {f.mode === 'MARKUP' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.coverCommission} onChange={(e) => set({ coverCommission: e.target.checked })} /> Закласти комісію в ціну</label>}
        <Field label="Комісія, %" hint="Потрібна, якщо маркетплейс її не повідомляє. Rozetka повідомляє сама, Prom ні."><input className="input" inputMode="decimal" value={f.commission} onChange={(e) => set({ commission: e.target.value })} placeholder="не вказано" /></Field>
        <Field label="Округлення">
          <select className="input" value={f.rounding} onChange={(e) => set({ rounding: e.target.value as PricePreset['rounding'] })}>
            <option value="UNIT">До гривні</option><option value="TEN">До десятків (420)</option><option value="NINE">На 9 (419)</option>
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Тримати в запасі, шт"><input className="input" inputMode="numeric" value={f.stockBuffer} onChange={(e) => set({ stockBuffer: e.target.value })} /></Field>
          <Field label="Показувати не більше, шт"><input className="input" inputMode="numeric" value={f.maxQuantity} onChange={(e) => set({ maxQuantity: e.target.value })} placeholder="без обмеження" /></Field>
        </div>
        <ErrorNote error={save.error ?? remove.error} />
      </div>
    </Modal>
  );
}
