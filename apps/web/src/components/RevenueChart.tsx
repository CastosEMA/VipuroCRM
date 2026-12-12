import { useEffect, useMemo, useRef, useState } from 'react';
import { fmtDay, fmtMoney } from '../lib/format';

interface Point {
  day: string;
  orders: number;
  revenue: number;
}

/** Daily revenue, one series: bars ≤24px with rounded data-end, hairline grid, hover tooltip, table fallback. */
export function RevenueChart({ data, days }: { data: Point[]; days: number }) {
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

  const series = useMemo(() => {
    const byDay = new Map(data.map((d) => [d.day, d]));
    const out: Point[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(Date.now() - i * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
      out.push(byDay.get(day) ?? { day, orders: 0, revenue: 0 });
    }
    return out;
  }, [data, days]);

  const H = 220;
  const pad = { l: 64, r: 8, t: 12, b: 26 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const max = Math.max(...series.map((s) => s.revenue), 1);
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const band = innerW / series.length;
  const barW = Math.min(24, Math.max(1.5, band - 2));
  const y = (v: number) => pad.t + innerH - (v / top) * innerH;
  const labelEvery = Math.ceil(series.length / Math.min(8, Math.max(2, Math.floor(innerW / 60))));

  if (asTable) {
    return (
      <div>
        <button className="btn-ghost mb-2 text-xs" onClick={() => setAsTable(false)}>Показати графік</button>
        <div className="max-h-56 overflow-y-auto">
          <table className="w-full text-sm">
            <thead><tr><th className="th">День</th><th className="th text-right">Замовлень</th><th className="th text-right">Виручка</th></tr></thead>
            <tbody>
              {series.map((s) => (
                <tr key={s.day} className="border-t border-slate-100">
                  <td className="td">{fmtDay(s.day)}</td>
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

  const h = hover !== null ? series[hover] : null;
  return (
    <div className="relative" ref={box}>
      <button className="btn-ghost absolute -top-9 right-0 text-xs" onClick={() => setAsTable(true)}>Таблиця</button>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Виручка по днях за ${days} днів`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e8ebef" strokeWidth={1} />
            <text x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end" className="fill-slate-500 text-[11px] tabular">{fmtMoney(t, true)}</text>
          </g>
        ))}
        {series.map((s, i) => {
          const x = pad.l + i * band + (band - barW) / 2;
          const bh = Math.max(0, y(0) - y(s.revenue));
          const r = Math.min(4, bh, barW / 2);
          return (
            <g key={s.day}>
              {bh > 0 && (
                <path
                  d={`M${x},${y(0)} V${y(s.revenue) + r} Q${x},${y(s.revenue)} ${x + r},${y(s.revenue)} H${x + barW - r} Q${x + barW},${y(s.revenue)} ${x + barW},${y(s.revenue) + r} V${y(0)} Z`}
                  fill="#257de0"
                  opacity={hover === null || hover === i ? 1 : 0.45}
                />
              )}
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
          style={{ left: Math.min(W - 70, Math.max(70, pad.l + hover * band + band / 2)), transform: 'translateX(-50%)' }}
        >
          <div className="font-medium">{fmtDay(h.day)}</div>
          <div className="tabular">{fmtMoney(h.revenue)} · {h.orders} замовл.</div>
        </div>
      )}
    </div>
  );
}

function niceStep(raw: number) {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}
