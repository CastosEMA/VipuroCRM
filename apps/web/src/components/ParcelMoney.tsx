import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Banknote, Undo2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtMoney } from '../lib/format';
import type { OrderDetail } from '../lib/types';
import { daysSince } from './Carrier';
import { useToast } from './ui';

/** The same words the server reads as "pays at the post office". */
const PAYS_HERE = /післяплат|накладен|наложен|під час отримання|при отриманні|при получении/i;
const day = (iso: string) => new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' });

/** After the parcel: is the cash on delivery in, and is a refused parcel waiting to be collected. */
export function ParcelMoney({ order: o }: { order: OrderDetail }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const mark = useMutation({
    mutationFn: (paid: boolean) => api(`/orders/${o.id}/cod-paid`, { method: 'POST', body: { paid } }),
    onSuccess: (_, paid) => {
      void qc.invalidateQueries({ queryKey: ['order', o.id] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast(paid ? 'Позначено: гроші отримано' : 'Позначку знято');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!o.trackingNumber || o.parcelNumber !== o.trackingNumber) return null;

  const sent = o.parcelCode === 10 || o.parcelCode === 11 || Boolean(o.codNumber);
  const noTransfer = o.parcelCode === 9 && !o.codNumber && o.paymentStatus === 'UNPAID' && PAYS_HERE.test(o.paymentMethod ?? '');
  const showMoney = sent || noTransfer || Boolean(o.codPaidAt);
  const showReturn = me?.showReturns && o.returnNumber;
  if (!showMoney && !showReturn) return null;

  const paidButton = <button className="btn-secondary mt-2" disabled={mark.isPending} onClick={() => mark.mutate(true)}><Banknote className="size-4" /> Гроші отримав</button>;
  return (
    <div className="space-y-2 text-sm">
      {showMoney && (
        <div className={`rounded-lg px-3 py-2.5 ${o.codPaidAt ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
          {o.codPaidAt ? (
            o.codPaidBy ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Ви позначили, що гроші за післяплату отримано, {day(o.codPaidAt)}.</span>
                <button className="btn-ghost px-2 py-1 text-xs" disabled={mark.isPending} onClick={() => mark.mutate(false)}><Undo2 className="size-3.5" /> Скасувати</button>
              </div>
            ) : (
              <span>Гроші за післяплату{o.codAmount ? ` (${fmtMoney(o.codAmount)})` : ''} видано, {day(o.codPaidAt)}.</span>
            )
          ) : sent ? (
            <>
              <p>
                Нова Пошта відправила вам {o.codAmount ? <b>{fmtMoney(o.codAmount)}</b> : 'гроші'}
                {o.codCreatedAt && <> {day(o.codCreatedAt)}</>}
                {o.codFee ? <>, комісія {fmtMoney(o.codFee)}</> : null}, але ще не показує, що їх видано.
                {o.codCreatedAt && daysSince(o.codCreatedAt) >= 3 && <> Минуло вже {daysSince(o.codCreatedAt)} дн.: перевірте в касі або в кабінеті Нової Пошти.</>}
              </p>
              {o.codNumber && <p className="mt-1 text-xs opacity-80">Номер переказу {o.codNumber}</p>}
              {paidButton}
            </>
          ) : (
            <>
              <p>Посилку забрали, але переказу за післяплату Нова Пошта не показує. Якщо гроші йдуть вам на рахунок, звірте з банком.</p>
              {paidButton}
            </>
          )}
        </div>
      )}
      {showReturn && (
        <div className={`rounded-lg px-3 py-2.5 ${o.returnReceivedAt ? 'bg-slate-50 text-slate-700' : o.returnArrivedAt ? 'bg-red-50 text-red-900' : 'bg-slate-50 text-slate-700'}`}>
          <p>
            Повернення, ТТН <a className="underline" href={`https://novaposhta.ua/tracking/${o.returnNumber}`} target="_blank" rel="noreferrer">{o.returnNumber}</a>:{' '}
            {o.returnReceivedAt
              ? `ви його забрали ${day(o.returnReceivedAt)}.`
              : o.returnArrivedAt
                ? <>чекає у відділенні з {day(o.returnArrivedAt)}{daysSince(o.returnArrivedAt) ? ` (${daysSince(o.returnArrivedAt)} дн.)` : ''}. Заберіть його.</>
                : (o.returnStatus ?? 'Нова Пошта ще не бачить його в дорозі.')}
          </p>
          {o.returnPlace && !o.returnReceivedAt && <p className="mt-1 text-xs opacity-80">{o.returnPlace}</p>}
        </div>
      )}
    </div>
  );
}
