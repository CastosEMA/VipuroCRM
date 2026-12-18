import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Truck } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { BuyerHistory, BuyerTag, canStillAct } from '../components/BuyerHistory';
import { Messengers } from '../components/Messengers';
import { WaybillBlock } from '../components/Waybill';
import { CarrierLogo } from '../components/Carrier';
import { ErrorNote, Field, Loading, LockedNote, MarketplaceBadge, Modal, Photo, StatusBadge, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { PAYMENT_LABEL, STATUS_ACTION, STATUS_LABEL, fmtDate, fmtMoney, fmtPhone } from '../lib/format';
import type { MarketplaceInfo, OrderDetail, OrderEvent, OrderStatus } from '../lib/types';

export function OrderPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const order = useQuery({ queryKey: ['order', id], queryFn: () => api<OrderDetail>(`/orders/${id}`) });
  const marketplaces = useQuery({ queryKey: ['marketplaces'], queryFn: () => api<MarketplaceInfo[]>('/marketplaces'), staleTime: Infinity });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [note, setNote] = useState('');
  const [ttn, setTtn] = useState('');

  const onDone = (data?: OrderDetail) => {
    if (data) qc.setQueryData(['order', id], data);
    void qc.invalidateQueries({ queryKey: ['order', id] });
    void qc.invalidateQueries({ queryKey: ['orders'] });
  };
  const status = useMutation({
    mutationFn: (body: { status: OrderStatus; cancelReason?: string; cancelText?: string }) => api<OrderDetail>(`/orders/${id}/status`, { method: 'POST', body }),
    onSuccess: (d) => {
      onDone(d);
      setCancelOpen(false);
      toast(`Статус: ${STATUS_LABEL[d.status]}`);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const tracking = useMutation({
    mutationFn: () => api<OrderDetail>(`/orders/${id}/tracking`, { method: 'POST', body: { trackingNumber: ttn.trim() } }),
    onSuccess: (d) => {
      onDone(d);
      setTtn('');
      toast(d.shop.writeLocked && !d.shop.pushTracking ? 'ТТН збережено в CRM' : 'ТТН збережено і передано в маркетплейс');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const addNote = useMutation({
    mutationFn: () => api(`/orders/${id}/notes`, { method: 'POST', body: { text: note } }),
    onSuccess: () => {
      setNote('');
      onDone();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (order.isPending) return <Loading />;
  if (order.error || !order.data) return <ErrorNote error={order.error} />;
  const o = order.data;
  const mp = marketplaces.data?.find((m) => m.marketplace === o.shop.marketplace);
  const userName = (uid: string | null) => (uid ? (o.users.find((u) => u.id === uid)?.name ?? 'Користувач') : 'Синхронізація');

  return (
    <>
      <Link to="/orders" className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="size-4" /> Замовлення
      </Link>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-xl font-semibold tracking-tight">{o.number}</h1>
            <StatusBadge status={o.status} />
            {o.outcome === 'NOT_COLLECTED' && <BuyerTag order={o} />}
            <MarketplaceBadge marketplace={o.shop.marketplace} name={o.shop.name} />
          </div>
          <div className="mt-1 text-sm text-slate-500">
            {fmtDate(o.placedAt)} · статус у маркетплейсі: <code className="text-xs">{o.externalStatus ?? '—'}</code>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!o.shop.writeLocked && o.allowedTransitions
            .filter((s) => s !== 'CANCELED')
            .map((s) => (
              <button key={s} className="btn-primary" disabled={status.isPending} onClick={() => status.mutate({ status: s })}>
                {STATUS_ACTION[s]}
              </button>
            ))}
          {!o.shop.writeLocked && o.allowedTransitions.includes('CANCELED') && (
            <button className="btn-secondary text-red-600" onClick={() => setCancelOpen(true)}>Скасувати</button>
          )}
        </div>
      </div>

      {o.shop.writeLocked && (
        <div className="mb-5">
          <LockedNote>Магазин «{o.shop.name}» закрито від змін. Статус міняйте, а ТТН вписуйте в кабінеті маркетплейсу, CRM підтягне їх сама. <Link className="text-brand-700 hover:underline" to="/shops">Магазини</Link></LockedNote>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <div className="card">
            <div className="border-b border-slate-100 px-5 py-3 font-medium">Товари</div>
            <table className="rows w-full">
              <tbody>
                {o.items.map((i) => (
                  <tr key={i.id} className="border-b border-slate-100 last:border-0">
                    <td className="td w-24 xl:w-32">
                      <Photo src={i.imageUrl} name={i.name} className="size-20 xl:size-28" />
                    </td>
                    <td className="td lead max-md:basis-1/2!">
                      <div className="font-medium">{i.name}</div>
                      <div className="text-xs text-slate-500">
                        {i.sku ? `Артикул ${i.sku}` : 'Без артикула'}
                        {i.product ? (
                          <span className="ml-2 text-emerald-700">· склад: {i.product.stockOnHand - i.product.stockReserved} доступно</span>
                        ) : (
                          <span className="ml-2 text-amber-700">· не пов'язано з каталогом</span>
                        )}
                      </div>
                    </td>
                    <td className="td text-right whitespace-nowrap tabular text-slate-600">{i.quantity} × {fmtMoney(i.unitPrice)}{i.packSize > 1 && <div className="text-xs text-slate-500">{i.quantity * i.packSize} шт зі складу</div>}</td>
                    <td className="td end text-right font-medium whitespace-nowrap tabular">{fmtMoney(i.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="space-y-1 border-t border-slate-100 px-5 py-3 text-sm">
              <Row label="Товари" value={fmtMoney(o.subtotal)} />
              {o.deliveryCost > 0 && <Row label="Доставка" value={fmtMoney(o.deliveryCost)} />}
              {o.commission > 0 && <Row label="Комісія маркетплейсу" value={`−${fmtMoney(o.commission)}`} muted />}
              <Row label="Разом" value={fmtMoney(o.total)} strong />
              {o.profit && (
                <>
                  <Row label="Собівартість" value={`−${fmtMoney(o.profit.cost)}`} muted />
                  {o.profit.commissionSource === 'ESTIMATE' && <Row label="Комісія (оцінка за оголошенням)" value={`−${fmtMoney(o.profit.commission)}`} muted />}
                  <Row label={o.profit.commissionSource === 'UNKNOWN' ? 'Прибуток без урахування комісії' : 'Чистий прибуток'} value={fmtMoney(o.profit.amount)} strong />
                </>
              )}
            </div>
          </div>

          <div className="card">
            <div className="border-b border-slate-100 px-5 py-3 font-medium">Історія</div>
            <div className="border-b border-slate-100 p-4">
              <textarea className="input min-h-16" placeholder="Нотатка для команди…" value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="mt-2 flex justify-end">
                <button className="btn-secondary" disabled={!note.trim() || addNote.isPending} onClick={() => addNote.mutate()}>Додати нотатку</button>
              </div>
            </div>
            <ol className="divide-y divide-slate-100">
              {o.events.map((e) => (
                <li key={e.id} className="flex gap-3 px-5 py-3 text-sm">
                  <div className="mt-1.5 size-2 shrink-0 rounded-full bg-slate-300" />
                  <div className="min-w-0 flex-1">
                    <div><EventText e={e} /></div>
                    <div className="text-xs text-slate-500">{userName(e.userId)} · {fmtDate(e.createdAt)}</div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="space-y-5">
          <div className="card p-5">
            <div className="mb-3 font-medium">Покупець</div>
            <div className="space-y-1 text-sm">
              <div className="font-medium">{o.customerName}</div>
              <div>{fmtPhone(o.customerPhone)}</div>
              <div className="py-1"><Messengers phone={o.customerPhone} /></div>
              <BuyerHistory buyer={o.buyer} warn={canStillAct(o.status) && o.outcome !== 'NOT_COLLECTED'} />
              {o.customerEmail && <div className="text-slate-600">{o.customerEmail}</div>}
              {o.customerNote && <div className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">«{o.customerNote}»</div>}
              {o.customer && (
                <Link to={`/customers/${o.customer.id}`} className="mt-2 inline-block text-brand-700 hover:underline">
                  Профіль клієнта · {o.customer._count.orders} замовл.
                </Link>
              )}
            </div>
          </div>
          <div className="card p-5">
            <div className="mb-3 flex items-center gap-2 font-medium"><Truck className="size-4" /> Доставка</div>
            <div className="space-y-1 text-sm">
              <div className="flex items-center gap-2">{o.deliveryMethod ? <><CarrierLogo order={o} /> {o.deliveryMethod}</> : '—'}</div>
              {o.deliveryAddress && <div className="text-slate-600">{o.deliveryAddress}</div>}
              <div className="pt-2 text-slate-500">Оплата: {o.paymentMethod ?? '—'} · <b className="text-slate-700">{PAYMENT_LABEL[o.paymentStatus]}</b></div>
            </div>
            <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 empty:hidden">
              <WaybillBlock order={o} post={mp?.post} />
              <Field label={o.trackingNumber ? 'Вписати інший номер ТТН' : 'Вписати готову ТТН'} hint={o.shop.writeLocked && !o.shop.pushTracking ? 'Магазин закрито від змін, тому номер збережеться лише в CRM.' : undefined}>
                <div className="flex gap-2">
                  <input className="input" value={ttn} onChange={(e) => setTtn(e.target.value)} placeholder="20450000000000" />
                  <button className="btn-secondary" disabled={ttn.trim().length < 6 || tracking.isPending} onClick={() => tracking.mutate()}>Зберегти</button>
                </div>
              </Field>
            </div>
          </div>
        </div>
      </div>

      <CancelDialog open={cancelOpen} onClose={() => setCancelOpen(false)} reasons={mp?.cancelReasons ?? []} busy={status.isPending} onConfirm={(r, t) => status.mutate({ status: 'CANCELED', cancelReason: r, cancelText: t })} />
    </>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? 'pt-1 text-base font-semibold' : muted ? 'text-slate-500' : ''}`}>
      <span>{label}</span>
      <span className="tabular">{value}</span>
    </div>
  );
}

function EventText({ e }: { e: OrderEvent }) {
  const d = e.data as Record<string, string>;
  switch (e.type) {
    case 'CREATED':
      return <>Замовлення отримано з маркетплейсу</>;
    case 'STATUS_CHANGED':
      return <>Статус: {STATUS_LABEL[d.from as OrderStatus] ?? d.from} → <b>{STATUS_LABEL[d.to as OrderStatus] ?? d.to}</b>{d.source === 'sync' ? ' (з маркетплейсу)' : d.source === 'parcel' ? ' (посилку отримали)' : ''}</>;
    case 'PAYMENT_CHANGED':
      return <>Оплата: <b>{d.to}</b></>;
    case 'TRACKING_SET':
      return d.removed ? <>ТТН видалено: <b>{d.removed}</b></> : <>{d.source === 'waybill' ? 'Створено ТТН' : d.source === 'change' ? 'Змінено ТТН' : 'ТТН'}: <b>{d.trackingNumber}</b>{d.local ? ' (лише в CRM)' : ''}</>;
    case 'NOTE':
      return <span className="whitespace-pre-wrap">{d.text}</span>;
    case 'ASSIGNED':
      return <>Призначено відповідального</>;
    case 'SYNC_UPDATED':
      return <>Склад замовлення змінено в маркетплейсі</>;
  }
}

function CancelDialog({ open, onClose, reasons, busy, onConfirm }: { open: boolean; onClose: () => void; reasons: { value: string; label: string }[]; busy: boolean; onConfirm: (reason: string, text?: string) => void }) {
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const r = reason || reasons[0]?.value || 'another';
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Скасувати замовлення"
      footer={
        <>
          <button className="btn-secondary" onClick={onClose}>Назад</button>
          <button className="btn-danger" disabled={busy} onClick={() => onConfirm(r, text || undefined)}>Скасувати замовлення</button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Скасування буде передано в маркетплейс. Резерв товару зніметься автоматично.</p>
        <Field label="Причина">
          <select className="input" value={r} onChange={(e) => setReason(e.target.value)}>
            {reasons.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
          </select>
        </Field>
        {r === 'another' && (
          <Field label="Пояснення для покупця">
            <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
          </Field>
        )}
      </div>
    </Modal>
  );
}
