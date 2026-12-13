import clsx from 'clsx';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { fmtMonth } from '../lib/format';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const key = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
const NAMES = Array.from({ length: 12 }, (_, i) => cap(new Date(2026, i, 1).toLocaleDateString('uk-UA', { month: 'long' })));

/** A button that opens a year of months. Months are "2026-11"; those before `first` or ahead of today cannot be chosen. */
export function MonthPicker({ value, first, onChange }: { value: string; first: string; onChange: (month: string) => void }) {
  const now = new Date();
  const last = key(now.getFullYear(), now.getMonth() + 1);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(now.getFullYear());
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  const toggle = () => {
    setYear(Number((value || last).slice(0, 4)));
    setOpen(!open);
  };
  const arrow = 'flex size-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:invisible max-md:size-10';

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        className={clsx('flex h-full items-center gap-1.5 rounded-md px-3 py-1 text-sm whitespace-nowrap max-md:py-2', value ? 'bg-slate-900 text-white' : open ? 'bg-slate-100 text-slate-900' : 'text-slate-600 hover:bg-slate-50')}
      >
        <CalendarDays className="size-4" /> {value ? cap(fmtMonth(value)) : 'Місяць'}
      </button>
      {open && (
        <div role="dialog" aria-label="Вибір місяця" className="absolute top-full right-0 z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className={arrow} disabled={year <= Number(first.slice(0, 4))} onClick={() => setYear(year - 1)} aria-label="Попередній рік"><ChevronLeft className="size-4" /></button>
            <div className="text-sm font-semibold tabular">{year}</div>
            <button type="button" className={arrow} disabled={year >= now.getFullYear()} onClick={() => setYear(year + 1)} aria-label="Наступний рік"><ChevronRight className="size-4" /></button>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {NAMES.map((name, i) => {
              const month = key(year, i + 1);
              const selected = month === value;
              return (
                <button
                  key={month}
                  type="button"
                  disabled={month < first || month > last}
                  aria-pressed={selected}
                  onClick={() => { onChange(month); setOpen(false); }}
                  className={clsx('rounded-lg py-2 text-center text-sm max-md:py-2.5 disabled:text-slate-300', selected ? 'bg-slate-900 font-medium text-white' : 'text-slate-700 enabled:hover:bg-slate-100', month === last && !selected && 'font-semibold text-brand-700')}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
