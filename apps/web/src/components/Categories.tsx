import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FolderTree, Pencil, Plus, Trash2, Wand2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Hint } from './Hint';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { hasRole } from '../lib/format';
import type { Categories as Data, Category, RozetkaCategory } from '../lib/types';
import { Badge, Empty, ErrorNote, Field, Loading, Modal, useToast } from './ui';

export const useCategories = () => useQuery({ queryKey: ['categories'], queryFn: () => api<Data>('/categories') });
export const rozetkaLabel = (c: { id: string; name: string | null }) => c.name ?? `категорія № ${c.id}`;

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    for (const key of ['categories', 'products']) void qc.invalidateQueries({ queryKey: [key] });
  };
}

/** The seller's categories and where each one goes on Prom and Rozetka. */
export function Categories() {
  const { role } = useAuth();
  const canEdit = hasRole(role, 'MANAGER');
  const toast = useToast();
  const refresh = useRefresh();
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [binding, setBinding] = useState<Category | null>(null);
  const q = useCategories();
  const fill = useMutation({
    mutationFn: () => api<{ created: number; assigned: number }>('/categories/import', { method: 'POST' }),
    onSuccess: (r) => {
      toast(r.assigned ? `Нових категорій: ${r.created}, товарів розкладено: ${r.assigned}` : 'На маркетплейсах немає категорій для решти товарів');
      refresh();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  const { items, uncategorized, canSearchRozetka } = q.data;
  const unbound = items.filter((c) => !c.rozetka).length;
  const fillButton = canEdit && uncategorized > 0 && <Hint dot text="Створить категорії з ваших груп на Prom і Rozetka та розкладе по них товари без категорії. На маркетплейсах нічого не зміниться."><button className={items.length ? 'btn-secondary' : 'btn-primary'} disabled={fill.isPending} onClick={() => fill.mutate()}><Wand2 className="size-4" /> Взяти з маркетплейсів</button></Hint>;
  return (
    <div className="card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-3">
        <p className="text-sm text-slate-600">
          {items.length > 0 && (unbound ? `Без категорії Rozetka: ${unbound} з ${items.length}. ` : 'Усі категорії прив\'язано до Rozetka. ')}
          {uncategorized > 0 && <Link className="text-brand-700 hover:underline" to="/products?category=none">Товарів без категорії: {uncategorized}</Link>}
        </p>
        <div className="flex flex-wrap gap-2">{items.length > 0 && fillButton}{canEdit && <button className={items.length ? 'btn-primary' : 'btn-secondary'} onClick={() => setEditing('new')}><Plus className="size-4" /> Категорія</button>}</div>
      </div>
      {!items.length ? (
        <Empty icon={<FolderTree className="size-8" />} title="Категорій ще немає" hint="CRM може створити їх з ваших груп на Prom і категорій у прайсі Rozetka та одразу розкласти товари." action={fillButton || undefined} />
      ) : (
        <table className="rows w-full">
          <thead className="bg-slate-50/60"><tr><th className="th">Ваша категорія</th><th className="th">Prom</th><th className="th">Rozetka</th><th className="th" /></tr></thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="border-t border-slate-100 align-top">
                <td className="td full"><div className="font-medium break-words">{c.name}</div><Link className="text-xs text-slate-500 hover:text-brand-700 hover:underline" to={`/products?category=${c.id}`}>товарів: {c.products}</Link></td>
                <td data-label="Prom обрав сам" className="td full text-sm">
                  {!c.onProm.length ? <span className="text-slate-400">—</span> : c.onProm.slice(0, 3).map((p) => <div key={p.name} className="break-words">{p.name} {c.onProm.length > 1 && <span className="text-xs text-slate-500">· {p.products}</span>}</div>)}
                  {c.onProm.length > 3 && <div className="text-xs text-slate-500">і ще {c.onProm.length - 3}</div>}
                </td>
                <td data-label="Rozetka" className="td full text-sm">
                  {c.rozetka ? <div className="break-words">{rozetkaLabel(c.rozetka)}</div> : <Badge className="bg-amber-50 text-amber-800">не обрано</Badge>}
                  {c.misplacedOnRozetka > 0 && <div className="mt-1 flex gap-1.5 text-xs text-amber-700"><AlertTriangle className="size-3.5 shrink-0" />На Rozetka в іншій категорії: {c.misplacedOnRozetka}</div>}
                  {canEdit && <button className="mt-1 block text-xs text-brand-700 hover:underline" onClick={() => setBinding(c)}>{c.rozetka ? 'Змінити' : 'Обрати'}</button>}
                </td>
                <td className="td end text-right whitespace-nowrap">{canEdit && <button className="btn-ghost px-2" aria-label={`Змінити категорію ${c.name}`} onClick={() => setEditing(c)}><Pencil className="size-4" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <EditCategory category={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {binding && (
        <RozetkaPicker
          title={`Категорія Rozetka для «${binding.name}»`}
          current={binding.rozetka}
          suggestionsFor={binding.id}
          canSearch={canSearchRozetka}
          save={(rozetka) => api(`/categories/${binding.id}`, { method: 'PATCH', body: { rozetka } })}
          onClose={() => setBinding(null)}
        />
      )}
    </div>
  );
}

function EditCategory({ category, onClose }: { category: Category | null; onClose: () => void }) {
  const [name, setName] = useState(category?.name ?? '');
  const [confirming, setConfirming] = useState(false);
  const refresh = useRefresh();
  const toast = useToast();
  const done = (text: string) => () => { refresh(); toast(text); onClose(); };
  const save = useMutation({ mutationFn: () => (category ? api(`/categories/${category.id}`, { method: 'PATCH', body: { name } }) : api('/categories', { method: 'POST', body: { name } })), onSuccess: done('Збережено') });
  const remove = useMutation({ mutationFn: () => api(`/categories/${category!.id}`, { method: 'DELETE' }), onSuccess: done('Категорію видалено') });
  return (
    <Modal open onClose={onClose} title={category ? 'Категорія' : 'Нова категорія'} footer={<>{category && <button className="btn-ghost mr-auto text-red-600" disabled={remove.isPending} onClick={() => (confirming ? remove.mutate() : setConfirming(true))}><Trash2 className="size-4" /> {confirming ? 'Точно видалити?' : 'Видалити'}</button>}<button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>Зберегти</button></>}>
      <div className="space-y-3">
        <Field label="Назва"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {confirming && <p className="text-sm text-slate-600">Товари залишаться, але будуть без категорії. Прив'язка до Rozetka зникне.</p>}
        <ErrorNote error={save.error ?? remove.error} />
      </div>
    </Modal>
  );
}

/** "https://rozetka.com.ua/ua/noski/c4628313/" or just the number. */
const parseRozetkaId = (text: string) => /\/c(\d+)(?:[/?#]|$)/.exec(text)?.[1] ?? /^\s*c?(\d+)\s*$/.exec(text)?.[1] ?? null;

export function RozetkaPicker({ title, current, suggestionsFor, canSearch, save, onClose }: { title: string; current: { id: string; name: string | null } | null; suggestionsFor?: string; canSearch: boolean; save: (c: { id: string; name: string | null } | null) => Promise<unknown>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const refresh = useRefresh();
  const toast = useToast();
  const m = useMutation({ mutationFn: save, onSuccess: () => { refresh(); toast('Збережено'); onClose(); } });
  const suggestions = useQuery({ queryKey: ['categories', 'suggestions', suggestionsFor], queryFn: () => api<{ items: RozetkaCategory[]; warning: string | null }>(`/categories/${suggestionsFor}/suggestions`), enabled: Boolean(suggestionsFor) && !query, retry: false });
  const search = useQuery({ queryKey: ['categories', 'rozetka-search', query], queryFn: () => api<RozetkaCategory[]>('/categories/rozetka/search', { query: { q: query } }), enabled: query.length > 1, retry: false });
  const active = query ? search : suggestions;
  const items = query ? search.data : suggestions.data?.items;
  const id = parseRozetkaId(text);
  return (
    <Modal open onClose={onClose} title={title} footer={<>{current && <button className="btn-ghost mr-auto text-red-600" disabled={m.isPending} onClick={() => m.mutate(null)}>Прибрати</button>}<button className="btn-secondary" onClick={onClose}>Закрити</button></>}>
      <div className="space-y-4">
        {current && <p className="text-sm">Зараз: <span className="font-medium">{rozetkaLabel(current)}</span></p>}
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (id) m.mutate({ id, name: null }); else if (canSearch) setQuery(text.trim()); }}>
          <div className="min-w-0 flex-1"><Field label={canSearch ? 'Назва або посилання на категорію' : 'Посилання на категорію або її номер'}><input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={canSearch ? 'шкарпетки' : 'https://rozetka.com.ua/ua/…/c4628313/'} /></Field></div>
          <button className="btn-primary" disabled={m.isPending || (!id && (!canSearch || text.trim().length < 2))}>{id ? 'Обрати' : 'Шукати'}</button>
        </form>
        {!canSearch && <p className="text-xs text-slate-500">Відкрийте потрібну категорію на rozetka.com.ua і скопіюйте адресу сторінки. Коли підключите магазин Rozetka, CRM сама шукатиме й підказуватиме категорії.</p>}
        {(query || suggestionsFor) && (active.isFetching && !items ? <Loading /> : (
          <div>
            {items && items.length > 0 && <div className="mb-1 text-xs text-slate-500">{query ? 'Знайдено' : 'Схоже, підійде'}</div>}
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 empty:hidden">
              {items?.map((c) => (
                <li key={c.id}>
                  <button className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" disabled={m.isPending} onClick={() => m.mutate({ id: c.id, name: [...c.path, c.name].join(' → ') })}>
                    <span className="font-medium">{c.name}</span>{c.path.length > 0 && <span className="block text-xs text-slate-500">{c.path.join(' → ')}</span>}
                    {Boolean(c.products) && <span className="block text-xs text-emerald-700">тут уже стоять ваші товари: {c.products}</span>}
                  </button>
                </li>
              ))}
            </ul>
            {!query && suggestions.data?.warning && <p className="mt-2 text-sm text-amber-700">{suggestions.data.warning}</p>}
            {items && !items.length && canSearch && !(!query && suggestions.data?.warning) && <p className="text-sm text-slate-500">Нічого схожого. Спробуйте іншу назву.</p>}
          </div>
        ))}
        <ErrorNote error={m.error ?? active.error} />
        <p className="text-xs text-slate-500">Перевірте вибір: після публікації товару змінити категорію можна лише через підтримку Rozetka.</p>
      </div>
    </Modal>
  );
}
