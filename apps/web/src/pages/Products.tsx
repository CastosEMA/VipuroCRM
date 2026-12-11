import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Boxes, Link2, Plus } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Empty, ErrorNote, Field, Loading, MarketplaceBadge, Modal, PageHeader, Pagination, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMoney, hasRole } from '../lib/format';
import type { Listing, Page, Product } from '../lib/types';

export function ProductsPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'listings' ? 'listings' : 'catalog';
  return (
    <>
      <PageHeader title="Товари і склад" />
      <div className="mb-4 flex gap-1 border-b border-slate-200">
        {(['catalog', 'listings'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setParams(t === 'catalog' ? {} : { tab: t })}
            className={clsx('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === t ? 'border-brand-700 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}
          >
            {t === 'catalog' ? 'Каталог і залишки' : 'Товари на маркетплейсах'}
          </button>
        ))}
      </div>
      {tab === 'catalog' ? <Catalog /> : <Listings />}
    </>
  );
}

function Catalog() {
  const { role } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const [stock, setStock] = useState(params.get('stock') ?? 'all');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const list = useQuery({
    queryKey: ['products', q, stock, page],
    queryFn: () => api<Page<Product>>('/products', { query: { q, stock, page, pageSize: 50 } }),
    placeholderData: keepPreviousData,
  });
  const canEdit = hasRole(role, 'MANAGER');
  return (
    <div className="card">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-3">
        <input className="input w-72" placeholder="Назва або артикул…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="input w-44" value={stock} onChange={(e) => { setStock(e.target.value); setPage(1); }} aria-label="Залишок">
          <option value="all">Усі залишки</option>
          <option value="low">Закінчуються (≤3)</option>
          <option value="out">Немає в наявності</option>
        </select>
        <div className="flex-1" />
        {canEdit && <button className="btn-primary" onClick={() => setCreating(true)}><Plus className="size-4" /> Товар</button>}
      </div>
      {list.isPending ? (
        <Loading />
      ) : !list.data?.items.length ? (
        <Empty icon={<Boxes className="size-8" />} title="Каталог порожній" hint="Додайте товари з артикулами: товари з маркетплейсів з таким самим артикулом прив'яжуться автоматично, і склад почне резервуватися під замовлення." />
      ) : (
        <table className="w-full">
          <thead className="bg-slate-50/60">
            <tr>
              <th className="th">Товар</th><th className="th text-right">Ціна</th><th className="th text-right">Собівартість</th>
              <th className="th text-right">На складі</th><th className="th text-right">Резерв</th><th className="th text-right">Доступно</th><th className="th" />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((p) => (
              <tr key={p.id} className="border-t border-slate-100">
                <td className="td"><div className="font-medium">{p.name}</div><div className="text-xs text-slate-500">{p.sku} · {p._count?.listings ?? 0} на маркетплейсах</div></td>
                <td className="td text-right tabular">{fmtMoney(p.price)}</td>
                <td className="td text-right tabular text-slate-500">{fmtMoney(p.cost)}</td>
                <td className="td text-right tabular">{p.stockOnHand}</td>
                <td className="td text-right tabular text-slate-500">{p.stockReserved}</td>
                <td className={clsx('td text-right font-semibold tabular', p.available <= 0 ? 'text-red-600' : p.available <= 3 ? 'text-amber-700' : '')}>{p.available}</td>
                <td className="td text-right">{canEdit && <button className="btn-ghost py-1 text-xs" onClick={() => setAdjusting(p)}>Залишок</button>}</td>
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

const toMinor = (v: string) => Math.round(Number(v.replace(',', '.') || 0) * 100);

function CreateProduct({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({ sku: '', name: '', price: '', cost: '', stockOnHand: '0' });
  const m = useMutation({
    mutationFn: () => api('/products', { method: 'POST', body: { sku: f.sku, name: f.name, price: toMinor(f.price), cost: toMinor(f.cost), stockOnHand: Number(f.stockOnHand) || 0 } }),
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
        <Field label="Артикул (SKU)" hint="Має збігатися з артикулом на маркетплейсі для автоматичного зв'язку"><input className="input" value={f.sku} onChange={set('sku')} /></Field>
        <Field label="Назва"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <div className="grid grid-cols-3 gap-3">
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
  const [unlinked, setUnlinked] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [linking, setLinking] = useState<Listing | null>(null);
  const list = useQuery({
    queryKey: ['listings', unlinked, q, page],
    queryFn: () => api<Page<Listing>>('/listings', { query: { unlinked: unlinked || undefined, q, page, pageSize: 50 } }),
    placeholderData: keepPreviousData,
  });
  const unlink = useMutation({
    mutationFn: (listingId: string) => api('/listings/link', { method: 'POST', body: { listingId, productId: null } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['listings'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <div className="card">
      <div className="flex items-center gap-3 border-b border-slate-100 p-3">
        <input className="input w-72" placeholder="Назва або артикул…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={unlinked} onChange={(e) => { setUnlinked(e.target.checked); setPage(1); }} /> Тільки не пов'язані з каталогом</label>
      </div>
      {list.isPending ? (
        <Loading />
      ) : !list.data?.items.length ? (
        <Empty title="Немає товарів з маркетплейсів" hint="Вони підтягуються під час синхронізації магазинів." />
      ) : (
        <table className="w-full">
          <thead className="bg-slate-50/60"><tr><th className="th">Товар на маркетплейсі</th><th className="th">Магазин</th><th className="th text-right">Ціна</th><th className="th">Каталог</th></tr></thead>
          <tbody>
            {list.data.items.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                <td className="td"><div className="font-medium">{l.title}</div><div className="text-xs text-slate-500">{l.externalSku ?? 'без артикула'} · {l.status}</div></td>
                <td className="td"><MarketplaceBadge marketplace={l.shop.marketplace} name={l.shop.name} /></td>
                <td className="td text-right tabular">{fmtMoney(l.price)}</td>
                <td className="td">
                  {l.product ? (
                    <span className="text-sm">{l.product.sku} {hasRole(role, 'MANAGER') && <button className="btn-ghost ml-1 px-1 py-0 text-xs" onClick={() => unlink.mutate(l.id)}>відв'язати</button>}</span>
                  ) : hasRole(role, 'MANAGER') ? (
                    <button className="btn-secondary py-1 text-xs" onClick={() => setLinking(l)}><Link2 className="size-3.5" /> Прив'язати</button>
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
  const products = useQuery({ queryKey: ['products', 'pick', q], queryFn: () => api<Page<Product>>('/products', { query: { q, pageSize: 20 } }), enabled: Boolean(listing) });
  const m = useMutation({
    mutationFn: (productId: string) => api('/listings/link', { method: 'POST', body: { listingId: listing!.id, productId } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['listings'] });
      onClose();
    },
  });
  return (
    <Modal open={Boolean(listing)} onClose={onClose} title="Прив'язати до товару з каталогу">
      <div className="mb-2 text-sm text-slate-600">{listing?.title}</div>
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
