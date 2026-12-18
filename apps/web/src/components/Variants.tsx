import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../lib/api';
import { fmtMoney } from '../lib/format';
import type { Page, Product, ProductDetail } from '../lib/types';
import { ErrorNote, Field, Modal, useToast } from './ui';

/** Sizes and colours of the product; every one has its own stock and SKU. */
export function Variants({ product: p, canEdit }: { product: ProductDetail; canEdit: boolean }) {
  const [editing, setEditing] = useState(false);
  const g = p.group;
  if (!g && !canEdit) return null;
  return (
    <div className="card mb-5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
        <div>
          <div className="font-medium">Варіанти{g && <span className="font-normal text-slate-500"> · {g.name}</span>}</div>
          {!g && <div className="text-xs text-slate-500">{p.groupSuggestion.length ? `На маркетплейсі цей товар уже об'єднано з іншими: ${p.groupSuggestion.length}` : 'Якщо товар має розміри чи кольори, об\'єднайте їх. Залишок у кожного буде свій.'}</div>}
        </div>
        {canEdit && <button className={g || !p.groupSuggestion.length ? 'btn-secondary' : 'btn-primary'} onClick={() => setEditing(true)}>{g ? 'Змінити' : p.groupSuggestion.length ? 'Об\'єднати' : 'Додати варіанти'}</button>}
      </div>
      {g && (
        <table className="rows w-full border-t border-slate-100">
          <thead className="bg-slate-50/60"><tr>{g.axes.map((a) => <th key={a} className="th">{a}</th>)}<th className="th">Артикул</th><th className="th text-right">Ціна</th><th className="th text-right">Доступно</th></tr></thead>
          <tbody>
            {g.variants.map((v) => (
              <tr key={v.id} className={clsx('border-t border-slate-100', v.id === p.id && 'bg-brand-50/60')}>
                {g.axes.map((a, i) => <td key={a} data-label={i ? a : undefined} className={clsx('td', !i && 'full')}>{i === 0 ? (v.id === p.id ? <span className="font-semibold">{v.options[a]} <span className="text-xs font-normal text-slate-500">(цей)</span></span> : <Link className="font-medium hover:text-brand-700 hover:underline" to={`/products/${v.id}`}>{v.options[a]}</Link>) : v.options[a]}</td>)}
                <td data-label="Артикул" className="td text-slate-500">{v.sku}</td>
                <td data-label="Ціна" className="td text-right tabular">{fmtMoney(v.price, true)}</td>
                <td data-label="Доступно" className={clsx('td text-right font-semibold tabular', v.available <= 0 ? 'text-red-600' : v.available <= 3 && 'text-amber-700')}>{v.available}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <VariantsDialog product={p} onClose={() => setEditing(false)} />}
    </div>
  );
}

type Draft = { key: string; productId?: string; name?: string; sku: string; stock: string; values: string[] };
const MAX_AXES = 3;
let seq = 0;

/** "Шкарпетки 39–42" and "Шкарпетки 43–46" → "Шкарпетки" plus the sizes. Null when the names do not share a beginning. */
function splitNames(names: string[]): { name: string; values: string[] } | null {
  const words = names.map((n) => n.trim().split(/\s+/));
  let same = 0;
  while (words.every((w) => w.length > same + 1 && w[same] === words[0]![same])) same++;
  return names.length > 1 && same ? { name: words[0]!.slice(0, same).join(' '), values: words.map((w) => w.slice(same).join(' ')) } : null;
}

function VariantsDialog({ product: p, onClose }: { product: ProductDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const g = p.group;
  const existing = (x: { id: string; sku: string; name: string }, values: string[]): Draft => ({ key: x.id, productId: x.id, sku: x.sku, name: x.name, stock: '', values });
  const [guess] = useState(() => splitNames([p, ...p.groupSuggestion].map((x) => x.name)));
  const [name, setName] = useState(g?.name ?? guess?.name ?? p.name);
  const [axes, setAxes] = useState(g?.axes ?? ['Розмір']);
  const [rows, setRows] = useState<Draft[]>(() => (g ? g.variants.map((v) => existing(v, g.axes.map((a) => v.options[a] ?? ''))) : [p, ...p.groupSuggestion].map((x, i) => existing(x, [guess?.values[i] ?? '']))));
  const [search, setSearch] = useState('');
  const found = useQuery({ queryKey: ['products', 'variant-search', search], queryFn: () => api<Page<Product>>('/products', { query: { q: search, pageSize: 8 } }), enabled: search.trim().length > 1 });
  const candidates = (found.data?.items ?? []).filter((x) => !rows.some((r) => r.productId === x.id));
  const done = (text: string) => () => {
    for (const key of ['products', 'pricing', 'listings']) void qc.invalidateQueries({ queryKey: [key] });
    toast(text);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const names = axes.map((a) => a.trim());
      const variants = rows.map((r) => {
        const options = Object.fromEntries(names.map((a, i) => [a, (r.values[i] ?? '').trim()]));
        return r.productId ? { productId: r.productId, options } : { sku: r.sku.trim(), options, stockOnHand: Math.max(0, Math.round(Number(r.stock) || 0)) };
      });
      return api(`/products/${p.id}/variants`, { method: 'PUT', body: { name, axes: names, variants } });
    },
    onSuccess: done('Варіанти збережено'),
  });
  const remove = useMutation({ mutationFn: () => api(`/products/${p.id}/variants`, { method: 'DELETE' }), onSuccess: done('Тепер це окремі товари') });
  const patch = (key: string, change: Partial<Draft>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const ready = name.trim() && axes.every((a) => a.trim()) && rows.length > 1 && rows.every((r) => r.sku.trim() && axes.every((_, i) => r.values[i]?.trim()));
  return (
    <Modal open wide onClose={onClose} title="Варіанти товару" footer={<>{g && <button className="btn-ghost mr-auto text-red-600" disabled={remove.isPending} onClick={() => remove.mutate()}>Роз'єднати</button>}<button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>Зберегти</button></>}>
      <div className="space-y-4">
        <Field label="Спільна назва"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div>
          <div className="mb-1 text-sm font-medium text-slate-700">Чим відрізняються</div>
          <div className="flex flex-wrap items-center gap-2">
            {axes.map((a, i) => (
              <span key={i} className="flex items-center gap-1">
                <input className="input w-36" aria-label={`Ознака ${i + 1}`} value={a} onChange={(e) => setAxes(axes.map((x, n) => (n === i ? e.target.value : x)))} placeholder="Колір" />
                {axes.length > 1 && <button className="btn-ghost px-1.5" aria-label={`Прибрати ознаку ${a}`} onClick={() => { setAxes(axes.filter((_, n) => n !== i)); setRows(rows.map((r) => ({ ...r, values: r.values.filter((_, n) => n !== i) }))); }}><X className="size-4" /></button>}
              </span>
            ))}
            {axes.length < MAX_AXES && <button className="btn-ghost text-sm" onClick={() => { setAxes([...axes, axes.includes('Колір') ? '' : 'Колір']); setRows(rows.map((r) => ({ ...r, values: [...axes.map((_, i) => r.values[i] ?? ''), ''] }))); }}><Plus className="size-4" /> Ознака</button>}
          </div>
        </div>
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-wrap items-center gap-2 p-3">
              {r.productId ? (
                <div className="min-w-0 flex-1 basis-48"><div className="text-sm font-medium break-words">{r.name}</div><div className="text-xs text-slate-500">{r.sku}</div></div>
              ) : (
                <div className="flex min-w-0 flex-1 basis-48 gap-2"><input className="input min-w-0 flex-1" aria-label="Артикул нового варіанта" placeholder="Новий артикул" value={r.sku} onChange={(e) => patch(r.key, { sku: e.target.value })} /><input className="input w-20" inputMode="numeric" aria-label="Залишок нового варіанта" placeholder="шт" value={r.stock} onChange={(e) => patch(r.key, { stock: e.target.value })} /></div>
              )}
              {axes.map((a, i) => <input key={i} className="input w-28" aria-label={`${a || 'Ознака'}: ${r.name ?? 'новий варіант'}`} placeholder={a} value={r.values[i] ?? ''} onChange={(e) => patch(r.key, { values: axes.map((_, n) => (n === i ? e.target.value : (r.values[n] ?? ''))) })} />)}
              <button className={clsx('btn-ghost px-1.5', r.productId === p.id && 'invisible')} aria-label="Прибрати з варіантів" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}><X className="size-4" /></button>
            </li>
          ))}
        </ul>
        <div className="space-y-2">
          <button className="btn-secondary" onClick={() => setRows([...rows, { key: `new-${seq++}`, sku: '', stock: '', values: axes.map(() => '') }])}><Plus className="size-4" /> Новий варіант</button>
          <Field label="Або додайте товар, який уже є в каталозі"><input className="input" placeholder="Назва або артикул…" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          {candidates.length > 0 && <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">{candidates.map((x) => <li key={x.id}><button className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => { setRows([...rows, existing(x, axes.map(() => ''))]); setSearch(''); }}>{x.name} <span className="text-xs text-slate-500">{x.sku}</span></button></li>)}</ul>}
        </div>
        <p className="text-xs text-slate-500">Новий варіант бере ціну, собівартість і опис цього товару. Прибраний варіант не видаляється, а стає окремим товаром. На маркетплейсах нічого не зміниться.</p>
        <ErrorNote error={save.error ?? remove.error} />
      </div>
    </Modal>
  );
}
