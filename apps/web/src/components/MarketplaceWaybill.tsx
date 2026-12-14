import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { parseMoney } from '../lib/format';
import type { OrderDetail } from '../lib/types';
import { parcelNumbers, ParcelSize } from './PostSender';
import { ErrorNote, Field, Loading, Modal } from './ui';
import { type Made, WaybillDone } from './Waybill';

interface Draft {
  /** null = not filled in at Rozetka. */
  sender: string | null;
  lastName: string;
  firstName: string;
  middleName: string;
  phone: string;
  address: string | null;
  declared: number;
  cod: number;
  weightGrams: number | null;
  lengthCm: number | null;
  widthCm: number | null;
  heightCm: number | null;
  contents: string;
  buyerMayPay: boolean;
}

/** Ukrposhta and Rozetka Delivery: Rozetka makes the waybill, with the sender from its own cabinet. */
export function MarketplaceWaybillForm({ order, onClose, onPrint }: { order: OrderDetail; onClose: () => void; onPrint: () => void }) {
  const draft = useQuery({ queryKey: ['waybill', 'marketplace', order.id], queryFn: () => api<Draft>(`/orders/${order.id}/waybill/marketplace`), gcTime: 0, staleTime: Infinity, retry: false });
  const [made, setMade] = useState<Made | null>(null);
  if (made) return <WaybillDone made={made} onClose={onClose} onPrint={onPrint} />;
  if (!draft.data) return <Modal open onClose={onClose} title="Нова ТТН">{draft.error ? <ErrorNote error={draft.error} /> : <Loading />}</Modal>;
  if (!draft.data.sender) {
    return (
      <Modal open onClose={onClose} title="Нова ТТН">
        <p className="text-sm">Спершу один раз заповніть відправника для «{order.deliveryMethod}» у <a className="text-brand-700 hover:underline" href="https://seller.rozetka.com.ua" target="_blank" rel="noreferrer">кабінеті Rozetka</a>, у налаштуваннях ТТН. Далі CRM братиме його звідти.</p>
      </Modal>
    );
  }
  return <Fields order={order} draft={draft.data} onClose={onClose} onDone={setMade} />;
}

function Fields({ order, draft, onClose, onDone }: { order: OrderDetail; draft: Draft; onClose: () => void; onDone: (m: Made) => void }) {
  const [f, setF] = useState({
    lastName: draft.lastName,
    firstName: draft.firstName,
    middleName: draft.middleName,
    phone: draft.phone ? `+${draft.phone}` : '',
    declared: String(draft.declared / 100),
    paysHere: draft.cod > 0,
    cod: String((draft.cod || draft.declared) / 100),
    senderPays: !draft.buyerMayPay,
    description: draft.contents,
    // Left empty when Rozetka knows nothing: a guess would make the delivery price wrong.
    weight: draft.weightGrams ? String(draft.weightGrams / 1000).replace('.', ',') : '',
    lengthCm: String(draft.lengthCm ?? ''),
    widthCm: String(draft.widthCm ?? ''),
    heightCm: String(draft.heightCm ?? ''),
  });
  const set = (patch: Partial<typeof f>) => setF((old) => ({ ...old, ...patch }));
  const size = parcelNumbers(f);
  const money = { declared: parseMoney(f.declared), cod: f.paysHere ? parseMoney(f.cod) : 0 };
  const ok =
    f.lastName.trim().length > 1 && f.firstName.trim().length > 1 && f.phone.replace(/\D/g, '').length >= 9 && f.description.trim().length > 2 &&
    money.declared >= 100 && (!f.paysHere || money.cod > 0) && size.weightGrams >= 100 && size.weightGrams <= 30_000 &&
    [size.lengthCm, size.widthCm, size.heightCm].every((v) => Number.isInteger(v) && v >= 1 && v <= 300);
  const create = useMutation({
    mutationFn: () =>
      api<Made>(`/orders/${order.id}/waybill/marketplace`, {
        method: 'POST',
        body: { lastName: f.lastName, firstName: f.firstName, middleName: f.middleName, phone: f.phone, description: f.description, senderPays: f.senderPays, ...money, ...size },
      }),
    onSuccess: onDone,
  });
  return (
    <Modal
      open
      wide
      onClose={create.isPending ? () => undefined : onClose}
      title={`Нова ТТН для ${order.number}`}
      footer={<><button className="btn-secondary" disabled={create.isPending} onClick={onClose}>Назад</button><button className="btn-primary" disabled={!ok || create.isPending} onClick={() => create.mutate()}>{create.isPending ? 'Створюємо…' : 'Створити ТТН'}</button></>}
    >
      <div className="space-y-5">
        <dl className="space-y-1 rounded-lg bg-slate-50 px-3 py-2.5 text-sm">
          <div><dt className="inline text-slate-500">Від кого: </dt><dd className="inline">{draft.sender}</dd></div>
          <div><dt className="inline text-slate-500">Куди: </dt><dd className="inline">{order.deliveryMethod}, {draft.address ?? '—'}</dd></div>
        </dl>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Прізвище"><input className="input" value={f.lastName} onChange={(e) => set({ lastName: e.target.value })} /></Field>
          <Field label="Ім'я"><input className="input" value={f.firstName} onChange={(e) => set({ firstName: e.target.value })} /></Field>
          <Field label="По батькові"><input className="input" value={f.middleName} onChange={(e) => set({ middleName: e.target.value })} /></Field>
          <Field label="Телефон"><input className="input" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Field label="Післяплата, грн"><input className="input disabled:bg-slate-50 disabled:text-slate-400" inputMode="decimal" disabled={!f.paysHere} value={f.paysHere ? f.cod : ''} placeholder="немає" onChange={(e) => set({ cod: e.target.value })} /></Field>
            <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.paysHere} onChange={(e) => set({ paysHere: e.target.checked })} /> Покупець платить за товар на пошті</label>
            <p className="mt-1 text-xs text-slate-500">Оплата в замовленні: {order.paymentMethod ?? 'не вказано'}</p>
          </div>
          <Field label="Оціночна вартість, грн"><input className="input" inputMode="decimal" value={f.declared} onChange={(e) => set({ declared: e.target.value })} /></Field>
          {draft.buyerMayPay && (
            <Field label="Доставку платить">
              <select className="input" value={f.senderPays ? 'S' : 'R'} onChange={(e) => set({ senderPays: e.target.value === 'S' })}>
                <option value="R">Отримувач</option>
                <option value="S">Відправник</option>
              </select>
            </Field>
          )}
          <Field label="Що в посилці"><input className="input" maxLength={100} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        </div>
        <ParcelSize value={f} onChange={set} />
        <p className="text-xs text-slate-500">Перевірте дані перед створенням: змінити чи видалити таку ТТН можна лише в кабінеті Rozetka.</p>
        <ErrorNote error={create.error} />
      </div>
    </Modal>
  );
}
