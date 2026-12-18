import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, ExternalLink, FilePlus2, Pencil, Printer } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, apiBlob, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMoney, fmtPhone, hasRole, parseMoney } from '../lib/format';
import type { Door, OrderDetail, OrderStatus, PostSender, Waybill } from '../lib/types';
import { MarketplaceWaybillForm } from './MarketplaceWaybill';
import { isNovaPoshta, ParcelState, Tracking } from './Carrier';
import { ParcelMoney } from './ParcelMoney';
import { parcelFields, parcelNumbers, ParcelSize, SenderDialog, senderLabel, useSenders } from './PostSender';
import { ErrorNote, Field, Loading, Modal, useToast } from './ui';
import { DoorPicker, type Place, useDebounced, WarehousePicker } from './WarehousePicker';

const SENDABLE: OrderStatus[] = ['NEW', 'CONFIRMED', 'PAID', 'SHIPPED'];

interface Draft {
  lastName: string;
  firstName: string;
  middleName: string;
  phone: string;
  warehouse: Place | null;
  /** The buyer asked for a courier. */
  courier?: boolean;
  door?: Door | null;
  address: string | null;
  declared: number;
  cod: number;
  /** The shop's own sender or the common one. */
  senderId: string;
  /** What to write as the contents, unless the sender has a text of their own. */
  contents: string;
}

export function useCopy() {
  const toast = useToast();
  return (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast('Номер скопійовано'),
      () => toast('Не вдалося скопіювати', 'error'),
    );
}

/** Everything about the parcel in the order card: make a waybill, see where it is, print the sticker. */
export function WaybillBlock({ order: o, post }: { order: OrderDetail; post?: { labels: string[]; creates: string[] } }) {
  const qc = useQueryClient();
  const toast = useToast();
  const copy = useCopy();
  const { role } = useAuth();
  const senders = useSenders();
  /** What to go on with once Nova Poshta is connected. */
  const [connecting, setConnecting] = useState<'create' | 'print' | 'change' | null>(null);
  const [creating, setCreating] = useState(false);
  const [changing, setChanging] = useState(false);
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
  /** A waybill made in the marketplace's cabinet: found in the Nova Poshta account first, then changed like ours. */
  const adopt = useMutation({
    mutationFn: () => api(`/orders/${o.id}/waybill/adopt`, { method: 'POST' }),
    onSuccess: async () => {
      await qc.refetchQueries({ queryKey: ['order', o.id] });
      setChanging(true);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const w = o.waybill;
  const own = w?.state === 'CREATED' && w.number === o.trackingNumber ? w : null;
  const np = isNovaPoshta(o);
  const npNumber = np && /^\d{14}$/.test(o.trackingNumber ?? '');
  const connected = Boolean(senders.data?.length);
  const carrier = o.deliveryProvider ?? '';
  // Nova Poshta gives the sticker by our key, Rozetka prints whatever it sends itself.
  const printReady = connected || Boolean(post?.labels.includes('nova_poshta'));
  const canPrint = npNumber ? Boolean(senders.data) : !np && Boolean(o.trackingNumber && post?.labels.includes(carrier));
  const print = () => {
    if (!npNumber || printReady) setLabel(true);
    else if (hasRole(role, 'ADMIN')) setConnecting('print');
    else toast('Щоб друкувати, власник має підключити Нову Пошту в «Налаштуваннях»', 'error');
  };
  const byMarketplace = !np && Boolean(post?.creates.includes(carrier));
  const ours = own?.carrier === 'nova_poshta';
  const handedOver = o.parcelNumber === o.trackingNumber && o.parcelCode !== null && o.parcelCode > 3;
  const foreign = npNumber && !w && !handedOver && SENDABLE.includes(o.status);
  const changeForeign = () => {
    if (connected) adopt.mutate();
    else if (hasRole(role, 'ADMIN')) setConnecting('change');
    else toast('Щоб змінювати ТТН, власник має підключити Нову Пошту в «Налаштуваннях»', 'error');
  };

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
          <ParcelMoney order={o} />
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
          {(npNumber || canPrint) && (
            <div className="flex flex-wrap gap-2">
              {canPrint && <button className="btn-secondary" onClick={print}><Printer className="size-4" /> Друк ТТН</button>}
              {npNumber && <a className="btn-secondary" href={`https://novaposhta.ua/tracking/${o.trackingNumber}`} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /> Відстежити</a>}
              {ours && own?.form && !handedOver && <button className="btn-secondary" onClick={() => setChanging(true)}><Pencil className="size-4" /> Змінити</button>}
              {foreign && senders.data && <button className="btn-secondary" disabled={adopt.isPending} onClick={changeForeign}><Pencil className="size-4" /> {adopt.isPending ? 'Шукаємо ТТН…' : 'Змінити'}</button>}
              {ours && !handedOver && (
                <button className="btn-ghost text-red-600" disabled={remove.isPending} onClick={() => confirm('Видалити цю ТТН у Новій Пошті? Якщо номер уже є на маркетплейсі, там він залишиться.') && remove.mutate()}>Видалити ТТН</button>
              )}
            </div>
          )}
        </div>
      )}

      {!o.trackingNumber && w && (
        <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <p>{w.carrier === 'nova_poshta' ? 'Нова Пошта' : 'Rozetka'} не відповіла, і невідомо, чи створилася накладна{w.number ? ` ${w.number}` : ''}. Перевірте в кабінеті {w.carrier === 'nova_poshta' ? 'Нової Пошти' : 'Rozetka'}, щоб не зробити другу.</p>
          <button className="btn-secondary mt-2" disabled={remove.isPending} onClick={() => confirm('Ви перевірили, що накладної в кабінеті немає?') && remove.mutate()}>Накладної немає, створити ще раз</button>
        </div>
      )}

      {!o.trackingNumber && !w && np && SENDABLE.includes(o.status) && senders.data && (
        connected
          ? <button className="btn-primary w-full" onClick={() => setCreating(true)}><FilePlus2 className="size-4" /> Створити ТТН</button>
          : hasRole(role, 'ADMIN')
            ? <button className="btn-secondary w-full" onClick={() => setConnecting('create')}>Підключити Нову Пошту для ТТН</button>
            : <p className="text-sm text-slate-600">Щоб створювати ТТН прямо тут, власник має підключити Нову Пошту в «Налаштуваннях».</p>
      )}
      {!o.trackingNumber && !w && byMarketplace && SENDABLE.includes(o.status) && (
        o.shop.writeLocked
          ? <p className="text-sm text-slate-600">ТТН для цієї доставки створює сама Rozetka. Магазин закрито від змін, тому зробіть її в кабінеті Rozetka: номер з’явиться тут сам, а наклейку можна буде надрукувати звідси.</p>
          : <button className="btn-primary w-full" onClick={() => setCreating(true)}><FilePlus2 className="size-4" /> Створити ТТН</button>
      )}
      {connecting && <SenderDialog shop={o.shop} onClose={() => setConnecting(null)} onSaved={() => (connecting === 'print' ? setLabel(true) : connecting === 'change' ? adopt.mutate() : setCreating(true))} />}
      {creating && byMarketplace && <MarketplaceWaybillForm order={o} onClose={() => { setCreating(false); refresh(); }} onPrint={() => { setCreating(false); refresh(); setLabel(true); }} />}
      {changing && own && <WaybillChange order={o} waybill={own} onClose={() => { setChanging(false); refresh(); }} />}
      {creating && !byMarketplace && <WaybillForm order={o} onClose={() => { setCreating(false); refresh(); }} onPrint={() => { setCreating(false); refresh(); setLabel(true); }} />}
      {label && <LabelView orderId={o.id} size100={Boolean(npNumber)} onClose={() => setLabel(false)} />}
    </>
  );
}

