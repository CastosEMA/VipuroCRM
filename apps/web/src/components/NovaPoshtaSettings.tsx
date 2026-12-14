import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { hasRole } from '../lib/format';
import type { PostSender, Shop } from '../lib/types';
import { SenderDialog, useSenders } from './PostSender';
import { Badge, ErrorNote, Loading, useToast } from './ui';

/** Who parcels are sent from. One is enough for most; more are for several legal entities or suppliers. */
export function NovaPoshtaSettings() {
  const { role } = useAuth();
  const admin = hasRole(role, 'ADMIN');
  const senders = useSenders();
  const shops = useQuery({ queryKey: ['shops'], queryFn: () => api<Shop[]>('/shops'), enabled: admin });
  const [editing, setEditing] = useState<PostSender | 'new' | null>(null);
  if (!admin) return null;
  return (
    <section className="mt-8">
      <h2 className="text-base font-semibold">Нова Пошта</h2>
      <p className="mb-3 text-sm text-slate-500">Від кого їдуть посилки. Загальний відправник працює для всіх магазинів, а свій для окремого вибирається в «Магазинах».</p>
      <div className="card max-w-2xl divide-y divide-slate-100">
        {senders.isPending ? <Loading /> : <ErrorNote error={senders.error} />}
        {senders.data?.map((s) => <Row key={s.id} s={s} many={senders.data.length > 1} shops={shops.data?.filter((x) => x.postSenderId === s.id).map((x) => x.name) ?? []} onEdit={() => setEditing(s)} />)}
        {senders.data && (
          <div className="p-4">
            <button className={senders.data.length ? 'btn-secondary' : 'btn-primary'} onClick={() => setEditing('new')}><Plus className="size-4" /> {senders.data.length ? 'Додати відправника' : 'Підключити Нову Пошту'}</button>
          </div>
        )}
      </div>
      {editing && <SenderDialog sender={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function Row({ s, many, shops, onEdit }: { s: PostSender; many: boolean; shops: string[]; onEdit: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['np'] });
    void qc.invalidateQueries({ queryKey: ['shops'] });
  };
  const options = { onSuccess: done, onError: (e: Error) => toast(errorMessage(e), 'error') };
  const makeDefault = useMutation({ mutationFn: () => api(`/nova-poshta/senders/${s.id}`, { method: 'PATCH', body: { isDefault: true } }), ...options });
  const remove = useMutation({ mutationFn: () => api(`/nova-poshta/senders/${s.id}`, { method: 'DELETE' }), ...options });
  const question = `Прибрати відправника «${s.name}»? Створені ТТН залишаться в Новій Пошті, але видалити їх із CRM уже не можна буде.${shops.length ? ` Магазини ${shops.map((x) => `«${x}»`).join(', ')} перейдуть на загального відправника.` : ''}`;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 text-sm">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex items-center gap-2 font-medium">{s.name}{many && s.isDefault && <Badge className="bg-slate-100 text-slate-700">Загальний</Badge>}</div>
        <div className={s.ready ? 'text-slate-500' : 'text-amber-700'}>{s.ready ? `${s.cityName}, ${s.warehouseName}` : 'Виберіть відділення, з якого відправляєте'}</div>
        {shops.length > 0 && <div className="text-xs text-slate-500">Магазини: {shops.join(', ')}</div>}
      </div>
      <div className="flex flex-wrap gap-1">
        {!s.isDefault && <button className="btn-ghost" disabled={makeDefault.isPending} onClick={() => makeDefault.mutate()}>Зробити загальним</button>}
        <button className="btn-secondary" onClick={onEdit}>Змінити</button>
        <button className="btn-ghost text-red-600" disabled={remove.isPending} onClick={() => confirm(question) && remove.mutate()}>Прибрати</button>
      </div>
    </div>
  );
}
