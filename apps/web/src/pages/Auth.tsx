import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { AuthShell, PasswordInput } from '../components/AuthShell';
import { ErrorNote, Field } from '../components/ui';
import { useAuth } from '../lib/auth';

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const { login, register } = useAuth();
  const [form, setForm] = useState({ organizationName: '', name: '', email: '', password: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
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
    <AuthShell>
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
            <PasswordInput minLength={mode === 'register' ? 10 : 1} value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </Field>
          <ErrorNote error={error} />
          <button className="btn-primary w-full py-2" disabled={busy}>
            {mode === 'login' ? 'Увійти' : 'Створити компанію'}
          </button>
          {mode === 'login' && (
            <div className="text-center text-sm">
              <Link className="font-medium text-brand-700" to="/forgot-password" state={{ email: form.email }}>Забули пароль?</Link>
            </div>
          )}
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
    </AuthShell>
  );
}