const Line = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-4">
    <dt className="shrink-0 text-slate-500">{label}</dt>
    <dd className="min-w-0 text-right break-words">{value}</dd>
  </div>
);

export interface Made {
  number: string;
  warning: string | null;
  /** The old number, when the change needed a new waybill. */
  replaced?: string | null;
}

export function WaybillDone({ made, onClose, onPrint }: { made: Made; onClose: () => void; onPrint: () => void }) {
  const copy = useCopy();
  return (
    <Modal open onClose={onClose} title="ТТН створено" footer={<><button className="btn-secondary" onClick={onClose}>Закрити</button><button className="btn-primary" onClick={onPrint}><Printer className="size-4" /> Друк ТТН</button></>}>
      <div className="flex items-center gap-2 text-lg font-semibold tabular">{made.number}<button className="btn-ghost p-1.5" aria-label="Скопіювати номер ТТН" onClick={() => void copy(made.number)}><Copy className="size-4" /></button></div>
      {made.warning ? <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{made.warning}</p> : <p className="mt-1 text-sm text-slate-600">Номер передано на маркетплейс.</p>}
    </Modal>
  );
}

/** The same form with what was sent before. Usually the number stays; another sender or no cash on delivery make a new waybill. */
function WaybillChange({ order, waybill, onClose }: { order: OrderDetail; waybill: Waybill; onClose: () => void }) {
  const toast = useToast();
  const senders = useSenders();
  const form = waybill.form!;
  const sender = senders.data?.find((s) => s.id === form.senderId);
  if (!senders.data) return <Modal open onClose={onClose} title="Змінити ТТН">{senders.error ? <ErrorNote error={senders.error} /> : <Loading />}</Modal>;
  if (!sender) return <Modal open onClose={onClose} title="Змінити ТТН"><p className="text-sm">Відправника цієї ТТН уже прибрано з CRM. Змініть її в кабінеті Нової Пошти.</p></Modal>;
  const draft: Draft = {
    ...form,
    middleName: form.middleName ?? '',
    warehouse: form.warehouseRef ? { ref: form.warehouseRef, name: waybill.address } : null,
    courier: Boolean(form.door),
    door: form.door ?? null,
    // Not known in a way that can be sent again: shown to pick it once more.
    address: form.warehouseRef || form.door ? null : waybill.address,
    contents: form.description,
  };
  return (
    <WaybillFields
      order={order}
      draft={draft}
      senders={senders.data}
      change={{ ...form, number: waybill.number ?? '' }}
      onClose={onClose}
      onDone={(r) => {
        if (r.replaced) toast(`Створено нову ТТН ${r.number}, стару ${r.replaced} видалено`);
        if (r.warning) toast(r.warning, 'error');
        else if (!r.replaced) toast('ТТН змінено');
        onClose();
      }}
    />
  );
}

