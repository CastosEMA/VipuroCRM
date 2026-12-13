import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { AuthShell, PasswordInput } from '../components/AuthShell';
import { ErrorNote, Field } from '../components/ui';
import { api, setAccessToken } from '../lib/api';

const toLogin = (text: string) => (
  <div className="text-center text-sm">
    <Link className="font-medium text-brand-700" to="/login">{text}</Link>
  </div>
);

export function ForgotPasswordPage() {
  const [email, setEmail] = useState((useLocation().state as { email?: string } | null)?.email ?? '');
  const m = useMutation({ mutationFn: () => api('/auth/forgot-password', { method: 'POST', body: { email } }) });
  return (
    <AuthShell>
      <form onSubmit={(e) => { e.preventDefault(); m.mutate(); }} className="card space-y-3.5 p-6">
        <h1 className="text-base font-semibold">Відновлення пароля</h1>
        {m.isSuccess ? (
          <p className="text-sm text-slate-600">Якщо акаунт <b className="break-all">{email}</b> існує, ми надіслали туди лист із посиланням. Воно діє одну годину. Не бачите листа – перевірте «Спам».</p>
        ) : (
          <>
            <Field label="Email" hint="Надішлемо посилання, щоб задати новий пароль">
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
            </Field>
            <ErrorNote error={m.error} />
            <button className="btn-primary w-full py-2" disabled={m.isPending}>Надіслати посилання</button>
          </>
        )}
        {toLogin('Повернутися до входу')}
      </form>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [token] = useState(() => window.location.hash.slice(1));
  const [password, setPassword] = useState('');
  // Keep the one-time token out of the address bar and browser history.
  useEffect(() => window.history.replaceState(window.history.state, '', window.location.pathname), []);
  const m = useMutation({
    mutationFn: () => api('/auth/reset-password', { method: 'POST', body: { token, newPassword: password } }),
    onSuccess: () => setAccessToken(null), // every session of this account has just been closed
  });
  return (
    <AuthShell>
      <form onSubmit={(e) => { e.preventDefault(); m.mutate(); }} className="card space-y-3.5 p-6">
        <h1 className="text-base font-semibold">Новий пароль</h1>
        {m.isSuccess ? (
          <>
            <p className="text-sm text-slate-600">Пароль змінено. На всіх пристроях треба увійти заново.</p>
            {toLogin('Увійти')}
          </>
        ) : !token ? (
          <>
            <p className="text-sm text-slate-600">Відкрийте посилання з листа ще раз або запросіть новий лист.</p>
            <div className="text-center text-sm"><Link className="font-medium text-brand-700" to="/forgot-password">Запросити новий лист</Link></div>
          </>
        ) : (
          <>
            <Field label="Новий пароль" hint="Щонайменше 10 символів">
              <PasswordInput minLength={10} maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </Field>
            <ErrorNote error={m.error} />
            <button className="btn-primary w-full py-2" disabled={m.isPending}>Зберегти пароль</button>
            {m.isError && <div className="text-center text-sm"><Link className="font-medium text-brand-700" to="/forgot-password">Запросити новий лист</Link></div>}
          </>
        )}
      </form>
    </AuthShell>
  );
}
