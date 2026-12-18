import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Boxes, Link2, PackagePlus, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Categories, useCategories } from '../components/Categories';
import { LinkSuggestions } from '../components/LinkSuggestions';
import { Empty, ErrorNote, Field, Loading, MarketplaceBadge, Modal, PageHeader, Pagination, useToast } from '../components/ui';
import { Hint } from '../components/Hint';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMoney, hasRole, parseMoney } from '../lib/format';
import type { Listing, Page, Product } from '../lib/types';

const TABS = [
  { id: 'catalog', label: 'Каталог' },
  { id: 'categories', label: 'Категорії' },
  { id: 'listings', label: 'На маркетплейсах' },
  { id: 'match', label: 'Зв\'язати товари' },
] as const;

export function ProductsPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.id === params.get('tab'))?.id ?? 'catalog';
  return (
    <>
      <PageHeader title="Товари і склад" />
      <div className="mb-4 flex gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] border-b border-slate-200 max-md:-mx-4 max-md:px-4">
        {TABS.map(({ id: t, label }) => (
          <button
            key={t}
            onClick={() => setParams(t === 'catalog' ? {} : { tab: t })}
            className={clsx('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap', tab === t ? 'border-brand-700 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'catalog' ? <Catalog /> : tab === 'categories' ? <Categories /> : tab === 'listings' ? <Listings /> : <LinkSuggestions />}
    </>
  );
}

function Catalog() {
  const { role } = useAuth();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? '';
  const categories = useCategories();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [stock, setStock] = useState(params.get('stock') ?? 'all');
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const list = useQuery({
    queryKey: ['products', q, stock, category, archived, page],
    queryFn: () => api<Page<Product>>('/products', { query: { q, stock, category: category || undefined, archived, page, pageSize: 50 } }),
    placeholderData: keepPreviousData,
  });
  const canEdit = hasRole(role, 'MANAGER');
  const canPick = canEdit;
  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        <input className="input sm:w-72" placeholder="Назва або артикул…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="input sm:w-44" value={stock} onChange={(e) => { setStock(e.target.value); setPage(1); }} aria-label="Залишок">
          <option value="all">Усі залишки</option>
          <option value="low">Закінчуються (≤3)</option>
          <option value="out">Немає в наявності</option>
        </select>
        {categories.data && categories.data.items.length > 0 && (
          <select className="input sm:w-52" value={category} onChange={(e) => { setParams(e.target.value ? { category: e.target.value } : {}); setPage(1); setSelected(new Set()); }} aria-label="Категорія">
            <option value="">Усі категорії</option>
            <option value="none">Без категорії ({categories.data.uncategorized})</option>
            {categories.data.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={archived} onChange={(e) => { setArchived(e.target.checked); setPage(1); setSelected(new Set()); }} /> Архів</label>
        <div className="flex-1" />
        {canEdit && <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" /> Товар</button>}
      </div>
      {selected.size > 0 && <ProductBulk ids={[...selected]} archived={archived} onDone={() => setSelected(new Set())} />}
      {list.isPending ? (
        <Loading />
      ) : !list.data?.items.length && (q || category || stock !== 'all' || archived) ? (
        <Empty icon={<Boxes className="size-8" />} title="Нічого не знайдено" />
      ) : !list.data?.items.length ? (
        <Empty icon={<Boxes className="size-8" />} title="Каталог порожній" hint="Додайте товари з артикулами: товари з маркетплейсів з таким самим артикулом прив'яжуться автоматично, і склад почне резервуватися під замовлення." />
      ) : (
        <table className="rows w-full">
          <thead className="bg-slate-50/60">
            <tr>
              {canPick && <th className="th keep w-8"><label className="flex items-center gap-2"><input type="checkbox" aria-label="Обрати всі на сторінці" checked={list.data.items.every((p) => selected.has(p.id))} onChange={(e) => setSelected(new Set(e.target.checked ? list.data!.items.map((p) => p.id) : []))} /><span className="md:hidden">Обрати всі</span></label></th>}
              <th className="th">Товар</th><th className="th text-right">Ціна</th><th className="th text-right">Собівартість</th>
              <th className="th text-right"><Hint text="Скільки штук фізично лежить у вас">На складі</Hint></th><th className="th text-right"><Hint text="Уже замовлено, але ще не відправлено">Резерв</Hint></th><th className="th text-right"><Hint text="Скільки ще можна продати: на складі мінус резерв">Доступно</Hint></th><th className="th" />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((p) => (
              <tr key={p.id} className="border-t border-slate-100">
                {canPick && <td className="td"><input type="checkbox" aria-label={`Обрати ${p.name}`} checked={selected.has(p.id)} onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n; })} /></td>}
                <td className={clsx('td', canPick ? 'lead' : 'full')}><Link to={`/products/${p.id}`} className="font-medium hover:text-brand-700 hover:underline">{p.name}</Link><div className="text-xs text-slate-500">{p.sku}{p.group && ` · ${p.group.axes.map((a) => p.options?.[a]).join(', ')}`} · {p._count?.listings ?? 0} на маркетплейсах{p.category && ` · ${p.category.name}`}</div></td>
                <td data-label="Ціна" className="td text-right tabular">{fmtMoney(p.price)}</td>
                <td data-label="Собівартість" className="td text-right tabular text-slate-500">{fmtMoney(p.cost)}</td>
                <td data-label="На складі" className="td text-right tabular">{p.stockOnHand}</td>
                <td data-label="Резерв" className="td text-right tabular text-slate-500">{p.stockReserved}</td>
                <td data-label="Доступно" className={clsx('td text-right font-semibold tabular', p.available <= 0 ? 'text-red-600' : p.available <= 3 ? 'text-amber-700' : '')}>{p.available}</td>
                <td className="td end text-right">{canEdit && <Hint text="Змінити, скільки штук лежить на складі: прийшов товар, списали брак або перерахували"><button className="btn-ghost max-md:border max-md:border-slate-200 py-1 text-xs" onClick={() => setAdjusting(p)}>Залишок</button></Hint>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.data && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      <CreateProduct open={creating} onClose={() => setCreating(false)} />
      <AdjustStock product={adjusting} onClose={() => setAdjusting(null)} />
    </div>
  );
}

/** One change for every picked product: category, purchase cost, count on the shelf, archive. */
function ProductBulk({ ids, archived, onDone }: { ids: string[]; archived: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const categories = useCategories();
  const [asking, setAsking] = useState<'cost' | 'stock' | null>(null);
  const [value, setValue] = useState('');
  const done = (text: string) => {
    for (const key of ['products', 'categories', 'dashboard']) void qc.invalidateQueries({ queryKey: [key] });
    toast(text);
    setAsking(null);
    setValue('');
    onDone();
  };
  const assign = useMutation({
    mutationFn: (categoryId: string | null) => api<{ assigned: number }>('/categories/assign', { method: 'POST', body: { productIds: ids, categoryId } }),
    onSuccess: (r) => done(`Змінено товарів: ${r.assigned}`),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const bulk = useMutation({
    mutationFn: (change: { kind: 'cost' | 'stock'; value: number } | { kind: 'archive'; value: boolean }) => api<{ changed: number }>('/products/bulk', { method: 'POST', body: { ids, change } }),
    onSuccess: (r) => done(`Змінено товарів: ${r.changed}`),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const parsed = asking === 'cost' ? parseMoney(value) : /^\d{1,6}$/.test(value.trim()) ? Number(value.trim()) : null;
  const busy = assign.isPending || bulk.isPending;
  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-slate-100 bg-brand-50 px-3 py-2 text-sm">
      <span>Обрано: {ids.length}</span>
      {!archived && categories.data && categories.data.items.length > 0 && (
        <select className="input sm:w-56" value="" disabled={busy} aria-label="Перенести в категорію" onChange={(e) => assign.mutate(e.target.value === 'none' ? null : e.target.value)}>
          <option value="" disabled>Перенести в категорію…</option>
          {categories.data.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value="none">Без категорії</option>
        </select>
      )}
      {!archived && <button className="btn-secondary py-1.5" disabled={busy} onClick={() => { setAsking('cost'); setValue(''); }}>Собівартість</button>}
      {!archived && <button className="btn-secondary py-1.5" disabled={busy} onClick={() => { setAsking('stock'); setValue(''); }}>Залишок</button>}
      <button className="btn-secondary py-1.5" disabled={busy} onClick={() => (archived || confirm(`Прибрати в архів ${ids.length} товарів? Їх можна буде повернути.`)) && bulk.mutate({ kind: 'archive', value: !archived })}>{archived ? 'Повернути з архіву' : 'В архів'}</button>
      <button className="btn-ghost" onClick={onDone}>Скасувати</button>
      <Modal
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={asking === 'cost' ? 'Собівартість для обраних' : 'Залишок на складі для обраних'}
        footer={<><button className="btn-secondary" onClick={() => setAsking(null)}>Скасувати</button><button className="btn-primary" disabled={parsed === null || bulk.isPending} onClick={() => parsed !== null && asking && bulk.mutate({ kind: asking, value: parsed })}>Зберегти для {ids.length}</button></>}
      >
        <Field label={asking === 'cost' ? 'Скільки коштує вам одна штука, грн' : 'Скільки штук лежить на складі'} hint={asking === 'stock' ? 'У кожного товару стане саме стільки. Зміна запишеться в історію складу.' : 'Однакова для всіх обраних. Потрібна, щоб бачити прибуток і продажі в мінус.'}>
          <input className="input" inputMode="decimal" autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && parsed !== null && asking && bulk.mutate({ kind: asking, value: parsed })} />
        </Field>
      </Modal>
    </div>
  );
}

function CreateProduct({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ sku: '', name: '', price: '', cost: '', stockOnHand: '0' });
  const m = useMutation({
    mutationFn: () => api('/products', { method: 'POST', body: { sku: f.sku, name: f.name, price: parseMoney(f.price), cost: parseMoney(f.cost), stockOnHand: Number(f.stockOnHand) || 0 } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['products'] });
      toast('Товар додано');
      setF({ sku: '', name: '', price: '', cost: '', stockOnHand: '0' });
      onClose();
    },
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <Modal open={open} onClose={onClose} title="Новий товар" footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={!f.sku || !f.name || m.isPending} onClick={() => m.mutate()}>Додати</button></>}>
      <div className="space-y-3">
        <Field label="Артикул (SKU)" hint="З однаковим артикулом зв'яжеться сам, для різних є вкладка «Зв'язати товари»"><input className="input" value={f.sku} onChange={set('sku')} /></Field>
        <Field label="Назва"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Ціна, ₴"><input className="input" inputMode="decimal" value={f.price} onChange={set('price')} /></Field>
          <Field label="Собівартість, ₴"><input className="input" inputMode="decimal" value={f.cost} onChange={set('cost')} /></Field>
          <Field label="Залишок, шт"><input className="input" inputMode="numeric" value={f.stockOnHand} onChange={set('stockOnHand')} /></Field>
        </div>
        <ErrorNote error={m.error} />
      </div>
    </Modal>
  );
}

function AdjustStock({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState<'RECEIPT' | 'MANUAL_ADJUSTMENT'>('RECEIPT');
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/products/${product!.id}/stock`, { method: 'POST', body: { delta: Number(delta), reason, note: note || undefined } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['products'] });
      toast('Залишок оновлено');
      setDelta('');
      setNote('');
      onClose();
    },
  });
  return (
    <Modal open={Boolean(product)} onClose={onClose} title={`Залишок: ${product?.name ?? ''}`} footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={!Number(delta) || m.isPending} onClick={() => m.mutate()}>Зберегти</button></>}>
      <div className="space-y-3">
        <div className="text-sm text-slate-600">Зараз на складі: <b>{product?.stockOnHand}</b>, у резерві: <b>{product?.stockReserved}</b></div>
        <Field label="Операція">
          <select className="input" value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
            <option value="RECEIPT">Надходження товару</option>
            <option value="MANUAL_ADJUSTMENT">Коригування (інвентаризація)</option>
          </select>
        </Field>
        <Field label="Зміна, шт" hint="Від'ємне число зменшує залишок"><input className="input" inputMode="numeric" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="+10 або -2" /></Field>
        <Field label="Коментар"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <ErrorNote error={m.error} />
      </div>
    </Modal>
  );
}

function Listings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { role } = useAuth();
  const [params] = useSearchParams();
  const [unlinked, setUnlinked] = useState(params.get('unlinked') === '1');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [linking, setLinking] = useState<Listing | null>(null);
  const list = useQuery({
    queryKey: ['listings', unlinked, q, page],
    queryFn: () => api<Page<Listing>>('/listings', { query: { unlinked: unlinked || undefined, q, page, pageSize: 50 } }),
    placeholderData: keepPreviousData,
  });
  const canEdit = hasRole(role, 'MANAGER');
  const refresh = () => { for (const key of ['listings', 'products', 'pricing']) void qc.invalidateQueries({ queryKey: [key] }); };
  const toCatalog = useMutation({
    mutationFn: () => api<{ created: number; skipped: { reason: string }[] }>('/listings/to-catalog', { method: 'POST', body: { listingIds: [...picked] } }),
    onSuccess: (r) => {
      if (r.created) toast(`Додано в каталог: ${r.created}. Вкажіть собівартість, щоб бачити прибуток.`);
      if (r.skipped.length) toast(`Пропущено: ${r.skipped.length}. ${r.skipped[0]!.reason}`, 'error');
      setPicked(new Set());
      refresh();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const free = list.data?.items.filter((l) => !l.product) ?? [];
  const allPicked = free.length > 0 && free.every((l) => picked.has(l.id));
  const unlink = useMutation({
    mutationFn: (listingId: string) => api('/listings/link', { method: 'POST', body: { items: [{ listingId, productId: null }] } }),
    onSuccess: refresh,
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-3">
        <input className="input sm:w-72" placeholder="Назва або артикул…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={unlinked} onChange={(e) => { setUnlinked(e.target.checked); setPage(1); }} /> Тільки не пов'язані з каталогом</label>
        <div className="flex-1" />
        {canEdit && picked.size > 0 && <Hint dot text="Створить у CRM товари з вибраних оголошень і одразу прив'яже їх. На маркетплейсі нічого не зміниться."><button className="btn-primary" disabled={toCatalog.isPending} onClick={() => toCatalog.mutate()}><PackagePlus className="size-4" /> Створити товари в каталозі ({picked.size})</button></Hint>}
      </div>
      {list.isPending ? (
        <Loading />
      ) : !list.data?.items.length ? (
        <Empty title="Немає товарів з маркетплейсів" hint="Вони підтягуються під час синхронізації магазинів." />
      ) : (
        <table className="rows w-full">
          <thead className="bg-slate-50/60"><tr>{canEdit && <th className="th keep w-8"><label><input type="checkbox" aria-label="Вибрати всі не пов'язані" disabled={!free.length} checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(free.map((l) => l.id)))} /><span className="md:hidden">Вибрати всі</span></label></th>}<th className="th">Товар на маркетплейсі</th><th className="th">Магазин</th><th className="th text-right">Ціна</th><th className="th">Каталог</th></tr></thead>
          <tbody>
            {list.data.items.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                {canEdit && <td className="td"><input type="checkbox" aria-label={`Вибрати ${l.title}`} disabled={Boolean(l.product)} checked={picked.has(l.id)} onChange={() => setPicked((x) => { const n = new Set(x); if (!n.delete(l.id)) n.add(l.id); return n; })} /></td>}
                <td className="td lead"><div className="font-medium">{l.title}</div><div className="text-xs text-slate-500">{l.externalSku ?? 'без артикула'} · {l.status}</div></td>
                <td className="td"><MarketplaceBadge marketplace={l.shop.marketplace} name={l.shop.name} /></td>
                <td className="td text-right tabular">{fmtMoney(l.price)}</td>
                <td className="td">
                  {l.product ? (
                    <span className="text-sm"><Link className="hover:underline" to={`/products/${l.product.id}`}>{l.product.sku}</Link>{l.packSize > 1 && <span className="text-slate-500"> × {l.packSize} шт</span>} {hasRole(role, 'MANAGER') && <Hint text="Роз'єднати оголошення й товар: CRM більше не рахуватиме для нього ціну й склад. Нічого не видаляє."><button className="btn-ghost ml-1 px-1 py-0 text-xs" onClick={() => unlink.mutate(l.id)}>відв'язати</button></Hint>}</span>
                  ) : hasRole(role, 'MANAGER') ? (
                    <Hint text="Показати CRM, який це товар із вашого каталогу. Тоді склад буде спільний для Prom і Rozetka, а CRM порахує прибуток."><button className="btn-secondary py-1 text-xs" onClick={() => setLinking(l)}><Link2 className="size-3.5" /> Прив'язати</button></Hint>
                  ) : (
                    <span className="text-xs text-slate-400">не пов'язано</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {list.data && <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
      <LinkDialog listing={linking} onClose={() => setLinking(null)} />
    </div>
  );
}

function LinkDialog({ listing, onClose }: { listing: Listing | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [pack, setPack] = useState('1');
  const products = useQuery({ queryKey: ['products', 'pick', q], queryFn: () => api<Page<Product>>('/products', { query: { q, pageSize: 20 } }), enabled: Boolean(listing) });
  const m = useMutation({
    mutationFn: (productId: string) => api('/listings/link', { method: 'POST', body: { items: [{ listingId: listing!.id, productId, packSize: Math.max(1, Math.round(Number(pack) || 1)) }] } }),
    onSuccess: () => {
      for (const key of ['listings', 'products', 'pricing']) void qc.invalidateQueries({ queryKey: [key] });
      setPack('1');
      onClose();
    },
  });
  return (
    <Modal open={Boolean(listing)} onClose={onClose} title="Прив'язати до товару з каталогу">
      <div className="mb-2 text-sm text-slate-600">{listing?.title}</div>
      <label className="mb-2 flex items-center gap-2 text-sm text-slate-600">В одному продажу <input className="input w-20" type="number" min={1} max={1000} value={pack} onChange={(e) => setPack(e.target.value)} /> шт товару</label>
      <input className="input mb-2" autoFocus placeholder="Пошук у каталозі…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {products.data?.items.map((p) => (
          <button key={p.id} className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => m.mutate(p.id)}>
            <span>{p.name}</span><span className="text-slate-500">{p.sku}</span>
          </button>
        ))}
        {products.data?.items.length === 0 && <div className="px-3 py-4 text-sm text-slate-500">Нічого не знайдено</div>}
      </div>
      <ErrorNote error={m.error} />
    </Modal>
  );
}
