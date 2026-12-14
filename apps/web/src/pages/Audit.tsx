import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Empty, Loading, PageHeader, Pagination } from '../components/ui';
import { api } from '../lib/api';
import { fmtDate } from '../lib/format';
import type { Member, Page } from '../lib/types';

interface Entry {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  data: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
}

const ACTION_LABEL: Record<string, string> = {
  'support.signed_in': 'Адміністратор сервісу зайшов в акаунт',
  'organization.created': 'Створено організацію',
  'organization.renamed': 'Перейменовано організацію',
  'member.added': 'Додано учасника',
  'member.role_changed': 'Змінено роль',
  'member.removed': 'Видалено учасника',
  'telegram.connected': 'Підключено сповіщення в Telegram',
  'telegram.disconnected': 'Вимкнено сповіщення в Telegram',
  'shop.connected': 'Підключено магазин',
  'shop.updated': 'Змінено магазин',
  'shop.deleted': 'Видалено магазин',
  'order.status_changed': 'Змінено статус замовлення',
  'post.connected': 'Додано відправника Нової Пошти',
  'post.updated': 'Змінено відправника Нової Пошти',
  'post.disconnected': 'Прибрано відправника Нової Пошти',
  'waybill.created': 'Створено ТТН',
  'waybill.deleted': 'Видалено ТТН',
  'customer.created': 'Створено клієнта',
  'customer.updated': 'Змінено клієнта',
  'product.created': 'Створено товар',
  'product.updated': 'Змінено товар',
  'stock.adjusted': 'Змінено залишок',
  'listing.linked': "Прив'язано товар маркетплейсу",
  'listing.not_same': 'Позначено, що це різні товари',
  'organization.match_sharing': 'Змінено участь у спільній базі товарів',
};

export function AuditPage() {
  const [page, setPage] = useState(1);
  const log = useQuery({ queryKey: ['audit', page], queryFn: () => api<Page<Entry>>('/audit-log', { query: { page, pageSize: 50 } }), placeholderData: keepPreviousData });
  const members = useQuery({ queryKey: ['members'], queryFn: () => api<Member[]>('/organization/members') });
  const who = (id: string | null) => members.data?.find((m) => m.user.id === id)?.user.name ?? (id ? 'Колишній учасник' : 'Система');
  return (
    <>
      <PageHeader title="Журнал дій" subtitle="Хто, що і коли змінив в організації" />
      <div className="card">
        {log.isPending ? (
          <Loading />
        ) : !log.data?.items.length ? (
          <Empty title="Поки що порожньо" hint="Тут з'являтимуться зміни статусів, залишків, магазинів і команди." />
        ) : (
          <table className="rows w-full">
            <thead className="bg-slate-50/60"><tr><th className="th">Коли</th><th className="th">Хто</th><th className="th">Дія</th><th className="th">Деталі</th></tr></thead>
            <tbody>
              {log.data?.items.map((e) => (
                <tr key={e.id} className="border-t border-slate-100 align-top">
                  <td className="td full whitespace-nowrap text-slate-500">{fmtDate(e.createdAt)}</td>
                  <td className="td">{e.data.support ? 'Адміністратор сервісу' : who(e.userId)}</td>
                  <td className="td">{ACTION_LABEL[e.action] ?? e.action}</td>
                  <td className="td max-w-md truncate max-md:max-w-full font-mono text-xs text-slate-500">{Object.keys(e.data).length ? JSON.stringify(e.data) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!!log.data?.items.length && <Pagination page={page} pageSize={log.data.pageSize} total={log.data.total} onPage={setPage} />}
      </div>
    </>
  );
}
