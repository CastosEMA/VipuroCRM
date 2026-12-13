import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorNote, Loading, PageHeader, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { fmtDate } from '../lib/format';

type Kind = 'orders' | 'chats' | 'parcels';
type Status = { available: boolean; connected: boolean; connectedAt: string | null } & Record<Kind, boolean>;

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
    </>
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
            <label key={k.key} className="flex items-start gap-3 p-5">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0"
                disabled={!s.connected || readOnly || prefs.isPending}
                checked={s[k.key]}
                onChange={(e) => prefs.mutate({ [k.key]: e.target.checked })}
              />
              <span>
                <span className="block text-sm font-medium">{k.title}</span>
                <span className="block text-xs text-slate-500">{k.hint}</span>
              </span>
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