function WaybillForm({ order, onClose, onPrint }: { order: OrderDetail; onClose: () => void; onPrint: () => void }) {
  const draft = useQuery({ queryKey: ['np', 'draft', order.id], queryFn: () => api<Draft>(`/orders/${order.id}/waybill`), gcTime: 0, staleTime: Infinity });
  const senders = useSenders();
  const [done, setDone] = useState<Made | null>(null);
  if (done) return <WaybillDone made={done} onClose={onClose} onPrint={onPrint} />;
  if (!draft.data || !senders.data) {
    return <Modal open onClose={onClose} title="Нова ТТН">{draft.error ?? senders.error ? <ErrorNote error={draft.error ?? senders.error} /> : <Loading />}</Modal>;
  }
  return <WaybillFields order={order} draft={draft.data} senders={senders.data} onClose={onClose} onDone={setDone} />;
}

function WaybillFields({ order, draft, senders, change, onClose, onDone }: { order: OrderDetail; draft: Draft; senders: PostSender[]; change?: NonNullable<Waybill['form']> & { number: string }; onClose: () => void; onDone: (r: Made) => void }) {
  const { role } = useAuth();
  const admin = hasRole(role, 'ADMIN');
  const [editing, setEditing] = useState<PostSender | 'new' | null>(null);
  /** What comes from the sender: filled in again when another one is chosen. */
  const bySender = (s: PostSender) => ({ senderId: s.id, senderPays: s.senderPays, ...parcelFields(s), description: s.description || draft.contents });
  const [f, setF] = useState({
    ...bySender(senders.find((s) => s.id === draft.senderId) ?? senders[0]!),
    ...(change ? { senderPays: change.senderPays, ...parcelFields(change), description: change.description } : {}),
    lastName: draft.lastName,
    firstName: draft.firstName,
    middleName: draft.middleName,
    phone: draft.phone ? `+${draft.phone}` : '',
    warehouse: draft.warehouse,
    courier: Boolean(draft.courier),
    door: draft.door ?? null,
    declared: String(draft.declared / 100),
    paysHere: draft.cod > 0,
    cod: String((draft.cod || draft.declared) / 100),
  });
  const sender = senders.find((s) => s.id === f.senderId);
  const set = (patch: Partial<typeof f>) => setF((old) => ({ ...old, ...patch }));
  const parcel = {
    senderId: f.senderId,
    ...(f.courier ? { door: f.door ?? undefined } : { warehouseRef: f.warehouse?.ref ?? '' }),
    // A waybill taken from elsewhere keeps its way of returning the money.
    ...(change?.codMode && f.senderId === change.senderId ? { codMode: change.codMode } : {}),
    senderPays: f.senderPays,
    declared: parseMoney(f.declared),
    cod: f.paysHere ? parseMoney(f.cod) : 0,
    ...parcelNumbers(f),
  };
  const size = (v: number) => Number.isInteger(v) && v >= 1 && v <= 300;
  const parcelOk = Boolean(sender?.ready && (f.courier ? f.door : f.warehouse)) && parcel.declared >= 100 && (!f.paysHere || parcel.cod > 0) && parcel.weightGrams >= 100 && parcel.weightGrams <= 30_000 && [parcel.lengthCm, parcel.widthCm, parcel.heightCm].every(size);
  /** Nova Poshta does not change these in a waybill, so the CRM makes a new one. */
  const renew = Boolean(change && (f.senderId !== change.senderId || (change.cod > 0 && !f.paysHere)));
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
      api<Made>(`/orders/${order.id}/waybill`, {
        method: change ? 'PUT' : 'POST',
        body: { ...parcel, lastName: f.lastName, firstName: f.firstName, middleName: f.middleName, phone: f.phone, description: f.description },
      }),
    onSuccess: onDone,
  });

  return (
    <>
    {editing && <SenderDialog shop={order.shop} sender={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(s) => set(bySender(s))} />}
    <Modal
      open={!editing}
      wide
      onClose={create.isPending ? () => undefined : onClose}
      title={change ? `Змінити ТТН ${change.number}` : `Нова ТТН для ${order.number}`}
      footer={<><button className="btn-secondary" disabled={create.isPending} onClick={onClose}>Назад</button><button className="btn-primary" disabled={!parcelOk || !personOk || create.isPending} onClick={() => create.mutate()}>{change ? (create.isPending ? 'Зберігаємо…' : renew ? 'Замінити ТТН' : 'Зберегти') : create.isPending ? 'Створюємо…' : 'Створити ТТН'}</button></>}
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
              {admin && !change && <option value="">+ Інший ключ або відділення</option>}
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
        <div className="space-y-2">
          <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm" role="radiogroup" aria-label="Як доставити">
            {([[false, 'У відділення чи поштомат'], [true, 'Кур’єром на адресу']] as const).map(([courier, text]) => (
              <button key={text} type="button" role="radio" aria-checked={f.courier === courier} className={f.courier === courier ? 'flex-1 rounded-md bg-white px-3 py-1.5 font-medium shadow-sm' : 'flex-1 rounded-md px-3 py-1.5 text-slate-600'} onClick={() => set({ courier })}>{text}</button>
            ))}
          </div>
          {f.courier
            ? <DoorPicker value={f.door} onChange={(door) => set({ door })} />
            : <WarehousePicker label="Куди" value={f.warehouse} onChange={(warehouse) => set({ warehouse })} />}
          {draft.address && (f.courier || !draft.warehouse || f.warehouse?.ref !== draft.warehouse.ref) && <p className="mt-1.5 text-xs text-slate-500">{change ? 'Зараз у ТТН' : 'У замовленні'}: {draft.address}</p>}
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
        {renew && <p className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-900">{f.senderId !== change!.senderId ? 'Відправника' : 'Зняти післяплату'} в готовій ТТН Нова Пошта не дає, тому CRM видалить ТТН {change!.number} і створить нову з новим номером. Стару наклейку, якщо вже надрукували, викиньте.</p>}
        <ErrorNote error={create.error ?? price.error} />
      </div>
    </Modal>
    </>
  );
}

