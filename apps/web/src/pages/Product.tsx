import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { RozetkaPicker, rozetkaLabel, useCategories } from '../components/Categories';
import { Storefronts } from '../components/Storefronts';
import { Variants } from '../components/Variants';
import { Empty, ErrorNote, Field, Loading, MarketplaceBadge, Modal, PageHeader, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate, fmtMoney, fmtPercent, hasRole, parseMoney } from '../lib/format';
import type { Offer, PricePreset, ProductDetail } from '../lib/types';
import { OfferWarnings, Profit } from './Pricing';

const MOVEMENT: Record<string, string> = {
  MANUAL_ADJUSTMENT: 'Коригування', RECEIPT: 'Надходження', ORDER_RESERVED: 'Резерв під замовлення', ORDER_RELEASED: 'Резерв знято', ORDER_SHIPPED: 'Відправлено', ORDER_RETURNED: 'Повернення',
};
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '');

/** One physical product and every way it is sold. */
export function ProductPage() {
  const { id } = useParams();
  const { role } = useAuth();
  const canEdit = hasRole(role, 'MANAGER');
  const [editing, setEditing] = useState(false);
  const [offer, setOffer] = useState<Offer | null>(null);
  const q = useQuery({ queryKey: ['products', id], queryFn: () => api<ProductDetail>(`/products/${id}`) });
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  const p = q.data;
  return (
    <>
      <Link to="/products" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800"><ArrowLeft className="size-4" /> Товари</Link>
      <PageHeader title={p.name} subtitle={`Артикул ${p.sku}`} actions={canEdit && <button className="btn-secondary" onClick={() => setEditing(true)}>Редагувати</button>} />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Доступно" value={`${p.available} шт`} hint={p.stockReserved ? `${p.stockOnHand} на складі, ${p.stockReserved} у резерві` : undefined} />
        <Stat label="Ціна каталогу" value={fmtMoney(p.price, true)} />
        <Stat label="Собівартість" value={p.cost ? fmtMoney(p.cost, true) : 'не вказано'} hint={p.cost ? undefined : 'Без неї прибуток не порахувати'} />
        <Stat label="Оголошень" value={String(p.offers.length)} />
      </div>
      <ProductCategory product={p} canEdit={canEdit} />
      <Variants key={p.id} product={p} canEdit={canEdit} />
      <div className="card mb-5 overflow-x-auto">
        <div className="border-b border-slate-100 px-5 py-3 font-medium">Як цей товар продається</div>
        {!p.offers.length ? (
          <Empty title="Товар ще не зв'язаний з оголошеннями" action={<Link className="btn-primary" to="/products?tab=match">Зв'язати товари</Link>} />
        ) : (
          <table className="rows w-full">
            <thead className="bg-slate-50/60"><tr><th className="th">Оголошення</th><th className="th text-right">У наборі</th><th className="th text-right">Ціна зараз</th><th className="th text-right">За пресетом</th><th className="th text-right">Комісія</th><th className="th text-right">Чистими з продажу</th><th className="th text-right">Залишок там</th><th className="th" /></tr></thead>
            <tbody>
              {p.offers.map((o) => (
                <tr key={o.listingId} className="border-t border-slate-100 align-top">
                  <td className="td full">
                    <div className="flex items-center gap-2 max-md:flex-wrap max-md:gap-y-1"><MarketplaceBadge marketplace={o.shop.marketplace} name={o.shop.name} /><span className="font-medium">{o.title}</span>{o.url && <a href={o.url} target="_blank" rel="noreferrer" aria-label="Відкрити на маркетплейсі" className="text-slate-400 hover:text-brand-700"><ExternalLink className="size-3.5" /></a>}</div>
                    <div className="mt-0.5 text-xs text-slate-500">{o.externalSku ? `артикул там: ${o.externalSku}` : 'без артикула'}</div>
                    <OfferWarnings offer={o} />
                  </td>
                  <td data-label="У наборі" className="td text-right tabular">{o.packSize} шт</td>
                  <td data-label="Ціна зараз" className="td text-right tabular">{fmtMoney(o.currentPrice, true)}</td>
                  <td data-label="За пресетом" className="td text-right tabular">{o.newPrice === null ? <span className="text-slate-400">—</span> : fmtMoney(o.newPrice, true)}<div className="text-xs text-slate-500">{o.manualPrice !== null ? 'ручна' : o.preset?.name}</div></td>
                  <td data-label="Комісія" className="td text-right tabular">{o.commissionBp === null ? <span className="text-slate-400">—</span> : fmtPercent(o.commissionBp)}</td>
                  <td data-label="Чистими" className="td text-right tabular"><Profit offer={o} /></td>
                  <td data-label="Залишок там" className="td text-right tabular">{o.currentQuantity ?? '—'}</td>
                  <td className="td end text-right">{canEdit && <button className="btn-ghost max-md:border max-md:border-slate-200 py-1 text-xs" onClick={() => setOffer(o)}>Налаштувати</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {p.storefronts.length > 0 && <Storefronts key={`s-${p.id}`} product={p} canEdit={canEdit} />}
      <div className="card">
        <div className="border-b border-slate-100 px-5 py-3 font-medium">Рух товару</div>
        {!p.movements.length ? <div className="px-5 py-4 text-sm text-slate-500">Ще нічого не було.</div> : (
          <table className="rows w-full">
            <thead className="bg-slate-50/60"><tr><th className="th">Коли</th><th className="th">Що</th><th className="th text-right">Склад</th><th className="th text-right">Резерв</th></tr></thead>
            <tbody>
              {p.movements.map((m) => (
                <tr key={m.id} className="border-t border-slate-100">
                  <td className="td text-sm text-slate-500">{fmtDate(m.createdAt)}</td>
                  <td className="td full text-sm max-md:order-first">{m.orderId ? <Link className="text-brand-700 hover:underline" to={`/orders/${m.orderId}`}>{MOVEMENT[m.reason] ?? m.reason}</Link> : (MOVEMENT[m.reason] ?? m.reason)}{m.note && <span className="text-slate-500"> · {m.note}</span>}</td>
                  <td data-label="Склад" className="td text-right tabular">{signed(m.deltaOnHand)}</td>
                  <td data-label="Резерв" className="td text-right tabular">{signed(m.deltaReserved)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && <EditProduct product={p} onClose={() => setEditing(false)} />}
      {offer && <OfferDialog offer={offer} onClose={() => setOffer(null)} />}
    </>
  );
}

/** Where the product goes on Rozetka: by its category, unless it has its own exception. */
function ProductCategory({ product: p, canEdit }: { product: ProductDetail; canEdit: boolean }) {
  const [picking, setPicking] = useState(false);
  const categories = useCategories();
  const own = p.rozetkaCategoryId ? { id: p.rozetkaCategoryId, name: p.rozetkaCategoryName } : null;
  const inherited = p.category?.rozetkaId ? { id: p.category.rozetkaId, name: p.category.rozetkaName } : null;
  const target = own ?? inherited;
  const misplaced = target && p.storefronts.find((s) => s.shop.marketplace === 'ROZETKA' && s.content?.categoryId && s.content.categoryId !== target.id);
  return (
    <div className="card mb-5 grid gap-4 px-5 py-4 text-sm sm:grid-cols-2">
      <div><div className="text-xs text-slate-500">Категорія</div>{p.category ? <Link className="hover:text-brand-700 hover:underline" to={`/products?category=${p.category.id}`}>{p.category.name}</Link> : <span className="text-slate-400">не вказано</span>}</div>
      <div>
        <div className="text-xs text-slate-500">На Rozetka{own && ' · виняток для цього товару'}</div>
        <div className="break-words">{target ? rozetkaLabel(target) : <span className="text-amber-700">категорію не обрано</span>}</div>
        {misplaced && <div className="mt-1 text-xs text-amber-700">Зараз на Rozetka стоїть в іншій: {misplaced.content!.category}</div>}
        {canEdit && <button className="mt-1 text-xs text-brand-700 hover:underline" onClick={() => setPicking(true)}>{own ? 'Змінити виняток' : 'Інша категорія для цього товару'}</button>}
      </div>
      {picking && <RozetkaPicker title="Категорія Rozetka для цього товару" current={own} canSearch={categories.data?.canSearchRozetka ?? false} save={(rozetkaCategory) => api(`/products/${p.id}`, { method: 'PATCH', body: { rozetkaCategory } })} onClose={() => setPicking(false)} />}
    </div>
  );
}

const Stat = ({ label, value, hint }: { label: string; value: string; hint?: string }) => (
  <div className="card p-4"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-lg font-semibold tabular">{value}</div>{hint && <div className="text-xs text-slate-500">{hint}</div>}</div>
);

function useSaved(onClose: () => void) {
  const qc = useQueryClient();
  const toast = useToast();
  return () => {
    for (const key of ['products', 'pricing', 'listings', 'categories']) void qc.invalidateQueries({ queryKey: [key] });
    toast('Збережено');
    onClose();
  };
}

function EditProduct({ product: p, onClose }: { product: ProductDetail; onClose: () => void }) {
  const [f, setF] = useState({ name: p.name, sku: p.sku, price: String(p.price / 100), cost: String(p.cost / 100), description: p.description ?? '', categoryId: p.category?.id ?? '' });
  const categories = useCategories();
  const onSuccess = useSaved(onClose);
  const m = useMutation({ mutationFn: () => api(`/products/${p.id}`, { method: 'PATCH', body: { name: f.name, sku: f.sku, price: parseMoney(f.price), cost: parseMoney(f.cost), description: f.description.trim(), categoryId: f.categoryId || null } }), onSuccess });
  return (
    <Modal open onClose={onClose} title="Товар" footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={!f.name.trim() || !f.sku.trim() || m.isPending} onClick={() => m.mutate()}>Зберегти</button></>}>
      <div className="space-y-3">
        <Field label="Назва"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Артикул (SKU)"><input className="input" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ціна, ₴"><input className="input" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          <Field label="Собівартість, ₴"><input className="input" inputMode="decimal" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} /></Field>
        </div>
        <Field label="Категорія">
          <select className="input" value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
            <option value="">Без категорії</option>
            {categories.data?.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Опис" hint="Основний опис у CRM. На маркетплейси він поки не відправляється."><textarea className="input min-h-32" maxLength={50_000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <ErrorNote error={m.error} />
      </div>
    </Modal>
  );
}

function OfferDialog({ offer: o, onClose }: { offer: Offer; onClose: () => void }) {
  const presets = useQuery({ queryKey: ['pricing', 'presets'], queryFn: () => api<PricePreset[]>('/pricing/presets') });
  const [packSize, setPackSize] = useState(String(o.packSize));
  const [presetId, setPresetId] = useState(o.preset && !o.preset.inherited ? o.preset.id : '');
  const [manual, setManual] = useState(o.manualPrice === null ? '' : String(o.manualPrice / 100));
  const onSuccess = useSaved(onClose);
  const m = useMutation({
    mutationFn: () => api(`/listings/${o.listingId}`, { method: 'PATCH', body: { packSize: Math.max(1, Math.round(Number(packSize) || 1)), presetId: presetId || null, manualPrice: manual.trim() ? parseMoney(manual) : null } }),
    onSuccess,
  });
  return (
    <Modal open onClose={onClose} title="Налаштування оголошення" footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={m.isPending} onClick={() => m.mutate()}>Зберегти</button></>}>
      <div className="space-y-3">
        <div className="text-sm text-slate-600">{o.title}</div>
        <Field label="Скільки штук товару в одному продажу" hint="Набір із 3 шт: вкажіть 3, і склад спишеться правильно"><input className="input" inputMode="numeric" value={packSize} onChange={(e) => setPackSize(e.target.value)} /></Field>
        <Field label="Пресет">
          <select className="input" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
            <option value="">Як у магазину</option>
            {presets.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Ручна ціна, ₴" hint="Якщо вказати, пресет для ціни не діє"><input className="input" inputMode="decimal" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="за пресетом" /></Field>
        <p className="text-xs text-slate-500">Це налаштування в CRM. На маркетплейс ціна піде, коли ви відправите її на сторінці «Ціни».</p>
        <ErrorNote error={m.error} />
      </div>
    </Modal>
  );
}
