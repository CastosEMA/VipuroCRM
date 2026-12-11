/**
 * Parse a decimal money string/number ("1 299,50 грн", "1299.5", 1299.5)
 * into integer minor units without float drift.
 */
export function toMinor(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 100);
  }
  const cleaned = value.replace(/[^\d,.-]/g, '').replace(',', '.');
  if (!cleaned || cleaned === '-' || cleaned === '.') return 0;
  const negative = cleaned.startsWith('-');
  const [intPart = '0', fracPart = ''] = cleaned.replace('-', '').split('.');
  const frac = (fracPart + '00').slice(0, 2);
  const roundUp = Number(fracPart[2] ?? '0') >= 5 ? 1 : 0;
  const minor = Number(intPart || '0') * 100 + Number(frac) + roundUp;
  return negative ? -minor : minor;
}

export function fromMinor(minor: number): number {
  return minor / 100;
}
