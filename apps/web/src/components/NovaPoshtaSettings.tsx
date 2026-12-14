import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtPhone, hasRole } from '../lib/format';
import type { PostAccount } from '../lib/types';
import { ErrorNote, Field, Loading, useToast } from './ui';
import { WarehousePicker } from './WarehousePicker';
import { ParcelSize, usePostAccount } from './Waybill';

type Connected = Extract<PostAccount, { connected: true }>;
interface Sender {
  ref: string;
  name: string;
  contacts: { ref: string; name: string; phone: string }[];
}

export function NovaPoshtaSettings() {
  const { role } = useAuth();
  const account = usePostAccount();
  if (!hasRole(role, 'ADMIN')) return null;
  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold">Нова Пошта</h2>
      <p className="mb-3 text-sm text-slate-500">Створювати ТТН і друкувати наклейки прямо із замовлення</p>
      <div className="card max-w-2xl p-5">
        {account.isPending ? <Loading /> : !account.data ? <ErrorNote error={account.error} /> : account.data.connected ? <Account key={account.data.updatedAt} a={account.data} /> : <Connect />}
      </div>
    </section>
  );
}

function Connect({ onDone }: { onDone?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [key, setKey] = useState('');
  const save = useMutation({
    mutationFn: () => api<PostAccount>('/nova-poshta/account', { method: 'PUT', body: { apiKey: key.trim() } }),
    onSuccess: (r) => {
      qc.setQueryData(['np', 'account'], r);
      toast('Нову Пошту підключено');
      onDone?.();
    },
  });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <p className="text-sm text-slate-600">Ключ створюється в <a className="text-brand-700 hover:underline" href="https://new.novaposhta.ua" target="_blank" rel="noreferrer">кабінеті Нової Пошти</a>: «Налаштування», «Безпека», «Створити ключ». Потрібен кабінет, з якого ви відправляєте посилки.</p>
      <Field label="Ключ API"><input className="input font-mono" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} /></Field>
      <ErrorNote error={save.error} />
      <button className="btn-primary" disabled={key.trim().length !== 32 || save.isPending}>{save.isPending ? 'Перевіряємо…' : 'Підключити'}</button>
    </form>
  );
}

function Account({ a }: { a: Connected }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [newKey, setNewKey] = useState(false);
  const senders = useQuery({ queryKey: ['np', 'senders'], queryFn: () => api<Sender[]>('/nova-poshta/senders'), staleTime: 10 * 60_000, retry: false });
  const saved = a.warehouseRef ? { ref: a.warehouseRef, name: `${a.cityName}, ${a.warehouseName}` } : null;
  const [f, setF] = useState({
    contactRef: a.contactRef ?? '',
    warehouse: saved,
    codMode: a.codMode,
    senderPays: a.senderPays,
    weight: String(a.weightGrams / 1000).replace('.', ','),
    lengthCm: String(a.lengthCm),
    widthCm: String(a.widthCm),
    heightCm: String(a.heightCm),
    description: a.description ?? '',
  });
  const set = (patch: Partial<typeof f>) => setF((old) => ({ ...old, ...patch }));
  const people = senders.data?.flatMap((s) => s.contacts.map((c) => ({ ...c, sender: s }))) ?? [];
  const save = useMutation({
    mutationFn: () => {
      const person = people.find((p) => p.ref === f.contactRef);
      return api<PostAccount>('/nova-poshta/account', {
        method: 'PATCH',
        body: {
          ...(person && person.ref !== a.contactRef ? { senderRef: person.sender.ref, contactRef: person.ref } : {}),
          ...(f.warehouse && f.warehouse.ref !== a.warehouseRef ? { warehouseRef: f.warehouse.ref } : {}),
          codMode: f.codMode,
          senderPays: f.senderPays,
          weightGrams: Math.round(Number(f.weight.replace(',', '.')) * 1000),
          lengthCm: Number(f.lengthCm),
          widthCm: Number(f.widthCm),
          heightCm: Number(f.heightCm),
          description: f.description.trim() || null,
        },
      });
    },
    onSuccess: (r) => {
      qc.setQueryData(['np', 'account'], r);
      toast('Збережено');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const off = useMutation({
    mutationFn: () => api('/nova-poshta/account', { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['np'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (newKey) return <div className="space-y-3"><Connect onDone={() => setNewKey(false)} /><button className="btn-ghost" onClick={() => setNewKey(false)}>Назад</button></div>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <CheckCircle2 className="size-5 text-emerald-600" />
        <div className="min-w-0 flex-1 font-medium">Підключено</div>
        <button className="btn-ghost" onClick={() => setNewKey(true)}>Замінити ключ</button>
        <button className="btn-secondary" disabled={off.isPending} onClick={() => confirm('Відключити Нову Пошту? Створені ТТН залишаться, але нові та наклейки з CRM робити не можна буде.') && off.mutate()}>Відключити</button>
      </div>
      <ErrorNote error={senders.error} />
      <Field label="Хто відправляє">
        <select className="input" value={f.contactRef} disabled={!people.length} onChange={(e) => set({ contactRef: e.target.value })}>
          {people.length ? people.map((p) => <option key={p.ref} value={p.ref}>{p.sender.name} · {p.name} · {fmtPhone(p.phone)}</option>) : <option value={f.contactRef}>{a.contactName ?? '—'}</option>}
        </select>
      </Field>
      <WarehousePicker label="Звідки відправляєте" value={f.warehouse} onChange={(warehouse) => set({ warehouse })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Як отримуєте післяплату" hint={f.codMode === 'CONTROL' ? 'Гроші йдуть на рахунок ФОП. Працює лише з договором із Новою Поштою.' : 'Звичайний спосіб, договір не потрібен.'}>
          <select className="input" value={f.codMode} onChange={(e) => set({ codMode: e.target.value as 'TRANSFER' | 'CONTROL' })}>
            <option value="TRANSFER">Грошовий переказ</option>
            <option value="CONTROL">Контроль оплати</option>
          </select>
        </Field>
        <Field label="Доставку зазвичай платить">
          <select className="input" value={f.senderPays ? 'S' : 'R'} onChange={(e) => set({ senderPays: e.target.value === 'S' })}>
            <option value="R">Отримувач</option>
            <option value="S">Відправник</option>
          </select>
        </Field>
      </div>
      <div>
        <div className="mb-2 text-sm font-medium">Звичайна посилка</div>
        <ParcelSize value={f} onChange={set} />
        <p className="mt-1 text-xs text-slate-500">Підставляється в кожну нову ТТН, там можна змінити. Від ваги й розміру залежить ціна доставки.</p>
      </div>
      <Field label="Що в посилці" hint="Якщо порожньо, CRM напише назву товару."><input className="input" maxLength={100} placeholder="Наприклад, сумка" value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
      <button className="btn-primary" disabled={!f.warehouse || save.isPending} onClick={() => save.mutate()}>Зберегти</button>
    </div>
  );
}
