import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge, ErrorNote, Field, Loading, Modal, PageHeader, useToast } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ROLE_LABEL, fmtRelative, hasRole } from '../lib/format';
import type { Member, Role } from '../lib/types';

const ROLES: Role[] = ['OWNER', 'ADMIN', 'MANAGER', 'OPERATOR'];
const ROLE_HINT: Record<Role, string> = {
  OWNER: 'Усе, включно з видаленням магазинів і керуванням власниками',
  ADMIN: 'Магазини, токени, команда, журнал дій',
  MANAGER: 'Товари, склад, запуск синхронізації + усе, що оператор',
  OPERATOR: 'Обробка замовлень і чатів',
};

export function TeamPage() {
  const { role, me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const members = useQuery({ queryKey: ['members'], queryFn: () => api<Member[]>('/organization/members') });
  const [adding, setAdding] = useState(false);
  const isAdmin = hasRole(role, 'ADMIN');

  const changeRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => api(`/organization/members/${id}`, { method: 'PATCH', body: { role } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['members'] }); toast('Роль змінено'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/organization/members/${id}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['members'] }); toast('Учасника видалено'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <>
      <PageHeader title="Команда" actions={isAdmin && <button className="btn-primary" onClick={() => setAdding(true)}><Plus className="size-4" /> Додати учасника</button>} />
      <div className="card">
        {members.isPending ? (
          <Loading />
        ) : (
          <table className="rows w-full">
            <thead className="bg-slate-50/60"><tr><th className="th">Учасник</th><th className="th">Роль</th><th className="th">Останній вхід</th><th className="th" /></tr></thead>
            <tbody>
              {members.data?.map((m) => {
                const self = m.user.id === me?.user.id;
                return (
                  <tr key={m.id} className="border-t border-slate-100">
                    <td className="td full"><div className="font-medium">{m.user.name} {self && <Badge className="bg-slate-100 text-slate-600 ring-slate-200">ви</Badge>}</div><div className="text-xs text-slate-500">{m.user.email}</div></td>
                    <td className="td">
                      {isAdmin && !self ? (
                        <select className="input w-44 py-1" value={m.role} onChange={(e) => changeRole.mutate({ id: m.id, role: e.target.value as Role })}>
                          {ROLES.filter((r) => r !== 'OWNER' || role === 'OWNER').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                        </select>
                      ) : (
                        ROLE_LABEL[m.role]
                      )}
                    </td>
                    <td className="td text-sm text-slate-500">{m.user.lastLoginAt ? fmtRelative(m.user.lastLoginAt) : 'ще не входив'}</td>
                    <td className="td end text-right">
                      {(isAdmin || self) && (
                        <button className="btn-ghost py-1 text-xs text-red-600" onClick={() => confirm(self ? 'Вийти з організації?' : `Видалити ${m.user.name} з команди?`) && remove.mutate(m.id)}>
                          {self ? 'Вийти' : 'Видалити'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {ROLES.map((r) => (
          <div key={r} className="card p-4">
            <div className="text-sm font-medium">{ROLE_LABEL[r]}</div>
            <div className="mt-1 text-xs text-slate-500">{ROLE_HINT[r]}</div>
          </div>
        ))}
      </div>
      <AddMember open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

function AddMember({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { role } = useAuth();
  const [f, setF] = useState({ name: '', email: '', role: 'OPERATOR' as Role });
  const [password, setPassword] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => api<{ temporaryPassword?: string }>('/organization/members', { method: 'POST', body: f }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['members'] });
      if (r.temporaryPassword) setPassword(r.temporaryPassword);
      else close();
    },
  });
  const close = () => {
    setPassword(null);
    setF({ name: '', email: '', role: 'OPERATOR' });
    m.reset();
    onClose();
  };
  return (
    <Modal open={open} onClose={close} title="Новий учасник" footer={password ? <button className="btn-primary" onClick={close}>Готово</button> : <><button className="btn-secondary" onClick={close}>Скасувати</button><button className="btn-primary" disabled={!f.name || !f.email || m.isPending} onClick={() => m.mutate()}>Додати</button></>}>
      {password ? (
        <div className="space-y-2 text-sm">
          <p>Акаунт створено. Передайте учаснику тимчасовий пароль. <b>Він показується лише один раз.</b></p>
          <div className="rounded-lg bg-slate-100 px-3 py-2 font-mono text-base select-all">{password}</div>
          <p className="text-slate-500">Після входу учасник може змінити пароль.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <Field label="Ім'я"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Роль" hint={ROLE_HINT[f.role]}>
            <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
              {ROLES.filter((r) => r !== 'OWNER' || role === 'OWNER').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </Field>
          <ErrorNote error={m.error} />
        </div>
      )}
    </Modal>
  );
}
