/**
 * Finds which catalog product a marketplace listing is, when SKU and title
 * differ between marketplaces. Only suggests: a person confirms the link.
 */

export interface MatchProduct {
  id: string;
  sku: string;
  name: string;
  price: number;
}

export interface MatchListing {
  title: string;
  externalSku: string | null;
  price: number;
}

export type MatchReason = 'SKU' | 'SKU_PART' | 'TITLE';

export interface Match {
  productId: string;
  /** 0..1 */
  score: number;
  reason: MatchReason;
  packSize: number;
}

export const MIN_SCORE = 0.45;
export const STRONG_SCORE = 0.8;

// Same word in Russian-language titles, which are common on Ukrainian marketplaces (after letter folding).
const SYNONYMS: Record<string, string> = {
  чехол: 'чохол', черний: 'чорний', черная: 'чорна', белий: 'билий', белая: 'била', красний: 'червоний', стекло: 'скло', защитное: 'захисне',
  зарядное: 'зарядний', зарядка: 'зарядний', беспроводной: 'бездротовий', беспроводние: 'бездротови', наушники: 'навушники', часи: 'годинник', мишь: 'миша', сумка: 'сумка',
};
const STOP = new Set(['для', 'на', 'з', 'с', 'и', 'та', 'в', 'из', 'у', 'до', 'по', 'шт', 'the', 'for', 'and', 'новий', 'оригинал', 'купити', 'киив', 'украина']);

const fold = (s: string) => s.toLowerCase().replace(/[іїы]/g, 'и').replace(/[єэё]/g, 'е').replace(/ґ/g, 'г').replace(/['’ʼ`]/g, '');

const PACK_PATTERNS = [/(?<![\d.,])(\d{1,3})\s*(?:шт|штук|pcs|pc|пар)(?![a-zа-яіїєґ])\.?/i, /(?:^|\s)[xх×]\s?(\d{1,2})(?=[\s),.]|$)/i];

/** "Скло iPhone 15, набір 3 шт" -> { size: 3, rest: "Скло iPhone 15, набір " } */
export function detectPack(title: string): { size: number; rest: string } {
  for (const re of PACK_PATTERNS) {
    const m = title.match(re);
    const size = Number(m?.[1]);
    if (m && size >= 1 && size <= 500) return { size, rest: title.replace(m[0], ' ') };
  }
  return { size: 1, rest: title };
}

/** Comparable word stems; digits are split from letters so "65W" meets "65 Вт". */
export function tokenize(text: string): string[] {
  const words = fold(text).match(/[a-zа-я]+|\d+/g) ?? [];
  const out = new Set<string>();
  for (const raw of words) {
    if (STOP.has(raw)) continue;
    const w = SYNONYMS[raw] ?? raw;
    out.add(/\d/.test(w) || w.length < 5 ? w : w.slice(0, Math.max(4, w.length - 2)));
  }
  return [...out];
}

const normSku = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '');

export class ProductMatcher {
  private readonly items: { p: MatchProduct; tokens: Set<string>; sku: string; pack: number }[];
  private readonly byToken = new Map<string, number[]>();
  private readonly bySku = new Map<string, number[]>();

  constructor(products: MatchProduct[]) {
    this.items = products.map((p) => {
      const pack = detectPack(p.name);
      return { p, tokens: new Set(tokenize(pack.rest)), sku: normSku(p.sku), pack: pack.size };
    });
    this.items.forEach((it, i) => {
      for (const t of it.tokens) push(this.byToken, t, i);
      if (it.sku) push(this.bySku, it.sku, i);
    });
  }

  /** Best candidates first. */
  match(listing: MatchListing, limit = 3): Match[] {
    const pack = detectPack(listing.title);
    const tokens = new Set(tokenize(pack.rest));
    const sku = normSku(listing.externalSku);
    const found = new Map<number, { score: number; reason: MatchReason }>();
    const consider = (i: number, score: number, reason: MatchReason) => {
      if (score >= MIN_SCORE && score > (found.get(i)?.score ?? 0)) found.set(i, { score, reason });
    };

    if (sku) for (const i of this.bySku.get(sku) ?? []) consider(i, 0.98, 'SKU');

    const candidates = new Set<number>();
    for (const t of tokens) for (const i of this.byToken.get(t) ?? []) candidates.add(i);
    for (const i of candidates) {
      const it = this.items[i]!;
      const title = this.titleScore(tokens, it.tokens);
      // "CASE15BLK" inside "SHOP1-CASE-15-BLK": a seller's prefix or suffix around the same code.
      const partial = it.sku.length >= 5 && sku.length >= 5 && it.sku !== sku && (sku.includes(it.sku) || it.sku.includes(sku));
      if (partial && title >= 0.4) consider(i, Math.max(0.85, title), 'SKU_PART');
      consider(i, Math.min(title, 0.95) - (this.priceIsFar(listing, it.p, pack.size / it.pack) ? 0.1 : 0), 'TITLE');
    }

    return [...found]
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, limit)
      .map(([i, m]) => {
        const it = this.items[i]!;
        const ratio = pack.size / it.pack;
        return { productId: it.p.id, score: Math.round(m.score * 100) / 100, reason: m.reason, packSize: Number.isInteger(ratio) && ratio >= 1 ? ratio : 1 };
      });
  }

  /** Rare words weigh more; the product's own words matter more than a listing's marketing extras. */
  private titleScore(listing: Set<string>, product: Set<string>) {
    const weight = (t: string) => Math.log(1 + (this.items.length + 1) / ((this.byToken.get(t)?.length ?? 0) + 1)) * (t.length < 2 ? 0.3 : 1);
    let shared = 0;
    let inProduct = 0;
    let inListing = 0;
    for (const t of product) inProduct += weight(t);
    for (const t of listing) {
      inListing += weight(t);
      if (product.has(t)) shared += weight(t);
    }
    if (!shared) return 0;
    const score = 0.7 * (shared / inProduct) + 0.3 * (shared / inListing);

    // Numbers are model names: iPhone 14 is never iPhone 15.
    const isNumber = (t: string) => /^\d+$/.test(t);
    const onlyProduct = [...product].filter((t) => isNumber(t) && !listing.has(t)).length;
    const onlyListing = [...listing].filter((t) => isNumber(t) && !product.has(t)).length;
    if (onlyProduct && onlyListing) return Math.min(score, MIN_SCORE - 0.05);
    return onlyProduct || onlyListing ? score * 0.85 : score;
  }

  private priceIsFar(l: MatchListing, p: MatchProduct, packRatio: number) {
    if (!l.price || !p.price) return false;
    const ratio = l.price / (p.price * Math.max(packRatio, 1));
    return ratio > 4 || ratio < 0.25;
  }
}

function push(map: Map<string, number[]>, key: string, value: number) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
