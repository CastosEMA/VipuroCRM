import { useEffect, useRef, useState } from 'react';
import { fmtDay, fmtMoney, MARKETPLACE_COLOR, MARKETPLACE_LABEL } from '../lib/format';
import type { Marketplace } from '../lib/types';

type Metric = 'revenue' | 'orders';
interface Part {
  marketplace: Marketplace;
  orders: number;
  revenue: number;
}
export interface ChartDay {
  day: string;
  orders: number;
  revenue: number;
  parts: Part[];
}

const METRICS: { key: Metric; title: string }[] = [
  { key: 'revenue', title: 'Виручка' },
  { key: 'orders', title: 'Замовлення' },
];
const ONE_COLOR = '#257de0';
/** Bottom to top, always the same. */
const ORDER = Object.keys(MARKETPLACE_LABEL) as Marketplace[];
const colorOf = (m: Marketplace) => MARKETPLACE_COLOR[m] ?? '#64748b';

/** Daily revenue or orders; `split` divides each bar by marketplace. Bars ≤24px with rounded data-end, hairline grid, hover tooltip, table fallback. */
export function RevenueChart({ data: series, label, split }: { data: ChartDay[]; label: string; split: boolean }) {
  const [metric, setMetric] = useState<Metric>('revenue');
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  // Drawn in real pixels, so labels stay readable on a phone.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e!.contentRect.width))));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [asTable]);

  const H = 220;
  const pad = { l: 64, r: 8, t: 12, b: 26 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const fmt = (v: number) => (metric === 'revenue' ? fmtMoney(v, true) : String(v));
  const max = Math.max(...series.map((s) => s[metric]), 1);
  const step = Math.max(1, niceStep(max / 4));
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const band = innerW / series.length;
  const barW = Math.min(24, Math.max(1.5, band - 2));
  const y = (v: number) => pad.t + innerH - (v / top) * innerH;
  const labelEvery = Math.ceil(series.length / Math.min(8, Math.max(2, Math.floor(innerW / 60))));

  const present = split ? ORDER.filter((m) => series.some((s) => s.parts.some((p) => p.marketplace === m))) : [];
  const partsOf = (s: ChartDay) => present.flatMap((m) => s.parts.filter((p) => p.marketplace === m));
  const header = (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex rounded-lg border border-slate-200 p-0.5">
        {METRICS.map((m) => (
          <button key={m.key} aria-pressed={metric === m.key} onClick={() => setMetric(m.key)} className={`rounded-md px-2.5 py-1 text-xs max-md:py-2 ${metric === m.key ? 'bg-slate-100 font-medium text-slate-900' : 'text-slate-600 hover:bg-slate-50'}`}>{m.title}</button>
        ))}
      </div>
      {present.map((m) => (
        <span key={m} className="flex items-center gap-1.5 text-xs text-slate-600">
          <span className="size-2.5 rounded-sm" style={{ background: colorOf(m) }} />
          {MARKETPLACE_LABEL[m]}
        </span>
      ))}
      <button className="btn-ghost ml-auto text-xs" onClick={() => setAsTable(!asTable)}>{asTable ? 'Графік' : 'Таблиця'}</button>
    </div>
  );

  if (asTable) {
    return (
      <div>
        {header}
        <div className="max-h-56 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr><th className="th">День</th><th className="th text-right">Замовлень</th><th className="th text-right">Виручка</th></tr></thead>
            <tbody>
              {series.map((s) => (
                <tr key={s.day} className="border-t border-slate-100">
                  <td className="td">
                    {fmtDay(s.day)}
                    {partsOf(s).map((p) => <div key={p.marketplace} className="text-xs text-slate-500">{MARKETPLACE_LABEL[p.marketplace]}: {p.orders} замовл., {fmtMoney(p.revenue, true)}</div>)}
                  </td>
                  <td className="td text-right tabular">{s.orders}</td>
                  <td className="td text-right tabular">{fmtMoney(s.revenue, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const h = hover !== null ? series[hover] : undefined;
  return (
    <div>
    {header}
    <div className="relative" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${METRICS.find((m) => m.key === metric)!.title} по днях ${label}`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e8ebef" strokeWidth={1} />
            <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[11px] tabular">{fmt(t)}</text>
          </g>
        ))}
        {series.map((s, i) => {
          const x = pad.l + i * band + (band - barW) / 2;
          // Stacked from the axis up; only the very top is rounded, a thin gap divides the colours.
          let sum = 0;
          const pieces = (split ? partsOf(s).map((p) => ({ color: colorOf(p.marketplace), value: p[metric] })) : [{ color: ONE_COLOR, value: s[metric] }])
            .filter((p) => p.value > 0)
            .map((p, n, all) => {
              const bottom = y(sum);
              sum += p.value;
              const last = n === all.length - 1;
              const height = bottom - y(sum);
              return { color: p.color, bottom, top: y(sum) + (last || height < 4 ? 0 : 2), last };
            });
          return (
            <g key={s.day}>
              {pieces.map((p) => {
                const r = p.last ? Math.min(4, p.bottom - p.top, barW / 2) : 0;
                return (
                  <path
                    key={p.color}
                    d={`M${x},${p.bottom} V${p.top + r} Q${x},${p.top} ${x + r},${p.top} H${x + barW - r} Q${x + barW},${p.top} ${x + barW},${p.top + r} V${p.bottom} Z`}
                    fill={p.color}
                    opacity={hover === null || hover === i ? 1 : 0.45}
                  />
                );
              })}
              {i % labelEvery === 0 && (
                <text x={pad.l + i * band + band / 2} y={H - 8} textAnchor="middle" className="fill-slate-500 text-[11px]">{fmtDay(s.day)}</text>
              )}
              <rect x={pad.l + i * band} y={pad.t} width={band} height={innerH} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="#cbd2da" strokeWidth={1} />
      </svg>
      {h && hover !== null && (
        <div
          className="pointer-events-none absolute top-0 rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg whitespace-nowrap"
          style={{ left: Math.min(W - 95, Math.max(95, pad.l + hover * band + band / 2)), transform: 'translateX(-50%)' }}
        >
          <div className="font-medium">{fmtDay(h.day)}</div>
          <div className="tabular">{fmtMoney(h.revenue)} · {h.orders} замовл.</div>
          {partsOf(h).map((p) => (
            <div key={p.marketplace} className="mt-1 flex items-center gap-1.5 tabular text-slate-300">
              <span className="size-2 rounded-sm ring-1 ring-white/40" style={{ background: colorOf(p.marketplace) }} />
              {MARKETPLACE_LABEL[p.marketplace]}: {fmtMoney(p.revenue)} · {p.orders}
            </div>
          ))}
        </div>
      )}
    </div>
    </div>
  );
}

function niceStep(raw: number) {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}
