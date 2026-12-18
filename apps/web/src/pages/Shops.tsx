import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CheckCircle2, KeyRound, Lock, LockOpen, Pause, Pencil, Play, Plus, RefreshCw, Store, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { HelpButton, Hint } from '../components/Hint';
import { SenderDialog, senderLabel, useSenders } from '../components/PostSender';
import { Badge, Empty, ErrorNote, Field, Loading, MarketplaceLogo, Modal, PageHeader, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { MARKETPLACE_LABEL, fmtRelative, hasRole, shopLabel } from '../lib/format';
import type { Marketplace, MarketplaceInfo, Offer, PricePreset, Shop, SyncRun } from '../lib/types';

const KIND_LABEL: Record<SyncRun['kind'], string> = { ORDERS: 'Замовлення', CONVERSATIONS: 'Чати', LISTINGS: 'Товари' };

const TOKEN_HINT: Partial<Record<Marketplace, string>> = {
  PROM: 'Кабінет Prom → Налаштування → Управління API-токенами. Потрібні права на замовлення, повідомлення та товари. Токен зберігається зашифрованим.',
  ROZETKA: 'Кабінет продавця Rozetka → Налаштування → Безпека API → Генерувати API-токен. Роль має бачити замовлення, чати й товари. Пароль від кабінету не потрібен, токен зберігається зашифрованим.',
};

export function ShopsPage() {
  const { role } = useAuth();
  const shops = useQuery({ queryKey: ['shops'], queryFn: () => api<Shop[]>('/shops'), refetchInterval: 15_000 });
  const [connecting, setConnecting] = useState(false);
  const isAdmin = hasRole(role, 'ADMIN');

  return (
    <>
      <PageHeader
        title="Магазини"
        subtitle="Підключайте скільки завгодно магазинів, у тому числі кілька на одному маркетплейсі"
        actions={isAdmin && <button className="btn-primary" onClick={() => setConnecting(true)}><Plus className="size-4" /> Підключити магазин</button>}
      />
      {shops.isPending ? (
        <Loading />
      ) : !shops.data?.length ? (
        <div className="card">
          <Empty icon={<Store className="size-10" />} title="Жодного магазину ще не підключено" hint="Підключіть Prom.ua або Rozetka за API-токеном: замовлення, чати й товари почнуть синхронізуватися за хвилину." action={isAdmin && <button className="btn-primary" onClick={() => setConnecting(true)}>Підключити магазин</button>} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {shops.data.map((s) => <ShopCard key={s.id} shop={s} />)}
        </div>
      )}
      <ConnectShop open={connecting} onClose={() => setConnecting(false)} />
    </>
  );
}

/** What each button of a shop card does, for the hover hints and for the "?" on phones. */
function shopHelp(shop: Shop) {
  const mp = MARKETPLACE_LABEL[shop.marketplace];
  return {
    rename: `Змінити назву, під якою ви бачите цей магазин у CRM. На ${mp} назва залишиться як була.`,
    sync: `Забрати з ${mp} нові замовлення, чати й товари прямо зараз.${shop.syncEnabled ? ' CRM робить це й сама: чати щохвилини, замовлення раз на 2 хвилини, товари щогодини.' : ''}${shop.autoPushStock ? ' Після цього передасть туди залишки.' : ` На ${mp} нічого не змінює.`}`,
    test: `Перевірити, чи пускає ${mp} цю CRM. Нічого не завантажує й не змінює.`,
    token: `Токен – це ключ, з яким CRM заходить у ваш магазин на ${mp}. Натисніть, щоб замінити його, якщо старий перестав діяти.`,
    toggle: shop.syncEnabled
      ? `CRM перестане сама забирати дані з ${mp}, сповіщень про нове теж не буде. Магазин на ${mp} працює як завжди, дані в CRM залишаються.`
      : `CRM знову сама забиратиме замовлення, чати й товари з ${mp}.`,
    remove: `Прибрати магазин і всі його замовлення, чати й товари з CRM. На ${mp} нічого не зміниться.`,
    lock: shop.writeLocked
      ? `Дозволити CRM міняти на ${mp} ціни, залишки, статуси й ТТН.`
      : `Заборонити CRM будь-що міняти на ${mp}, крім відповідей у чатах.`,
    preset: `Правило, за яким CRM рахує ціну для цього магазину з ціни каталогу. Наприклад, «+10% і комісія зверху». Сам вибір нічого не міняє на ${mp}.`,
    sender: `Від кого їдуть посилки цього магазину: який ключ Нової Пошти й відділення. «Загальний» один на всі магазини, його видно в «Налаштуваннях».`,
    done: `Нова Пошта каже, що посилку забрали, і CRM ставить замовленню «Виконано» на ${mp}.${shop.writeLocked ? ' Щоб увімкнути, спершу відкрийте магазин для змін.' : ''}`,
    tracking: `Магазин закрито від змін, але номер ТТН, створеної в CRM або вписаної вручну, CRM передасть на ${mp}, як у кабінеті. Більше нічого не міняє: ні цін, ні залишків, ні статусів.`,
    stock: `Після кожного оновлення замовлень CRM сама ставить на ${mp} кількість із вашого складу. Ціни не змінює.${shop.writeLocked ? ' Щоб увімкнути, спершу відкрийте магазин для змін.' : ''}`,
  };
}

function ShopCard({ shop }: { shop: Shop }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { role } = useAuth();
  const [renameOpen, setRenameOpen] = useState(false);
  const [tokenOpen, setTokenOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['shops'] });
  const help = shopHelp(shop);
  const [isManager, isAdmin, isOwner] = [hasRole(role, 'MANAGER'), hasRole(role, 'ADMIN'), hasRole(role, 'OWNER')];

  const sync = useMutation({ mutationFn: () => api(`/shops/${shop.id}/sync`, { method: 'POST', body: {} }), onSuccess: () => { toast('Синхронізацію запущено'); setTimeout(refresh, 3000); }, onError: (e) => toast(errorMessage(e), 'error') });
  const toggle = useMutation({ mutationFn: () => api(`/shops/${shop.id}`, { method: 'PATCH', body: { syncEnabled: !shop.syncEnabled } }), onSuccess: refresh, onError: (e) => toast(errorMessage(e), 'error') });
  const test = useMutation({
    mutationFn: () => api<{ ok: boolean; error?: string }>(`/shops/${shop.id}/test`, { method: 'POST' }),
    onSuccess: (r) => { toast(r.ok ? 'З’єднання працює' : `Помилка: ${r.error}`, r.ok ? 'ok' : 'error'); refresh(); },
  });

  const health =
    shop.status === 'AUTH_ERROR'
      ? { tone: 'bg-red-50 text-red-700', text: 'Токен недійсний' }
      : !shop.syncEnabled
        ? { tone: 'bg-slate-100 text-slate-600', text: 'Синхронізацію вимкнено' }
        : shop.lastError
          ? { tone: 'bg-amber-50 text-amber-800', text: 'Є помилки' }
          : { tone: 'bg-emerald-50 text-emerald-700', text: 'Працює' };

  return (
    <div className="card">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <MarketplaceLogo marketplace={shop.marketplace} className="size-9" />
          <div className="min-w-0">
            <div className="flex items-center gap-1 font-semibold">
              <span className="min-w-0 break-words">{shop.name}</span>
              {isAdmin && <Hint text={help.rename}><button className="btn-ghost shrink-0 p-1.5 text-slate-400" onClick={() => setRenameOpen(true)} aria-label="Змінити назву"><Pencil className="size-3.5" /></button></Hint>}
            </div>
            <div className="mt-0.5 text-xs text-slate-500">
              {shop._count?.orders ?? 0} замовлень · {shop._count?.conversations ?? 0} чатів · {shop._count?.listings ?? 0} товарів
            </div>
          </div>
        </div>
        <Badge className={health.tone}>{health.text}</Badge>
      </div>
      {shop.lastError && <div className="border-b border-slate-100 bg-red-50/50 px-4 py-2 text-xs break-words text-red-700">{shop.lastError}</div>}
      <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100">
        {(['ORDERS', 'CONVERSATIONS', 'LISTINGS'] as const).map((k) => {
          const run = shop.lastRuns?.find((r) => r.kind === k);
          return (
            <div key={k} className="px-3 py-3 sm:px-4">
              <div className="text-xs text-slate-500">{KIND_LABEL[k]}</div>
              {run ? (
                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-sm">
                  {run.status === 'SUCCEEDED' ? <CheckCircle2 className="size-3.5 text-emerald-600" /> : run.status === 'FAILED' ? <XCircle className="size-3.5 text-red-600" /> : <RefreshCw className="size-3.5 animate-spin text-slate-400" />}
                  <span>{fmtRelative(run.finishedAt ?? run.startedAt)}</span>
                  {run.created + run.updated > 0 && <Hint text={`Востаннє: нових ${run.created}, оновлено ${run.updated}`}><span className="text-xs text-slate-500">+{run.created}/{run.updated}</span></Hint>}
                </div>
              ) : (
                <div className="mt-0.5 text-sm text-slate-400">ще не було</div>
              )}
            </div>
          );
        })}
      </div>
      <ShopLock shop={shop} onSaved={refresh} />
      {hasRole(role, 'ADMIN') && <ShopSelling shop={shop} onSaved={refresh} />}
      <div className="flex flex-wrap gap-2 p-3">
        {isManager && <Hint text={help.sync}><button className="btn-secondary" disabled={sync.isPending} onClick={() => sync.mutate()}><RefreshCw className="size-3.5" /> Синхронізувати</button></Hint>}
        {isAdmin && (
          <>
            <Hint text={help.test}><button className="btn-secondary" onClick={() => test.mutate()} disabled={test.isPending}>Перевірити</button></Hint>
            <Hint text={help.token}><button className="btn-secondary" onClick={() => setTokenOpen(true)}><KeyRound className="size-3.5" /> Токен</button></Hint>
            <Hint text={help.toggle}><button className="btn-secondary" onClick={() => toggle.mutate()}>{shop.syncEnabled ? <><Pause className="size-3.5" /> Пауза</> : <><Play className="size-3.5" /> Увімкнути</>}</button></Hint>
          </>
        )}
        {isManager && (
          <HelpButton
            title="Що роблять ці кнопки"
            items={[
              ...(isAdmin ? [{ name: 'Олівець', text: help.rename }] : []),
              { name: 'Синхронізувати', text: help.sync },
              ...(isAdmin ? [{ name: 'Перевірити', text: help.test }, { name: 'Токен', text: help.token }, { name: shop.syncEnabled ? 'Пауза' : 'Увімкнути', text: help.toggle }] : []),
              ...(isOwner || (isAdmin && !shop.writeLocked) ? [{ name: shop.writeLocked ? 'Відкрити' : 'Закрити', text: help.lock }] : []),
              ...(isAdmin ? [{ name: 'Пресет цін', text: help.preset }, { name: 'Передавати залишки автоматично', text: help.stock }] : []),
              ...(isOwner ? [{ name: 'Кошик', text: help.remove }] : []),
            ]}
          />
        )}
        {isOwner && <Hint text={help.remove} className="ml-auto"><button className="btn-ghost text-red-600" onClick={() => setDeleteOpen(true)} aria-label="Видалити"><Trash2 className="size-4" /></button></Hint>}
      </div>
      {renameOpen && <RenameDialog shop={shop} onClose={() => setRenameOpen(false)} />}
      <TokenDialog shop={shop} open={tokenOpen} onClose={() => setTokenOpen(false)} />
      <DeleteDialog shop={shop} open={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </div>
  );
}

/** Every shop starts read-only; only the owner lets the CRM change it on the marketplace. */
function ShopLock({ shop, onSaved }: { shop: Shop; onSaved: () => void }) {
  const toast = useToast();
  const { role } = useAuth();
  const [asking, setAsking] = useState(false);
  const [sure, setSure] = useState(false);
  const close = () => { setAsking(false); setSure(false); };
  const save = useMutation({
    mutationFn: (writeLocked: boolean) => api(`/shops/${shop.id}`, { method: 'PATCH', body: { writeLocked } }),
    onSuccess: (_, writeLocked) => { onSaved(); close(); toast(writeLocked ? 'Магазин закрито від змін' : 'Магазин відкрито для змін'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <div className={clsx('flex items-center gap-3 border-b border-slate-100 px-4 py-3 text-sm', !shop.writeLocked && 'bg-amber-50/60')}>
      {shop.writeLocked ? <Lock className="size-4 shrink-0 text-emerald-600" /> : <LockOpen className="size-4 shrink-0 text-amber-600" />}
      <div className="min-w-0 flex-1">
        <div className="font-medium">{shop.writeLocked ? 'Закрито від змін' : 'Відкрито для змін'}</div>
        <div className="text-xs text-slate-500">{shop.writeLocked ? (shop.pushTracking ? 'CRM читає дані й відповідає в чатах, передає тільки номери ТТН' : 'CRM читає дані й відповідає в чатах, але не міняє ціни, залишки, статуси й ТТН') : 'CRM може міняти ціни, залишки, статуси й ТТН на маркетплейсі'}</div>
      </div>
      {shop.writeLocked
        ? hasRole(role, 'OWNER') && <Hint text={shopHelp(shop).lock}><button className="btn-secondary" onClick={() => setAsking(true)}>Відкрити</button></Hint>
        : hasRole(role, 'ADMIN') && <Hint text={shopHelp(shop).lock}><button className="btn-secondary" disabled={save.isPending} onClick={() => save.mutate(true)}>Закрити</button></Hint>}
      <Modal open={asking} onClose={close} title={`Відкрити «${shopLabel(shop)}» для змін?`} footer={<><button className="btn-secondary" onClick={close}>Скасувати</button><button className="btn-danger" disabled={!sure || save.isPending} onClick={() => save.mutate(false)}>Відкрити</button></>}>
        <div className="space-y-3 text-sm text-slate-600">
          <p>Дії працівників у CRM почнуть одразу змінювати справжній магазин: ціни, залишки, статуси замовлень і ТТН. Покупці це побачать.</p>
          <p>Саме відкриття нічого не відправляє. Закрити магазин знову можна будь-коли.</p>
          <label className="flex items-center gap-2 font-medium text-slate-800"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Розумію, що зміни підуть у справжній магазин</label>
        </div>
      </Modal>
    </div>
  );
}

/** Default price preset and opt-in stock push. */
function ShopSelling({ shop, onSaved }: { shop: Shop; onSaved: () => void }) {
  const toast = useToast();
  const { role } = useAuth();
  const [asking, setAsking] = useState(false);
  const [askingDone, setAskingDone] = useState(false);
  const [adding, setAdding] = useState(false);
  const senders = useSenders();
  const common = senders.data?.find((s) => s.isDefault);
  const presets = useQuery({ queryKey: ['pricing', 'presets'], queryFn: () => api<PricePreset[]>('/pricing/presets') });
  const plan = useQuery({ queryKey: ['pricing', 'plan', shop.id], queryFn: () => api<Offer[]>('/pricing/plan', { query: { shopId: shop.id } }), enabled: asking });
  const save = useMutation({
    mutationFn: (body: { presetId?: string | null; autoPushStock?: boolean; autoComplete?: boolean; pushTracking?: boolean; postSenderId?: string | null }) => api(`/shops/${shop.id}`, { method: 'PATCH', body }),
    onSuccess: () => { onSaved(); setAsking(false); setAskingDone(false); toast('Збережено'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const onSale = plan.data?.filter((o) => o.status === 'ACTIVE' || o.status === 'OUT_OF_STOCK') ?? [];
  const toZero = onSale.filter((o) => o.warnings.includes('ZERO_STOCK'));
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-100 px-4 py-3 text-sm">
      <label className="flex items-center gap-2"><Hint text={shopHelp(shop).preset}>Пресет цін</Hint>
        <select className="input w-44" value={shop.presetId ?? ''} disabled={save.isPending} onChange={(e) => save.mutate({ presetId: e.target.value || null })}>
          <option value="">без пресету</option>
          {presets.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2"><Hint text={shopHelp(shop).sender}>Нова Пошта</Hint>
        {common ? (
          <select className="input w-56" value={shop.postSenderId ?? ''} disabled={save.isPending} onChange={(e) => (e.target.value === 'new' ? setAdding(true) : save.mutate({ postSenderId: e.target.value || null }))}>
            <option value="">Загальний: {senderLabel(common)}</option>
            {senders.data?.map((s) => <option key={s.id} value={s.id}>{senderLabel(s)}</option>)}
            <option value="new">+ Інший ключ або відділення</option>
          </select>
        ) : <button className="btn-secondary" disabled={!senders.data} onClick={() => setAdding(true)}>Підключити</button>}
      </label>
      {adding && <SenderDialog onClose={() => setAdding(false)} onSaved={(s) => !s.isDefault && save.mutate({ postSenderId: s.id })} />}
      <Hint text={shopHelp(shop).stock}><label className={clsx('flex items-center gap-2', shop.writeLocked && 'text-slate-400')}><input type="checkbox" checked={shop.autoPushStock} disabled={save.isPending || shop.writeLocked} onChange={() => (shop.autoPushStock ? save.mutate({ autoPushStock: false }) : setAsking(true))} /> Передавати залишки автоматично</label></Hint>
      {shop.writeLocked && <Hint text={shopHelp(shop).tracking}><label className={clsx('flex items-center gap-2', !hasRole(role, 'OWNER') && !shop.pushTracking && 'text-slate-400')}><input type="checkbox" checked={shop.pushTracking} disabled={save.isPending || (!hasRole(role, 'OWNER') && !shop.pushTracking)} onChange={() => save.mutate({ pushTracking: !shop.pushTracking })} /> Передавати номери ТТН</label></Hint>}
      <Hint text={shopHelp(shop).done}><label className={clsx('flex items-center gap-2', shop.writeLocked && 'text-slate-400')}><input type="checkbox" checked={shop.autoComplete} disabled={save.isPending || shop.writeLocked} onChange={() => (shop.autoComplete ? save.mutate({ autoComplete: false }) : setAskingDone(true))} /> Посилку отримали, замовлення «Виконане»</label></Hint>
      <Modal open={askingDone} onClose={() => setAskingDone(false)} title="Закривати отримані замовлення?" footer={<><button className="btn-secondary" onClick={() => setAskingDone(false)}>Скасувати</button><button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate({ autoComplete: true })}>Увімкнути</button></>}>
        <div className="space-y-2 text-sm text-slate-600">
          <p>Коли Нова Пошта скаже, що покупець забрав посилку, CRM сама поставить замовленню «Виконано» на {MARKETPLACE_LABEL[shop.marketplace]}. Перевіряємо приблизно раз на пів години.</p>
          <p>Якщо у вас чек видається, коли замовлення виконане, він теж видаватиметься сам.</p>
          <p>Посилки, які забрали до цього моменту, CRM не чіпатиме.</p>
        </div>
      </Modal>
      <Modal open={asking} onClose={() => setAsking(false)} title="Передавати залишки автоматично?" footer={<><button className="btn-secondary" onClick={() => setAsking(false)}>Скасувати</button><button className="btn-primary" disabled={!plan.data || save.isPending} onClick={() => save.mutate({ autoPushStock: true })}>Увімкнути</button></>}>
        <div className="space-y-2 text-sm text-slate-600">
          <p>Після кожної синхронізації замовлень CRM оновлюватиме кількість у зв'язаних оголошеннях. Продали на одному маркетплейсі, на іншому стане менше. Ціни не змінюються.</p>
          {plan.isPending ? <p>Рахуємо…</p> : plan.error ? <ErrorNote error={plan.error} /> : (
            <p>Зараз зміниться оголошень: <b>{onSale.filter((o) => o.quantityChanged).length}</b>{toZero.length > 0 && <span className="text-amber-700">, з них зникнуть з продажу: <b>{toZero.length}</b>. Перевірте, чи правильні залишки в каталозі</span>}. <Link className="text-brand-700 hover:underline" to="/pricing">Подивитися</Link></p>
          )}
        </div>
      </Modal>
    </div>
  );
}

function ConnectShop({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const marketplaces = useQuery({ queryKey: ['marketplaces'], queryFn: () => api<MarketplaceInfo[]>('/marketplaces'), staleTime: Infinity });
  const [marketplace, setMarketplace] = useState<Marketplace>('PROM');
  const [name, setName] = useState('');
  const [token, setToken] = useState('');
  const m = useMutation({
    mutationFn: () => api('/shops', { method: 'POST', body: { marketplace, name, credentials: { apiToken: token.trim() } } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['shops'] });
      toast('Магазин підключено, перша синхронізація вже йде');
      setName('');
      setToken('');
      onClose();
    },
  });
  const selected = marketplaces.data?.find((x) => x.marketplace === marketplace);
  return (
    <Modal open={open} onClose={onClose} title="Підключити магазин" footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={!selected?.available || !name.trim() || token.length < 20 || m.isPending} onClick={() => m.mutate()}>{m.isPending ? 'Перевіряємо токен…' : 'Підключити'}</button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {marketplaces.data?.map((mp) => (
            <button
              key={mp.marketplace}
              disabled={!mp.available}
              onClick={() => setMarketplace(mp.marketplace)}
              className={clsx('rounded-lg border p-3 text-left text-sm', marketplace === mp.marketplace ? 'border-brand-500 ring-2 ring-brand-100' : 'border-slate-200', !mp.available && 'cursor-not-allowed opacity-50')}
            >
              <MarketplaceLogo marketplace={mp.marketplace} className="mb-2 size-7" />
              <div className="font-medium">{MARKETPLACE_LABEL[mp.marketplace]}</div>
              <div className="text-xs text-slate-500">{mp.available ? 'Доступно' : 'Незабаром'}</div>
            </button>
          ))}
        </div>
        <Field label="Назва магазину в CRM" hint="Як вам зручно. Змінити можна будь-коли, покупці її не бачать">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Напр. «Аксесуари»" />
        </Field>
        <Field label={`API-токен ${MARKETPLACE_LABEL[marketplace]}`} hint={TOKEN_HINT[marketplace]}>
          <input className="input font-mono" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        </Field>
        <ErrorNote error={m.error} />
      </div>
    </Modal>
  );
}

function TokenDialog({ shop, open, onClose }: { shop: Shop; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [token, setToken] = useState('');
  const m = useMutation({
    mutationFn: () => api(`/shops/${shop.id}`, { method: 'PATCH', body: { credentials: { apiToken: token.trim() } } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['shops'] }); toast('Токен оновлено'); setToken(''); onClose(); },
  });
  return (
    <Modal open={open} onClose={onClose} title={`Новий токен: ${shopLabel(shop)}`} footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={token.length < 20 || m.isPending} onClick={() => m.mutate()}>Зберегти</button></>}>
      <Field label="API-токен" hint="Поточний токен ніколи не показується. Новий буде перевірено перед збереженням.">
        <input className="input font-mono" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
      </Field>
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Modal>
  );
}

function RenameDialog({ shop, onClose }: { shop: Shop; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(shop.name);
  const next = name.trim();
  const m = useMutation({
    mutationFn: () => api(`/shops/${shop.id}`, { method: 'PATCH', body: { name: next } }),
    // The name is shown with orders, chats, listings and so on.
    onSuccess: () => { void qc.invalidateQueries(); toast('Назву змінено'); onClose(); },
  });
  const ready = Boolean(next) && next !== shop.name && !m.isPending;
  return (
    <Modal open onClose={onClose} title="Назва магазину" footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-primary" disabled={!ready} onClick={() => m.mutate()}>Зберегти</button></>}>
      <form onSubmit={(e) => { e.preventDefault(); if (ready) m.mutate(); }}>
        <Field label="Як називати цей магазин у CRM" hint={`Назву побачите ви й ваша команда: у замовленнях, чатах, товарах і сповіщеннях. На ${MARKETPLACE_LABEL[shop.marketplace]} нічого не зміниться.`}>
          <input className="input" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
      </form>
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Modal>
  );
}

function DeleteDialog({ shop, open, onClose }: { shop: Shop; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState('');
  const m = useMutation({ mutationFn: () => api(`/shops/${shop.id}`, { method: 'DELETE' }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['shops'] }); onClose(); } });
  return (
    <Modal open={open} onClose={onClose} title={`Видалити «${shopLabel(shop)}»?`} footer={<><button className="btn-secondary" onClick={onClose}>Скасувати</button><button className="btn-danger" disabled={confirm !== shop.name || m.isPending} onClick={() => m.mutate()}>Видалити назавжди</button></>}>
      <p className="mb-3 text-sm text-slate-600">
        Буде видалено магазин і <b>усі його замовлення ({shop._count?.orders ?? 0}), чати та товари</b> з CRM. Відновити не можна. У самому маркетплейсі нічого не зміниться.
      </p>
      <Field label={`Введіть «${shop.name}» для підтвердження`}><input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
      <div className="mt-3"><ErrorNote error={m.error} /></div>
    </Modal>
  );
}
