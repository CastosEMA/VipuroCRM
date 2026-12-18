import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NovaPoshtaSettings } from '../components/NovaPoshtaSettings';
import { ErrorNote, Loading, MarketplaceBadge, PageHeader, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';
import type { Marketplace, Me } from '../lib/types';

type Kind = 'orders' | 'chats' | 'parcels';
type Status = { available: boolean; connected: boolean; connectedAt: string | null; muted: string[]; shops: { id: string; name: string; marketplace: Marketplace }[] } & Record<Kind, boolean>;

const KINDS: { key: Kind; title: string; hint: string }[] = [
  { key: 'orders', title: 'Нове замовлення', hint: 'Фото, товари, сума й покупець. Якщо покупець часто не забирає посилки, бот попередить.' },
  { key: 'chats', title: 'Покупець чекає на відповідь', hint: 'Якщо повідомлення 10 хвилин ніхто не прочитав.' },
  { key: 'parcels', title: 'Посилку не забрали', hint: 'Щойно про це стане відомо від маркетплейсу.' },
];
const KEY = ['telegram'];

export function SettingsPage() {
  return (
    <>
      <PageHeader title="Налаштування" />
      <TelegramSettings />
      <NovaPoshtaSettings />
      <ChartSettings />
      <MatchSharing />
    </>
  );
}

function ChartSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const save = useMutation({
    mutationFn: (prefs: { splitChart?: boolean; showReturns?: boolean }) => api<{ splitChart: boolean; showReturns: boolean }>('/auth/me', { method: 'PATCH', body: prefs }),
    onSuccess: (r) => qc.setQueryData<Me>(['me'], (old) => old && { ...old, ...r }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (!me) return null;
  return (
    <section className="mt-8">
      <h2 className="mb-3 text-base font-semibold">Графік на «Огляді»</h2>
      <label className="card flex max-w-2xl items-start gap-3 p-5">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" disabled={Boolean(me.impersonatedBy) || save.isPending} checked={me.splitChart} onChange={(e) => save.mutate({ splitChart: e.target.checked })} />
        <span>
          <span className="block text-sm font-medium">Показувати статистику за магазинами</span>
          <span className="block text-xs text-slate-500">Кожен стовпчик поділено за кольорами: Prom фіолетовий, Rozetka зелений. Видно, скільки приніс кожен.</span>
        </span>
      </label>
      <h2 className="mt-8 mb-3 text-base font-semibold">Повернення</h2>
      <label className="card flex max-w-2xl items-start gap-3 p-5">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" disabled={Boolean(me.impersonatedBy) || save.isPending} checked={me.showReturns} onChange={(e) => save.mutate({ showReturns: e.target.checked })} />
        <span>
          <span className="block text-sm font-medium">Нагадувати про повернення у відділенні</span>
          <span className="block text-xs text-slate-500">Коли покупець відмовився і посилка повернулась до вас, CRM показує це в «Огляді», у замовленні та в списку замовлень, поки ви її не заберете. Вимкніть, якщо повернення забирає хтось інший.</span>
        </span>
      </label>
    </section>
  );
}

function MatchSharing() {
  const qc = useQueryClient();
  const toast = useToast();
  const { me, role } = useAuth();
  const key = ['organization'];
  const org = useQuery({ queryKey: key, queryFn: () => api<{ shareMatches: boolean }>('/organization') });
  const save = useMutation({
    mutationFn: (shareMatches: boolean) => api<{ shareMatches: boolean }>('/organization/match-sharing', { method: 'PATCH', body: { shareMatches } }),
    onSuccess: (r) => {
      qc.setQueryData(key, r);
      void qc.invalidateQueries({ queryKey: ['listings', 'suggestions'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (role !== 'OWNER' || !org.data) return null;
  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold">Спільна база товарів</h2>
      <p className="mb-3 text-sm text-slate-500">Допомагає точніше знаходити той самий товар на різних майданчиках</p>
      <label className="card flex max-w-2xl items-start gap-3 p-5">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0" disabled={Boolean(me?.impersonatedBy) || save.isPending} checked={org.data.shareMatches} onChange={(e) => save.mutate(e.target.checked)} />
        <span>
          <span className="block text-sm font-medium">Обмінюватися підказками з іншими продавцями</span>
          <span className="block text-xs text-slate-500">
            Ваші відповіді «той самий товар» чи «інший» допомагатимуть іншим, а їхні вам. Якщо вимкнено, ви не ділитеся своїми й не отримуєте чужих: CRM підбирає пари лише за вашими товарами й відповідями. Використовуємо тільки назви товарів. Інші продавці не бачать ні їх, ні вашого магазину, цін чи покупців.
          </span>
        </span>
      </label>
    </section>
  );
}

function TelegramSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const { me } = useAuth();
  const [url, setUrl] = useState<string | null>(null);
  const status = useQuery({ queryKey: KEY, queryFn: () => api<Status>('/telegram'), refetchInterval: url ? 2_500 : false });
  const s = status.data;
  const readOnly = Boolean(me?.impersonatedBy);
  useEffect(() => {
    if (!url || !s?.connected) return;
    setUrl(null);
    toast('Telegram підключено');
  }, [url, s?.connected, toast]);

  const onError = (e: unknown) => toast(errorMessage(e), 'error');
  const link = useMutation({ mutationFn: () => api<{ url: string }>('/telegram/link', { method: 'POST' }), onSuccess: (r) => setUrl(r.url), onError });
  const prefs = useMutation({
    mutationFn: (body: Partial<Record<Kind, boolean>>) => api<Status>('/telegram', { method: 'PATCH', body }),
    onSuccess: (r) => qc.setQueryData(KEY, r),
    onError,
  });
  const shopPref = useMutation({
    mutationFn: (body: { shopId: string; kind: Kind; on: boolean }) => api<Status>('/telegram/shop', { method: 'PATCH', body }),
    onSuccess: (r) => qc.setQueryData(KEY, r),
    onError,
  });
  const locked = !s?.connected || readOnly || prefs.isPending || shopPref.isPending;
  const off = useMutation({ mutationFn: () => api('/telegram', { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: KEY }), onError });

  return (
    <section>
      <h2 className="text-base font-semibold">Сповіщення в Telegram</h2>
      <p className="mb-3 text-sm text-slate-500">Бот пише, коли треба щось зробити</p>
      {status.isPending ? (
        <Loading />
      ) : !s ? (
        <ErrorNote error={status.error} />
      ) : (
        <div className="card max-w-2xl divide-y divide-slate-100">
          <div className="space-y-3 p-5">
            {s.connected ? (
              <div className="flex flex-wrap items-center gap-3">
                <CheckCircle2 className="size-5 text-emerald-600" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">Telegram підключено</div>
                  {s.connectedAt && <div className="text-xs text-slate-500">з {fmtDate(s.connectedAt)}</div>}
                </div>
                <button className="btn-secondary" disabled={readOnly || off.isPending} onClick={() => confirm('Більше не надсилати вам сповіщення в Telegram?') && off.mutate()}>Відключити</button>
              </div>
            ) : !s.available ? (
              <p className="text-sm text-slate-600">Бот ще не налаштований.</p>
            ) : url ? (
              <>
                <p className="text-sm">Відкрийте бота й натисніть у ньому <b>«Старт»</b>. Ця сторінка оновиться сама.</p>
                <a className="btn-primary" href={url} target="_blank" rel="noreferrer"><Send className="size-4" /> Відкрити бота</a>
                <p className="text-xs text-slate-500">Посилання діє 15 хвилин і лише один раз. Нікому його не надсилайте: хто відкриє, той і отримуватиме сповіщення.</p>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-600">Кожен учасник команди підключає свій Telegram. Вночі, з 22:00 до 8:00, повідомлення приходять без звуку.</p>
                <button className="btn-primary" disabled={readOnly || link.isPending} onClick={() => link.mutate()}><Send className="size-4" /> Підключити Telegram</button>
              </>
            )}
            {readOnly && <p className="text-xs text-slate-500">Змінити це може лише сам користувач.</p>}
          </div>
          {KINDS.map((k) => (
            <div key={k.key} className="p-5">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0"
                disabled={locked}
                checked={s[k.key]}
                onChange={(e) => prefs.mutate({ [k.key]: e.target.checked })}
              />
              <span>
                <span className="block text-sm font-medium">{k.title}</span>
                <span className="block text-xs text-slate-500">{k.hint}</span>
              </span>
            </label>
            {s.connected && s[k.key] && s.shops.length > 1 && (
              <div className="mt-3 ml-7">
                <div className="mb-1 text-xs font-medium text-slate-500">З яких магазинів</div>
                {s.shops.map((shop) => (
                  <label key={shop.id} className="flex w-fit items-center gap-2 py-1 max-md:py-2">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      disabled={locked}
                      checked={!s.muted.includes(`${k.key}:${shop.id}`)}
                      onChange={(e) => shopPref.mutate({ shopId: shop.id, kind: k.key, on: e.target.checked })}
                    />
                    <MarketplaceBadge marketplace={shop.marketplace} name={shop.name} />
                  </label>
                ))}
              </div>
            )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
