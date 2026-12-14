import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { ErrorNote, Field } from './ui';

export interface Place {
  ref: string;
  name: string;
}

export function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** A Nova Poshta branch or parcel locker: first the town, then its number or street. */
export function WarehousePicker({ label, value, onChange }: { label: string; value: Place | null; onChange: (v: Place | null) => void }) {
  const [city, setCity] = useState<Place | null>(null);
  const [cityText, setCityText] = useState('');
  const [text, setText] = useState('');
  const cityQ = useDebounced(cityText.trim());
  const q = useDebounced(text.trim());
  const cities = useQuery({ queryKey: ['np', 'cities', cityQ], queryFn: () => api<Place[]>('/nova-poshta/cities', { query: { q: cityQ } }), enabled: !value && !city && cityQ.length > 1, staleTime: Infinity });
  const places = useQuery({
    queryKey: ['np', 'warehouses', city?.ref, q],
    queryFn: () => api<Place[]>('/nova-poshta/warehouses', { query: { cityRef: city!.ref, q } }),
    enabled: !value && Boolean(city),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

  if (value) {
    return (
      <div>
        <span className="label">{label}</span>
        <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <span className="min-w-0 break-words">{value.name}</span>
          <button type="button" className="shrink-0 text-brand-700 hover:underline" onClick={() => onChange(null)}>Змінити</button>
        </div>
      </div>
    );
  }
  const list = city ? places : cities;
  return (
    <div className="space-y-2">
      <Field label={label}>
        {city ? (
          <input className="input" autoFocus placeholder="Номер відділення, поштомата або вулиця" value={text} onChange={(e) => setText(e.target.value)} />
        ) : (
          <input className="input" placeholder="Почніть писати місто" value={cityText} onChange={(e) => setCityText(e.target.value)} />
        )}
      </Field>
      {city && (
        <div className="text-xs text-slate-500">
          {city.name} · <button type="button" className="text-brand-700 hover:underline" onClick={() => { setCity(null); setText(''); }}>інше місто</button>
        </div>
      )}
      <ErrorNote error={list.error} />
      {list.data && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 text-sm">
          {!list.data.length && <li className="px-3 py-2 text-slate-500">Нічого не знайдено</li>}
          {list.data.map((p) => (
            <li key={p.ref + p.name}>
              <button
                type="button"
                className="block w-full px-3 py-2 text-left hover:bg-slate-50"
                onClick={() => (city ? onChange({ ref: p.ref, name: `${city.name.replace(/^м\. /, '').split(',')[0]}, ${p.name}` }) : setCity(p))}
              >
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
