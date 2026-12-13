import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AlertCircle, ArrowLeft, MessagesSquare, Package, Send } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { BuyerHistory } from '../components/BuyerHistory';
import { Messengers } from '../components/Messengers';
import { Empty, Loading, MarketplaceBadge, StatusBadge, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { fmtMoney, fmtPhone, fmtRelative } from '../lib/format';
import type { BuyerHistory as History, Conversation, Message, OrderStatus, Page } from '../lib/types';

interface ConversationDetail extends Conversation {
  customer: (Conversation['customer'] & { email: string | null; buyer: History | null; orders: { id: string; number: string; status: OrderStatus; total: number; placedAt: string }[] }) | null;
}

export function InboxPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [q, setQ] = useState('');

  const list = useQuery({
    queryKey: ['conversations', filter, q],
    queryFn: () => api<Page<Conversation> & { unreadTotal: number }>('/conversations', { query: { unread: filter === 'unread' || undefined, q, pageSize: 100 } }),
    refetchInterval: 10_000,
  });

  return (
    <div className="card -m-4 flex h-[calc(100dvh-3.5rem-var(--bar,0px))] overflow-hidden max-lg:rounded-none max-lg:border-0 lg:-m-2 lg:h-[calc(100dvh-2rem-var(--bar,0px))]">
      <div className={clsx('w-full shrink-0 flex-col border-slate-200 md:flex md:w-64 md:border-r lg:w-80', id ? 'hidden' : 'flex')}>
        <div className="space-y-2 border-b border-slate-100 p-3">
          <div className="flex items-center justify-between">
            <h1 className="font-semibold">Чати</h1>
            <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
              {(['all', 'unread'] as const).map((f) => (
                <button key={f} onClick={() => setFilter(f)} className={clsx('rounded-md px-2 py-1', filter === f && 'bg-white shadow-sm')}>
                  {f === 'all' ? 'Усі' : `Непрочитані${list.data?.unreadTotal ? ` · ${list.data.unreadTotal}` : ''}`}
                </button>
              ))}
            </div>
          </div>
          <input className="input" placeholder="Пошук…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex-1 overflow-y-auto">
          {list.isPending ? (
            <Loading />
          ) : !list.data?.items.length ? (
            <Empty title="Чатів немає" hint="Повідомлення від покупців з'являться тут після синхронізації." />
          ) : (
            list.data.items.map((c) => (
              <button
                key={c.id}
                onClick={() => navigate(`/inbox/${c.id}`)}
                className={clsx('flex w-full gap-3 border-b border-slate-100 px-3 py-2.5 text-left hover:bg-slate-50', c.id === id && 'bg-brand-50 hover:bg-brand-50')}
              >
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600">{c.title.slice(0, 1).toUpperCase()}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={clsx('truncate text-sm', c.unreadCount > 0 ? 'font-semibold' : 'font-medium')}>{c.title}</span>
                    <span className="shrink-0 text-xs text-slate-400">{fmtRelative(c.lastMessageAt)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-slate-500">{c.lastMessageText ?? '—'}</span>
                    {c.unreadCount > 0 && <span className="rounded-full bg-brand-700 px-1.5 text-[11px] font-semibold text-white">{c.unreadCount}</span>}
                  </div>
                  <div className="mt-1"><MarketplaceBadge marketplace={c.shop.marketplace} name={c.shop.name} /></div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
      {id ? <Thread key={id} id={id} /> : <div className="hidden flex-1 items-center justify-center md:flex"><Empty icon={<MessagesSquare className="size-10" />} title="Оберіть чат" /></div>}
    </div>
  );
}

function Thread({ id }: { id: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [text, setText] = useState('');
  const bottom = useRef<HTMLDivElement>(null);
  const conv = useQuery({ queryKey: ['conversation', id], queryFn: () => api<ConversationDetail>(`/conversations/${id}`) });
  const messages = useQuery({ queryKey: ['messages', id], queryFn: () => api<Message[]>(`/conversations/${id}/messages`), refetchInterval: 8_000 });

  const read = useMutation({
    mutationFn: () => api(`/conversations/${id}/read`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['conversations'] }),
  });
  useEffect(() => {
    if (conv.data && conv.data.unreadCount > 0) read.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conv.data?.id, conv.data?.unreadCount]);
  useEffect(() => {
    // Newer browsers return a Promise here; never let it become the effect's cleanup.
    void bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages.data?.length]);

  const send = useMutation({
    mutationFn: (body: string) => api<Message>(`/conversations/${id}/messages`, { method: 'POST', body: { body } }),
    onSuccess: () => {
      setText('');
      void qc.invalidateQueries({ queryKey: ['messages', id] });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: (e) => {
      toast(errorMessage(e), 'error');
      void qc.invalidateQueries({ queryKey: ['messages', id] });
    },
  });
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && text.trim()) {
      e.preventDefault();
      send.mutate(text.trim());
    }
  };

  const c = conv.data;
  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-3 md:px-5">
          <Link to="/inbox" className="btn-ghost size-10 shrink-0 p-0 md:hidden" aria-label="До списку чатів"><ArrowLeft className="size-5" /></Link>
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{c?.title}</div>
            {c && <MarketplaceBadge marketplace={c.shop.marketplace} name={c.shop.name} />}
          </div>
          {c?.customer && <Link to={`/customers/${c.customer.id}`} className="btn-secondary shrink-0 xl:hidden">Клієнт</Link>}
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto bg-slate-50 px-3 py-4 md:px-5">
          {messages.isPending ? <Loading /> : messages.data?.map((m) => <Bubble key={m.id} m={m} />)}
          <div ref={bottom} />
        </div>
        <div className="border-t border-slate-100 p-3">
          <div className="flex items-end gap-2">
            <textarea
              className="input max-h-40 min-h-10 resize-none"
              rows={1}
              placeholder="Відповідь покупцю…"
              title="Enter: надіслати, Shift+Enter: новий рядок"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
            />
            <button className="btn-primary h-10 md:h-9" disabled={!text.trim() || send.isPending} onClick={() => send.mutate(text.trim())} aria-label="Надіслати">
              <Send className="size-4" />
            </button>
          </div>
        </div>
      </div>
      <div className="hidden w-72 shrink-0 overflow-y-auto xl:block border-l border-slate-200 p-4">
        <div className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">Клієнт</div>
        {c?.customer ? (
          <div className="space-y-1 text-sm">
            <Link to={`/customers/${c.customer.id}`} className="font-medium text-brand-700 hover:underline">{c.customer.name}</Link>
            <div>{fmtPhone(c.customer.phone)}</div>
            <div className="py-1"><Messengers phone={c.customer.phone} /></div>
            <BuyerHistory buyer={c.customer.buyer} />
            <div className="pt-3 text-xs font-medium tracking-wide text-slate-500 uppercase">Останні замовлення</div>
            {c.customer.orders.length === 0 && <div className="text-slate-500">Немає</div>}
            {c.customer.orders.map((o) => (
              <Link key={o.id} to={`/orders/${o.id}`} className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-2 hover:bg-slate-50">
                <div>
                  <div className="font-medium">{o.number}</div>
                  <div className="text-xs text-slate-500 tabular">{fmtMoney(o.total, true)}</div>
                </div>
                <StatusBadge status={o.status} />
              </Link>
            ))}
          </div>
        ) : (
          <div className="text-sm text-slate-500">Клієнта ще не визначено: маркетплейс не передав телефон.</div>
        )}
      </div>
    </>
  );
}

function Bubble({ m }: { m: Message }) {
  const mine = m.direction === 'OUTBOUND';
  if (m.kind === 'CONTEXT') {
    const p = m.payload as { itemType?: string; itemId?: number; imageUrl?: string } | null;
    return (
      <div className="flex justify-center">
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
          {p?.imageUrl ? <img src={p.imageUrl} alt="" className="size-8 rounded object-cover" /> : <Package className="size-4" />}
          {p?.itemType === 'order' ? `Замовлення #${p.itemId}` : `Товар #${p?.itemId ?? ''}`}
          {m.body && <span>· {m.body}</span>}
        </div>
      </div>
    );
  }
  if (!m.body && m.kind !== 'ATTACHMENT') return null;
  return (
    <div className={clsx('flex', mine && 'justify-end')}>
      <div className={clsx('max-w-[85%] md:max-w-[70%] rounded-2xl px-3.5 py-2 text-sm', mine ? 'rounded-br-md bg-brand-700 text-white' : 'rounded-bl-md bg-white text-slate-800 ring-1 ring-slate-200')}>
        {m.body && <div className="whitespace-pre-wrap">{m.body}</div>}
        {m.kind === 'ATTACHMENT' &&
          ((m.payload as { attachments?: { name: string; url: string | null }[] } | null)?.attachments ?? []).map((a, i) => (
            <a key={i} href={a.url ?? undefined} target="_blank" rel="noreferrer" className="block underline">📎 {a.name}</a>
          ))}
        <div className={clsx('mt-0.5 flex items-center justify-end gap-1 text-[11px]', mine ? 'text-blue-100' : 'text-slate-400')}>
          {m.delivery === 'FAILED' && <><AlertCircle className="size-3 text-red-300" /> не доставлено ·</>}
          {m.delivery === 'PENDING' && <>надсилається ·</>}
          {new Date(m.sentAt).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}
        </div>
      </div>
    </div>
  );
}