/** The sticker exactly as the post makes it, one per page. */
function LabelView({ orderId, size100, onClose }: { orderId: string; size100: boolean; onClose: () => void }) {
  return <PrintPdf queryKey={['np', 'label', orderId]} load={() => apiBlob(`/orders/${orderId}/waybill/label`)} size100={size100} onClose={onClose} />;
}

/** A PDF of stickers in a print window that opens by itself. */
export function PrintPdf({ queryKey, load, size100, note, onClose }: { queryKey: unknown[]; load: () => Promise<Blob>; size100: boolean; note?: string; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const printed = useRef(false);
  const label = useQuery({ queryKey, queryFn: load, gcTime: 0, retry: false, refetchOnWindowFocus: false });
  useEffect(() => {
    if (!label.data) return;
    const u = URL.createObjectURL(label.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [label.data]);
  // The print window opens by itself, once. Phones show no PDF inside a page, so there is nothing to print there.
  const autoPrint = () => {
    if (printed.current || !window.matchMedia('(min-width: 768px)').matches) return;
    printed.current = true;
    frame.current?.contentWindow?.print();
  };
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Друк ТТН"
      footer={url && <><a className="btn-secondary" href={url} target="_blank" rel="noreferrer">Відкрити окремо</a><button className="btn-primary max-md:hidden" onClick={() => frame.current?.contentWindow?.print()}><Printer className="size-4" /> Друкувати</button></>}
    >
      {label.error ? <ErrorNote error={label.error} /> : !url ? <Loading /> : (
        <>
          {note && <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{note}</p>}
          <iframe ref={frame} src={url} onLoad={autoPrint} title="Наклейка" className="h-[60vh] w-full rounded-lg border border-slate-200" />
          <p className="mt-2 text-xs text-slate-500">{size100 ? 'Розмір 100×100 мм. У вікні друку виберіть принтер наклейок, цей самий розмір паперу й масштаб 100%.' : 'У вікні друку виберіть принтер і масштаб 100%.'}</p>
        </>
      )}
    </Modal>
  );
}
