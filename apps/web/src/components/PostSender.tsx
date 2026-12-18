import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { fmtPhone } from '../lib/format';
import type { OrderDetail, PostSender } from '../lib/types';
import { ErrorNote, Field, Modal, useToast } from './ui';
import { WarehousePicker } from './WarehousePicker';

export const useSenders = () => useQuery({ queryKey: ['np', 'senders'], queryFn: () => api<PostSender[]>('/nova-poshta/senders'), staleTime: 60_000 });

/** "Другий ФОП · Дніпро": tells apart two branches of one account. */
export const senderLabel = (s: PostSender) => [s.name, s.cityName].filter(Boolean).join(' · ');

interface Account {
  ref: string;
  name: string;
  contacts: { ref: string; name: string; phone: string }[];
}

/** Adds a sender (the key first, then the rest) or changes one. Opens right where it is needed. */
export function SenderDialog({ sender, shop, onClose, onSaved }: { sender?: PostSender; /** The shop of the order it is opened from. */ shop?: OrderDetail['shop']; onClose: () => void; onSaved?: (s: PostSender) => void }) {
  const qc = useQueryClient();
  const senders = useSenders();
  const [current, setCurrent] = useState(sender ?? null);
  const [changingKey, setChangingKey] = useState(false);
  const refresh = (s: PostSender) => {
    // At once, so that a form opened next already has it.
    qc.setQueryData<PostSender[]>(['np', 'senders'], (old = []) => (old.some((x) => x.id === s.id) ? old.map((x) => (x.id === s.id ? s : x)) : [...old, s]));
    void qc.invalidateQueries({ queryKey: ['np'] });
  };
  if (!current || changingKey) {
    return (
      <KeyStep
        shop={shop}
        others={changingKey ? [] : (senders.data ?? [])}
        replaceFor={changingKey ? current! : undefined}
        onClose={changingKey ? () => setChangingKey(false) : onClose}
        onDone={(s) => {
          refresh(s);
          setCurrent(s);
          setChangingKey(false);
        }}
      />
    );
  }
  return (
    <Details
      key={current.updatedAt}
      s={current}
      onClose={onClose}
      onChangeKey={() => setChangingKey(true)}
      onSaved={(s) => {
        refresh(s);
        onSaved?.(s);
        onClose();
      }}
    />
  );
}

