import { Eye, EyeOff } from 'lucide-react';
import { useState, type InputHTMLAttributes, type ReactNode } from 'react';

export function AuthShell({ children }: { children: ReactNode }) {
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
        {children}
      </div>
    </div>
  );
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false);
  const label = shown ? 'Сховати пароль' : 'Показати пароль';
  return (
    <div className="relative">
      <input {...props} className="input pr-10" type={shown ? 'text' : 'password'} required />
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          setShown((v) => !v);
        }}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-600"
        aria-label={label}
        title={label}
      >
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}
