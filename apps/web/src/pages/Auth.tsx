import { Eye, EyeOff } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Field } from '../components/ui';
import { useAuth } from '../lib/auth';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth();
  const [form, setForm] = useState({ organizationName: '', name: '', email: '', password: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(form.email, form.password);
      else await register(form);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-9" />
          <div>
            <div className="text-lg font-semibold">Vipuro CRM</div>
            <div className="text-sm text-slate-500">Замовлення та чати з маркетплейсів в одному місці</div>
          </div>
        </div>
        <form onSubmit={submit} className="card space-y-3.5 p-6">
          <h1 className="text-base font-semibold">{mode === 'login' ? 'Вхід' : 'Реєстрація компанії'}</h1>
          {mode === 'register' && (
            <>
              <Field label="Назва компанії">
                <input className="input" required minLength={2} value={form.organizationName} onChange={set('organizationName')} />
              </Field>
              <Field label="Ваше ім'я">
                <input className="input" required value={form.name} onChange={set('name')} autoComplete="name" />
              </Field>
            </>
          )}
          <Field label="Email">
            <input className="input" type="email" required value={form.email} onChange={set('email')} autoComplete="email" />
          </Field>
          <Field label="Пароль" hint={mode === 'register' ? 'Щонайменше 10 символів' : undefined}>
            <div className="relative">
              <input
                className="input pr-10"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={mode === 'register' ? 10 : 1}
                value={form.password}
                onChange={set('password')}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              />
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  setShowPassword((v) => !v);
                }}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-600"
                aria-label={showPassword ? 'Сховати пароль' : 'Показати пароль'}
                title={showPassword ? 'Сховати пароль' : 'Показати пароль'}
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </Field>
          <ErrorNote error={error} />
          <button className="btn-primary w-full py-2" disabled={busy}>
            {mode === 'login' ? 'Увійти' : 'Створити компанію'}
          </button>
          <div className="text-center text-sm text-slate-500">
            {mode === 'login' ? (
              <>
                Немає акаунта? <Link className="font-medium text-brand-700" to="/register">Зареєструвати компанію</Link>
              </>
            ) : (
              <>
                Вже є акаунт? <Link className="font-medium text-brand-700" to="/login">Увійти</Link>
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
