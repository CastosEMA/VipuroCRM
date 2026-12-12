import type { Marketplace } from '../generated/prisma/enums.js';

/** What is worth fixing in a storefront text. Limits come from the marketplaces' API docs. */
export type ContentIssue = 'NO_TITLE_UK' | 'NO_DESCRIPTION_UK' | 'TITLE_TOO_LONG' | 'NO_IMAGES' | 'TOO_MANY_IMAGES' | 'NO_KEYWORDS';

export interface ContentLimits {
  title: number | null;
  images: number | null;
  keywords: boolean;
}

export const CONTENT_LIMITS: Record<Marketplace, ContentLimits> = {
  PROM: { title: 110, images: null, keywords: true },
  ROZETKA: { title: null, images: 15, keywords: false },
  OLX: { title: null, images: null, keywords: false },
};

export function contentIssues(
  marketplace: Marketplace,
  c: { titleUk: string | null; descriptionUk: string | null; keywords: string | null; images: string[] },
): ContentIssue[] {
  const limits = CONTENT_LIMITS[marketplace];
  const issues: ContentIssue[] = [];
  if (!c.titleUk) issues.push('NO_TITLE_UK');
  if (!htmlToText(c.descriptionUk)) issues.push('NO_DESCRIPTION_UK');
  if (limits.title && (c.titleUk?.length ?? 0) > limits.title) issues.push('TITLE_TOO_LONG');
  if (!c.images.length) issues.push('NO_IMAGES');
  if (limits.images && c.images.length > limits.images) issues.push('TOO_MANY_IMAGES');
  if (limits.keywords && !c.keywords?.trim()) issues.push('NO_KEYWORDS');
  return issues;
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…', bull: '•', deg: '°', times: '×' };

function codePoint(n: number): string {
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
}

/** Marketplace descriptions are HTML written by anyone; the CRM only ever shows them as plain text. */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<br\s*\/?>|<\/?(?:p|div|h[1-6]|ul|ol|tr|table)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<\/?[a-z!][^>]*>/gi, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (m, dec, hex, name) => (dec ? codePoint(Number(dec)) : hex ? codePoint(parseInt(hex, 16)) : (ENTITIES[String(name).toLowerCase()] ?? m)))
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
