import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Door } from '../lib/types';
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

/** Where a courier brings the parcel: the town, the street from Nova Poshta's list, the house and the flat. */
export function DoorPicker({ value, onChange }: { value: Door | null; onChange: (v: Door | null) => void }) {
  const [city, setCity] = useState<Place | null>(value && { ref: value.cityRef, name: value.cityName });
  const [street, setStreet] = useState<Place | null>(value && { ref: value.streetRef, name: value.streetName });
  const [cityText, setCityText] = useState('');
  const [streetText, setStreetText] = useState('');
  const [house, setHouse] = useState(value?.house ?? '');
  const [flat, setFlat] = useState(value?.flat ?? '');
  const cityQ = useDebounced(cityText.trim());
  const streetQ = useDebounced(streetText.trim());
  const cities = useQuery({ queryKey: ['np', 'cities', 'door', cityQ], queryFn: () => api<Place[]>('/nova-poshta/cities', { query: { q: cityQ, door: '1' } }), enabled: !city && cityQ.length > 1, staleTime: Infinity });
  const streets = useQuery({
    queryKey: ['np', 'streets', city?.ref, streetQ],
    queryFn: () => api<Place[]>('/nova-poshta/streets', { query: { cityRef: city!.ref, q: streetQ } }),
    enabled: Boolean(city) && !street && streetQ.length > 1,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
  const report = (next: { city?: Place | null; street?: Place | null; house?: string; flat?: string }) => {
    const c = next.city === undefined ? city : next.city;
    const st = next.street === undefined ? street : next.street;
    const h = (next.house ?? house).trim();
    const f = (next.flat ?? flat).trim();
    onChange(c && st && h ? { cityRef: c.ref, cityName: c.name, streetRef: st.ref, streetName: st.name, house: h, ...(f ? { flat: f } : {}) } : null);
  };

  const list = (q: typeof cities, pick: (p: Place) => void) => (
    <>
      <ErrorNote error={q.error} />
      {q.data && (
        <ul className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 text-sm">
          {!q.data.length && <li className="px-3 py-2 text-slate-500">Нічого не знайдено</li>}
          {q.data.map((p) => (
            <li key={p.ref + p.name}>
              <button type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => pick(p)}>{p.name}</button>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  if (!city) {
    return (
      <div className="space-y-2">
        <Field label="Місто"><input className="input" placeholder="Почніть писати місто чи село" value={cityText} onChange={(e) => setCityText(e.target.value)} /></Field>
        {list(cities, (p) => { setCity(p); report({ city: p }); })}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="text-xs text-slate-500">
        {city.name} · <button type="button" className="text-brand-700 hover:underline" onClick={() => { setCity(null); setStreet(null); setStreetText(''); report({ city: null }); }}>інше місто</button>
      </div>
      {street ? (
        <div>
          <span className="label">Вулиця</span>
          <div className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <span className="min-w-0 break-words">{street.name}</span>
            <button type="button" className="shrink-0 text-brand-700 hover:underline" onClick={() => { setStreet(null); report({ street: null }); }}>Змінити</button>
          </div>
        </div>
      ) : (
        <>
          <Field label="Вулиця"><input className="input" autoFocus placeholder="Почніть писати вулицю" value={streetText} onChange={(e) => setStreetText(e.target.value)} /></Field>
          {list(streets, (p) => { setStreet(p); report({ street: p }); })}
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Будинок"><input className="input" maxLength={10} value={house} onChange={(e) => { setHouse(e.target.value); report({ house: e.target.value }); }} /></Field>
        <Field label="Квартира"><input className="input" maxLength={10} placeholder="немає" value={flat} onChange={(e) => { setFlat(e.target.value); report({ flat: e.target.value }); }} /></Field>
      </div>
    </div>
  );
}