function KeyStep({ shop, others, replaceFor, onClose, onDone }: { shop?: OrderDetail['shop']; others: PostSender[]; replaceFor?: PostSender; onClose: () => void; onDone: (s: PostSender) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [key, setKey] = useState('');
  // Rozetka gives back the key the seller keeps there, Prom does not. Offered only in a Rozetka order: elsewhere it is confusing.
  const stored = !replaceFor && shop?.marketplace === 'ROZETKA' ? [shop] : [];
  const from = picked ?? (!others.length && stored[0] ? `shop:${stored[0].id}` : '');
  const shopId = from.startsWith('shop:') ? from.slice(5) : '';
  const keyOf = from.startsWith('sender:') ? from.slice(7) : '';
  const save = useMutation({
    mutationFn: () =>
      replaceFor
        ? api<PostSender>(`/nova-poshta/senders/${replaceFor.id}/key`, { method: 'PUT', body: { apiKey: key.trim() } })
        : api<PostSender>('/nova-poshta/senders', { method: 'POST', body: shopId ? { shopId } : keyOf ? { keyOf } : { apiKey: key.trim() } }),
    onSuccess: onDone,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={replaceFor ? `Новий ключ для «${replaceFor.name}»` : others.length ? 'Новий відправник' : 'Підключити Нову Пошту'}
      footer={<><button className="btn-secondary" onClick={onClose}>Назад</button><button className="btn-primary" disabled={(!from && key.trim().length !== 32) || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Перевіряємо…' : 'Далі'}</button></>}
    >
      <div className="space-y-4">
        {others.length + stored.length > 0 && (
          <Field label="Ключ Нової Пошти">
            <select className="input" value={from} onChange={(e) => { setPicked(e.target.value); save.reset(); }}>
              {stored.map((s) => <option key={s.id} value={`shop:${s.id}`}>Взяти з кабінету Rozetka, магазин «{s.name}»</option>)}
              {others.map((s) => <option key={s.id} value={`sender:${s.id}`}>Той самий, що в «{senderLabel(s)}»</option>)}
              <option value="">Вставлю сам</option>
            </select>
          </Field>
        )}
        {shopId ? (
          <p className="text-sm text-slate-600">CRM візьме ключ, відправника й відділення, які вже збережені в Rozetka. У самій Rozetka нічого не зміниться. Цей ключ підійде й для замовлень із Prom.</p>
        ) : keyOf ? (
          <p className="text-sm text-slate-600">Підходить, коли посилки їдуть з іншого відділення, наприклад від постачальника, а гроші маєте отримувати ви.</p>
        ) : (
          <>
            <p className="text-sm text-slate-600">Ключ створюється в <a className="text-brand-700 hover:underline" href="https://new.novaposhta.ua" target="_blank" rel="noreferrer">кабінеті Нової Пошти</a>: «Налаштування», «Безпека», «Створити ключ». Якщо ключ уже стоїть на маркетплейсі, підійде той самий.</p>
            <Field label="Ключ API"><input className="input font-mono" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} /></Field>
            {others.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">Гроші за післяплату отримує власник ключа. Якщо це ключ постачальника, вони прийдуть йому.</p>}
          </>
        )}
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  );
}

function Details({ s, onClose, onChangeKey, onSaved }: { s: PostSender; onClose: () => void; onChangeKey: () => void; onSaved: (s: PostSender) => void }) {
  const toast = useToast();
  const accounts = useQuery({ queryKey: ['np', 'people', s.id], queryFn: () => api<Account[]>(`/nova-poshta/senders/${s.id}/people`), staleTime: 10 * 60_000, retry: false });
  const [f, setF] = useState({
    name: s.name,
    contactRef: s.contactRef ?? '',
    warehouse: s.warehouseRef ? { ref: s.warehouseRef, name: `${s.cityName}, ${s.warehouseName}` } : null,
    codMode: s.codMode,
    senderPays: s.senderPays,
    ...parcelFields(s),
    description: s.description ?? '',
  });
  const set = (patch: Partial<typeof f>) => setF((old) => ({ ...old, ...patch }));
  const people = accounts.data?.flatMap((a) => a.contacts.map((c) => ({ ...c, account: a }))) ?? [];
  const save = useMutation({
    mutationFn: () => {
      const person = people.find((p) => p.ref === f.contactRef);
      return api<PostSender>(`/nova-poshta/senders/${s.id}`, {
        method: 'PATCH',
        body: {
          name: f.name.trim(),
          ...(person && person.ref !== s.contactRef ? { senderRef: person.account.ref, contactRef: person.ref } : {}),
          ...(f.warehouse && f.warehouse.ref !== s.warehouseRef ? { warehouseRef: f.warehouse.ref } : {}),
          codMode: f.codMode,
          senderPays: f.senderPays,
          ...parcelNumbers(f),
          description: f.description.trim() || null,
        },
      });
    },
    onSuccess: (r) => {
      toast('Збережено');
      onSaved(r);
    },
  });
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Відправник"
      footer={<><button className="btn-ghost mr-auto" onClick={onChangeKey}>Замінити ключ</button><button className="btn-secondary" onClick={onClose}>Закрити</button><button className="btn-primary" disabled={!f.name.trim() || !f.warehouse || save.isPending} onClick={() => save.mutate()}>Зберегти</button></>}
    >
      <div className="space-y-4">
        <ErrorNote error={accounts.error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Назва, щоб не переплутати"><input className="input" maxLength={60} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="Хто відправляє">
            <select className="input" value={f.contactRef} disabled={!people.length} onChange={(e) => set({ contactRef: e.target.value })}>
              {people.length ? people.map((p) => <option key={p.ref} value={p.ref}>{p.name} · {fmtPhone(p.phone)}</option>) : <option value={f.contactRef}>{s.contactName ?? '—'}</option>}
            </select>
          </Field>
        </div>
        <WarehousePicker label="З якого відділення" value={f.warehouse} onChange={(warehouse) => set({ warehouse })} />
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
        <ErrorNote error={save.error} />
      </div>
    </Modal>
  );
}

interface SizeFields {
  weight: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
}

export const parcelFields = (s: Pick<PostSender, 'weightGrams' | 'lengthCm' | 'widthCm' | 'heightCm'>): SizeFields => ({ weight: String(s.weightGrams / 1000).replace('.', ','), lengthCm: String(s.lengthCm), widthCm: String(s.widthCm), heightCm: String(s.heightCm) });

export const parcelNumbers = (f: SizeFields) => ({ weightGrams: Math.round(Number(f.weight.replace(',', '.')) * 1000), lengthCm: Number(f.lengthCm), widthCm: Number(f.widthCm), heightCm: Number(f.heightCm) });

export function ParcelSize({ value, onChange }: { value: SizeFields; onChange: (v: Partial<SizeFields>) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Field label="Вага, кг"><input className="input" inputMode="decimal" value={value.weight} onChange={(e) => onChange({ weight: e.target.value })} /></Field>
      <Field label="Довжина, см"><input className="input" inputMode="numeric" value={value.lengthCm} onChange={(e) => onChange({ lengthCm: e.target.value })} /></Field>
      <Field label="Ширина, см"><input className="input" inputMode="numeric" value={value.widthCm} onChange={(e) => onChange({ widthCm: e.target.value })} /></Field>
      <Field label="Висота, см"><input className="input" inputMode="numeric" value={value.heightCm} onChange={(e) => onChange({ heightCm: e.target.value })} /></Field>
    </div>
  );
}
