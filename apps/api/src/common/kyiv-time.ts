export function kyivOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value; // e.g. "GMT+02:00"
  const m = parts?.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 120;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** "2026-12-01 10:15:00" in Kyiv time, as Ukrainian marketplaces send it -> Date. */
export function parseKyivDateTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const asUtc = new Date(`${value.trim().replace(' ', 'T').slice(0, 19)}Z`);
  if (Number.isNaN(asUtc.getTime())) return null;
  return new Date(asUtc.getTime() - kyivOffsetMinutes(asUtc) * 60_000);
}

/** The moment a calendar day ("YYYY-MM-DD") begins in Kyiv. */
export const kyivDayStart = (day: string) => parseKyivDateTime(`${day} 00:00:00`)!;

/** Calendar days from one to another, both included. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}

/** Calendar day in Kyiv, "YYYY-MM-DD". */
export const kyivDay = (d: Date) => new Date(d.getTime() + kyivOffsetMinutes(d) * 60_000).toISOString().slice(0, 10);
