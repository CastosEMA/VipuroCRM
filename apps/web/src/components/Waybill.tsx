import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, FilePlus2, Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, apiBlob, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMoney, fmtPhone, hasRole, parseMoney } from '../lib/format';
import type { OrderDetail, OrderStatus, PostSender } from '../lib/types';
import { isNovaPoshta, ParcelState, Tracking } from './Carrier';
import { parcelFields, parcelNumbers, ParcelSize, SenderDialog, senderLabel, useSenders } from './PostSender';
import { ErrorNote, Field, Loading, Modal, useToast } from './ui';
import { type Place, useDebounced, WarehousePicker } from './WarehousePicker';

const SENDABLE: OrderStatus[] = ['NEW', 'CONFIRMED', 'PAID', 'SHIPPED'];

interface Draft {
  lastName: string;
  firstName: string;
  middleName: string;
  phone: string;
  warehouse: Place | null;
  address: string | null;
  declared: number;
  cod: number;
  /** The shop's own sender or the common one. */
  senderId: string;
  /** What to write as the contents, unless the sender has a text of their own. */
  contents: string;
}

function useCopy() {
  const toast = useToast();
  return (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast('Номер скопійовано'),
      () => toast('Не вдалося скопіювати', 'error'),
    );
}

/** Everything about the parcel in the order card: make a waybill, see where it is, print the sticker. */
export function WaybillBlock({ order: o }: { order: OrderDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const copy = useCopy();
  const { role } = useAuth();
  const senders = useSenders();
  const [connecting, setConnecting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['order', o.id] });
    void qc.invalidateQueries({ queryKey: ['orders'] });
  };
  const remove = useMutation({
    mutationFn: () => api(`/orders/${o.id}/waybill`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh();
      toast(o.waybill?.state === 'CREATED' ? 'ТТН видалено в Новій Пошті' : 'Можна створити ТТН ще раз');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const w = o.waybill;
  const own = w?.state === 'CREATED' && w.number === o.trackingNumber ? w : null;
  const np = isNovaPoshta(o);
  const npNumber = np && /^\d{14}$/.test(o.trackingNumber ?? '');
  const connected = Boolean(senders.data?.length);
  const handedOver = o.parcelNumber === o.trackingNumber && o.parcelCode !== null && o.parcelCode > 3;

  return (
    <>
      {o.trackingNumber && (
        <div className="space-y-3">
          <div>
            <div className="flex items-center gap-1">
              <Tracking order={o} className="text-sm font-medium" />
              <button className="btn-ghost p-1.5" aria-label="Скопіювати номер ТТН" title="Скопіювати" onClick={() => void copy(o.trackingNumber!)}><Copy className="size-3.5" /></button>
            </div>
            <ParcelState order={o} className="mt-1 text-sm" />
          </div>
          {own && (
            <dl className="space-y-1.5 text-sm">
              {own.senderName && <Line label="Відправник" value={own.senderName} />}
              <Line label="Отримувач" value={own.recipientName} />
              <Line label="Телефон" value={fmtPhone(own.recipientPhone)} />
              <Line label="Адреса" value={own.address} />
              <Line label="Доставку платить" value={own.senderPays ? 'Відправник' : 'Отримувач'} />
              {own.deliveryCost !== null && <Line label="Вартість доставки" value={fmtMoney(own.deliveryCost)} />}
              <Line label="Оціночна вартість" value={fmtMoney(own.declared)} />
              <Line label="Післяплата" value={own.cod ? fmtMoney(own.cod) : 'немає, уже оплачено'} />
              {own.codFee !== null && <Line label="Комісія за післяплату" value={`${fmtMoney(own.codFee)}, платить отримувач`} />}
              {own.estimatedDate && <Line label="Орієнтовно доставлять" value={own.estimatedDate} />}
            </dl>
          )}
          {npNumber && (
            <div className="flex flex-wrap gap-2">
              {connected && <button className="btn-secondary" onClick={() => setLabel(true)}><Printer className="size-4" /> Наклейка</button>}
              <a className="btn-secondary" href={`https://novaposhta.ua/tracking/${o.trackingNumber}`} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Відстежити</a>
              {own && !handedOver && (
                <button className="btn-ghost text-red-600" disabled={remove.isPending} onClick={() => confirm('Видалити цю ТТН у Новій Пошті? Якщо номер уже є на маркетплейсі, там він залишиться.') && remove.mutate()}>Видалити ТТН</button>
              )}
            </div>
          )}
        </div>
      )}

      {!o.trackingNumber && w && (
        <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <p>Нова Пошта не відповіла, і невідомо, чи створилася накладна{w.number ? ` ${w.number}` : ''}. Перевірте в кабінеті Нової Пошти, щоб не зробити другу.</p>
          <button className="btn-secondary mt-2" disabled={remove.isPending} onClick={() => confirm('Ви перевірили, що накладної в кабінеті Нової Пошти немає?') && remove.mutate()}>Накладної немає, створити ще раз</button>
        </div>
      )}

      {!o.trackingNumber && !w && np && SENDABLE.includes(o.status) && senders.data && (
        connected
          ? <button className="btn-primary w-full" onClick={() => setCreating(true)}><FilePlus2 className="size-4" /> Створити ТТН</button>
          : hasRole(role, 'ADMIN')
            ? <button className="btn-secondary w-full" onClick={() => setConnecting(true)}>Підключити Нову Пошту для ТТН</button>
            : <p className="text-sm text-slate-600">Щоб створювати ТТН прямо тут, власник має підключити Нову Пошту в «Налаштуваннях».</p>
      )}
      {connecting && <SenderDialog onClose={() => setConnecting(false)} onSaved={() => setCreating(true)} />}
      {creating && <WaybillForm order={o} onClose={() => { setCreating(false); refresh(); }} onPrint={() => { setCreating(false); refresh(); setLabel(true); }} />}
      {label && <LabelView orderId={o.id} onClose={() => setLabel(false)} />}
    </>
  );
}

const Line = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-4">
    <dt className="shrink-0 text-slate-500">{label}</dt>
    <dd className="min-w-0 text-right break-words">{value}</dd>
  </div>
);

function WaybillForm({ order, onClose, onPrint }: { order: OrderDetail; onClose: () => void; onPrint: () => void }) {
  const draft = useQuery({ queryKey: ['np', 'draft', order.id], queryFn: () => api<Draft>(`/orders/${order.id}/waybill`), gcTime: 0, staleTime: Infinity });
  const senders = useSenders();
  const [done, setDone] = useState<{ number: string; warning: string | null } | null>(null);
  const copy = useCopy();
  if (done) {
    return (
      <Modal open onClose={onClose} title="ТТН створено" footer={<><button className="btn-secondary" onClick={onClose}>Закрити</button><button className="btn-primary" onClick={onPrint}><Printer className="size-4" /> Наклейка</button></>}>
        <div className="flex items-center gap-2 text-lg font-semibold tabular">{done.number}<button className="btn-ghost p-1.5" aria-label="Скопіювати номер ТТН" onClick={() => void copy(done.number)}><Copy className="size-4" /></button></div>
        {done.warning ? <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{done.warning}</p> : <p className="mt-1 text-sm text-slate-600">Номер передано на маркетплейс.</p>}
      </Modal>
    );
  }
  if (!draft.data || !senders.data) {
    return <Modal open onClose={onClose} title="Нова ТТН">{draft.error ?? senders.error ? <ErrorNote error={draft.error ?? senders.error} /> : <Loading />}</Modal>;
  }
  return <WaybillFields order={order} draft={draft.data} senders={senders.data} onClose={onClose} onDone={setDone} />;
}

function WaybillFields({ order, draft, senders, onClose, onDone }: { order: OrderDetail; draft: Draft; senders: PostSender[]; onClose: () => void; onDone: (r: { number: string; warning: string | null }) => void }) {
  const { role } = useAuth();
  const admin = hasRole(role, 'ADMIN');
  const [editing, setEditing] = useState<PostSender | 'new' | null>(null);
  /** What comes from the sender: filled in again when another one is chosen. */
  const bySender = (s: PostSender) => ({ senderId: s.id, senderPays: s.senderPays, ...parcelFields(s), description: s.description || draft.contents });
  const [f, setF] = useState({
    ...bySender(senders.find((s) => s.id === draft.senderId) ?? senders[0]!),
    lastName: draft.lastName,
    firstName: draft.firstName,
    middleName: draft.middleName,
    phone: draft.phone ? `+${draft.phone}` : '',
    warehouse: draft.warehouse,
    declared: String(draft.declared / 100),
    paysHere: draft.cod > 0,
    cod: String((draft.cod || draft.declared) / 100),
  });
  const sender = senders.find((s) => s.id === f.senderId);
  const set = (patch: Partial<typeof f>) => setF((old) => ({ ...old, ...patch }));
  const parcel = {
    senderId: f.senderId,
    warehouseRef: f.warehouse?.ref ?? '',
    senderPays: f.senderPays,
    declared: parseMoney(f.declared),
    cod: f.paysHere ? parseMoney(f.cod) : 0,
    ...parcelNumbers(f),
  };
  const size = (v: number) => Number.isInteger(v) && v >= 1 && v <= 300;
  const parcelOk = Boolean(sender?.ready && parcel.warehouseRef) && parcel.declared >= 100 && (!f.paysHere || parcel.cod > 0) && parcel.weightGrams >= 100 && parcel.weightGrams <= 30_000 && [parcel.lengthCm, parcel.widthCm, parcel.heightCm].every(size);
  const personOk = f.lastName.trim().length > 1 && f.firstName.trim().length > 1 && f.phone.replace(/\D/g, '').length >= 9 && f.description.trim().length > 2;

  const asked = useDebounced(JSON.stringify(parcel), 600);
  const price = useQuery({
    queryKey: ['np', 'price', order.id, asked],
    queryFn: () => api<{ delivery: number | null; codFee: number | null }>(`/orders/${order.id}/waybill/price`, { method: 'POST', body: JSON.parse(asked) }),
    enabled: parcelOk && asked === JSON.stringify(parcel),
    placeholderData: keepPreviousData,
    retry: false,
  });
  const create = useMutation({
    mutationFn: () =>
      api<{ number: string; warning: string | null }>(`/orders/${order.id}/waybill`, {
        method: 'POST',
        body: { ...parcel, lastName: f.lastName, firstName: f.firstName, middleName: f.middleName, phone: f.phone, description: f.description },
      }),
    onSuccess: onDone,
  });

  return (
    <>
    {editing && <SenderDialog sender={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(s) => set(bySender(s))} />}
    <Modal
      open={!editing}
      wide
      onClose={create.isPending ? () => undefined : onClose}
      title={`Нова ТТН для ${order.number}`}
      footer={<><button className="btn-secondary" disabled={create.isPending} onClick={onClose}>Назад</button><button className="btn-primary" disabled={!parcelOk || !personOk || create.isPending} onClick={() => create.mutate()}>{create.isPending ? 'Створюємо…' : 'Створити ТТН'}</button></>}
    >
      <div className="space-y-5">
        <div>
          <Field label="Від кого">
            <select
              className="input"
              value={f.senderId}
              onChange={(e) => {
                const next = senders.find((s) => s.id === e.target.value);
                if (next) set(bySender(next));
                else setEditing('new');
              }}
            >
              {senders.map((s) => <option key={s.id} value={s.id}>{senderLabel(s)}</option>)}
              {admin && <option value="">+ Інший ключ або відділення</option>}
            </select>
          </Field>
          {sender && (sender.ready
            ? <p className="mt-1 text-xs text-slate-500">{sender.cityName}, {sender.warehouseName}</p>
            : <p className="mt-1 text-sm text-amber-700">Не вибрано, з якого відділення їде посилка. {admin && <button type="button" className="text-brand-700 hover:underline" onClick={() => setEditing(sender)}>Вибрати</button>}</p>)}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Прізвище"><input className="input" value={f.lastName} onChange={(e) => set({ lastName: e.target.value })} /></Field>
          <Field label="Ім'я"><input className="input" value={f.firstName} onChange={(e) => set({ firstName: e.target.value })} /></Field>
          <Field label="По батькові"><input className="input" value={f.middleName} onChange={(e) => set({ middleName: e.target.value })} /></Field>
          <Field label="Телефон"><input className="input" inputMode="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        </div>
        <div>
          <WarehousePicker label="Куди" value={f.warehouse} onChange={(warehouse) => set({ warehouse })} />
          {draft.address && (!draft.warehouse || f.warehouse?.ref !== draft.warehouse.ref) && <p className="mt-1.5 text-xs text-slate-500">У замовленні: {draft.address}</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Field label="Післяплата, грн"><input className="input disabled:bg-slate-50 disabled:text-slate-400" inputMode="decimal" disabled={!f.paysHere} value={f.paysHere ? f.cod : ''} placeholder="немає" onChange={(e) => set({ cod: e.target.value })} /></Field>
            <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-4" checked={f.paysHere} onChange={(e) => set({ paysHere: e.target.checked })} /> Покупець платить за товар на пошті</label>
            {f.paysHere && sender?.contactName && <p className="mt-1 text-xs text-slate-500">Гроші отримає: {sender.contactName}</p>}
            <p className="mt-1 text-xs text-slate-500">Оплата в замовленні: {order.paymentMethod ?? 'не вказано'}</p>
          </div>
          <Field label="Оціночна вартість, грн"><input className="input" inputMode="decimal" value={f.declared} onChange={(e) => set({ declared: e.target.value })} /></Field>
          <Field label="Доставку платить">
            <select className="input" value={f.senderPays ? 'S' : 'R'} onChange={(e) => set({ senderPays: e.target.value === 'S' })}>
              <option value="R">Отримувач</option>
              <option value="S">Відправник</option>
            </select>
          </Field>
          <Field label="Що в посилці"><input className="input" maxLength={100} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        </div>
        <ParcelSize value={f} onChange={set} />
        {parcelOk && price.data && (
          <div className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm">
            <div className="flex justify-between gap-3"><span>Доставка</span><b className="tabular">{price.data.delivery === null ? '—' : fmtMoney(price.data.delivery)}</b></div>
            {price.data.codFee !== null && <div className="mt-1 flex justify-between gap-3"><span>Комісія за післяплату, платить покупець</span><b className="tabular">{fmtMoney(price.data.codFee)}</b></div>}
          </div>
        )}
        <ErrorNote error={create.error ?? price.error} />
      </div>
    </Modal>
    </>
  );
}

/** The sticker exactly as Nova Poshta makes it, 100×100 mm, one per page. */
function LabelView({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const label = useQuery({ queryKey: ['np', 'label', orderId], queryFn: () => apiBlob(`/orders/${orderId}/waybill/label`), gcTime: 0, retry: false });
  useEffect(() => {
    if (!label.data) return;
    const u = URL.createObjectURL(label.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [label.data]);
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Наклейка на посилку"
      footer={url && <><a className="btn-secondary" href={url} target="_blank" rel="noreferrer">Відкрити окремо</a><button className="btn-primary max-md:hidden" onClick={() => frame.current?.contentWindow?.print()}><Printer className="size-4" /> Друкувати</button></>}
    >
      {label.error ? <ErrorNote error={label.error} /> : !url ? <Loading /> : (
        <>
          <iframe ref={frame} src={url} title="Наклейка" className="h-[60vh] w-full rounded-lg border border-slate-200" />
          <p className="mt-2 text-xs text-slate-500">Розмір 100×100 мм. У вікні друку виберіть принтер наклейок, цей самий розмір паперу й масштаб 100%.</p>
        </>
      )}
    </Modal>
  );
}
