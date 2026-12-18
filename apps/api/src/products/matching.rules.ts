/**
 * Finds which catalog product a marketplace listing is, when SKU and title
 * differ between marketplaces. Only suggests: a person confirms the link.
 *
 * How the score is built:
 *  1. Facts that cannot both be true (another size, colour, model) rule the pair out, however alike the words are.
 *  2. Shared words are weighed by rarity. Extra words on ONE side cost little (one title is just longer);
 *     different words on BOTH sides cost a lot (these are two models of one brand).
 *  3. A shared SKU or model code adds independent evidence, but never overrules a contradiction.
 *  4. What people confirmed or rejected before outweighs the wording.
 */
import type { MatchMemory } from './matching.memory.js';
import { type TitleFacts, nearColors, normCode, parseTitle, signature } from './matching.words.js';

export { detectPack, tokenize } from './matching.words.js';

export interface MatchProduct {
  id: string;
  sku: string;
  name: string;
  price: number;
}

export interface MatchListing {
  id?: string;
  title: string;
  externalSku: string | null;
  price: number;
}

export type MatchReason = 'SKU' | 'CODE' | 'SKU_PART' | 'TITLE' | 'MEMORY';
/** What a person should look at before confirming. */
export type Doubt = 'SIZE' | 'COLOR' | 'MODEL' | 'MEASURE' | 'PACK' | 'PRICE' | 'SIZE_UNKNOWN' | 'TWINS' | 'VAGUE';

export interface Match {
  productId: string;
  /** 0..1 */
  score: number;
  /** Safe to confirm together with the others. */
  strong: boolean;
  reason: MatchReason;
  doubts: Doubt[];
  packSize: number;
}

export const MIN_SCORE = 0.45;
export const STRONG_SCORE = 0.8;
/** The most a pair can get while something essential is unclear. */
const DOUBTFUL = 0.75;
const MAX_CANDIDATES = 300;

const disjoint = <T>(a: Set<T>, b: Set<T>) => a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x));
const hasOwn = (a: Set<string>, b: Set<string>) => [...a].some((x) => !b.has(x));
const differs = (a: TitleFacts, b: TitleFacts, unit: string) => {
  const [x, y] = [a.measures.get(unit), b.measures.get(unit)];
  return Boolean(x && y && !x.some((m) => y.some((n) => Math.abs(m - n) <= 0.08 * Math.max(m, n))));
};

/** Facts that make two titles different products. */
export function contradictions(a: TitleFacts, b: TitleFacts): Doubt[] {
  const out: Doubt[] = [];
  if (disjoint(a.sizes, b.sizes)) out.push('SIZE');
  if (a.colors.size && b.colors.size && ![...a.colors].some((x) => [...b.colors].some((y) => nearColors(x, y)))) out.push('COLOR');
  // iPhone 14 is never iPhone 15. A plain number counts only against a model number: "2 ремінці" proves nothing.
  const [allA, allB] = [new Set([...a.models, ...a.numbers]), new Set([...b.models, ...b.numbers])];
  if ((hasOwn(a.models, allB) && hasOwn(allB, allA)) || (hasOwn(b.models, allA) && hasOwn(allA, allB))) out.push('MODEL');
  // Centimetres are not here: every seller measures in their own way, so they only weaken a match.
  if (['ml', 'gb', 'w', 'mah', 'g', 'm', 'inch', 'v'].some((u) => differs(a, b, u))) out.push('MEASURE');
  return out;
}

/** "NHK63-058" is "N.HK.63.058.OS", and "HWESG9 51021" is "HWESG9-51021-LTL". */
function sharedCode(a: Set<string>, b: Set<string>) {
  return [...a].some((x) => [...b].some((y) => x === y || (Math.min(x.length, y.length) >= 6 && (x.startsWith(y) || y.startsWith(x)))));
}

/** "auto_69b3…" is made up by the marketplace and "Nike" is a brand: neither says which product it is. */
function usableSku(sku: string | null | undefined): string {
  const n = normCode(sku);
  const likeCode = /\d/.test(n) || /\p{L}[-_]\p{L}/u.test(sku ?? '');
  return /^auto_/i.test(sku ?? '') || n.length < 3 || !likeCode ? '' : n;
}

/**
 * May the same SKU link a listing to a product without asking? One SKU often covers every size,
 * and some sellers put a brand name there, which would merge the stock of different goods.
 */
export function sameBySku(listing: { title: string; sku: string | null }, product: { name: string; sku: string }): boolean {
  if (!listing.sku || listing.sku !== product.sku) return false;
  const [a, b] = [parseTitle(listing.title), parseTitle(product.name)];
  if (contradictions(a, b).length || a.pack !== b.pack) return false;
  return Boolean(usableSku(listing.sku)) || signature(a) === signature(b);
}

interface Parsed {
  facts: TitleFacts;
  tokens: Set<string>;
  sku: string;
  codes: Set<string>;
  signature: string;
}
type Item = Parsed & { p: MatchProduct };

export class ProductMatcher {
  private readonly items: Item[];
  private readonly byToken = new Map<string, number[]>();
  private readonly byCode = new Map<string, number[]>();
  private readonly bySignature = new Map<string, number[]>();
  private readonly frequency = new Map<string, number>();
  private readonly total: number;

  /** `titles`: the listings to be matched; they help to tell which words are common for this seller. */
  constructor(
    products: MatchProduct[],
    titles: string[] = [],
    private readonly memory?: MatchMemory,
  ) {
    this.items = products.map((p) => ({ p, ...this.parse(p.name, p.sku) }));
    this.items.forEach((it, i) => {
      for (const t of it.tokens) push(this.byToken, t, i);
      for (const c of it.codes) push(this.byCode, codeKey(c), i);
      push(this.bySignature, it.signature, i);
    });
    for (const tokens of [...this.items.map((i) => i.tokens), ...titles.map((t) => this.parse(t, null).tokens)]) {
      for (const t of tokens) this.frequency.set(t, (this.frequency.get(t) ?? 0) + 1);
    }
    // In a catalog of three products every word looks common; the addition evens that out.
    this.total = products.length + titles.length + 20;
  }

  /** Best candidates first. */
  match(listing: MatchListing, limit = 3): Match[] {
    const own = this.parse(listing.title, listing.externalSku);
    const candidates = new Set<number>();
    for (const c of own.codes) for (const i of this.byCode.get(codeKey(c)) ?? []) candidates.add(i);
    for (const s of this.memory?.partners(own.signature) ?? []) for (const i of this.bySignature.get(s) ?? []) candidates.add(i);
    // Rarest words first: in a large catalog "чорна сумка" alone would bring in half of it.
    for (const t of [...own.tokens].sort((a, b) => this.weight(b) - this.weight(a))) {
      if (candidates.size >= MAX_CANDIDATES) break;
      for (const i of this.byToken.get(t) ?? []) candidates.add(i);
    }

    const found = [...candidates]
      .map((i) => this.compare(listing, own, this.items[i]!))
      .filter((m): m is Match => m !== null && m.score >= MIN_SCORE)
      .sort((a, b) => b.score - a.score);
    const [first, second] = found;
    if (first) {
      // Two products fit equally well: the titles do not say which of them it is.
      if (second && first.score - second.score < 0.05 && first.reason !== 'MEMORY') first.doubts.push('TWINS');
      first.strong = first.score >= STRONG_SCORE && first.doubts.length === 0;
    }
    return found.slice(0, limit).map((m) => ({ ...m, score: Math.round(m.score * 100) / 100 }));
  }

  private compare(listing: MatchListing, a: Parsed, b: Item): Match | null {
    const known = this.memory?.recall({ listingId: listing.id, productId: b.p.id, a: a.signature, b: b.signature });
    if (known === 'REJECTED') return null;

    const ratio = a.facts.pack / b.facts.pack;
    const wholePacks = Number.isInteger(ratio);
    const doubts: Doubt[] = wholePacks ? [] : ['PACK'];
    const result = (score: number, reason: MatchReason): Match => ({ productId: b.p.id, score, reason, doubts, packSize: wholePacks ? ratio : 1, strong: false });
    if (known === 'CONFIRMED') return result(0.97, 'MEMORY');

    const title = this.titleScore(a, b);
    const sameSku = a.sku !== '' && a.sku === b.sku;
    const sameCode = !sameSku && sharedCode(a.codes, b.codes);
    // A seller's prefix or suffix around the same code: "ROZ-CBL-USBC-2M".
    const partSku = !sameSku && !sameCode && a.sku.length >= 5 && b.sku.length >= 5 && (a.sku.includes(b.sku) || b.sku.includes(a.sku));
    const reason: MatchReason = sameSku ? 'SKU' : sameCode ? 'CODE' : partSku ? 'SKU_PART' : 'TITLE';
    const evidence = sameSku ? 0.9 : sameCode ? 0.75 : partSku ? 0.65 : 0;

    const against = contradictions(a.facts, b.facts);
    if (known === 'AGREED' && !against.length) return result(0.95, 'MEMORY');
    if (against.length) {
      // The same number on another size is worth showing together with the reason to look twice.
      if (!evidence || title < 0.3) return null;
      doubts.push(...against);
      return result(0.5, reason);
    }

    let score = 1 - (1 - title) * (1 - evidence);
    // A number alone, with nothing common in the titles, may be a coincidence.
    if (evidence && title < 0.2) score = Math.min(score, DOUBTFUL);
    // One stranger may bring a pair to attention, but cannot make it certain.
    if (known === 'LIKELY' && score < STRONG_SCORE) score = Math.max(MIN_SCORE, Math.min(1 - (1 - score) * 0.5, STRONG_SCORE - 0.01));
    if (known === 'UNLIKELY') score *= 0.6;

    if ((a.facts.sizes.size > 0) !== (b.facts.sizes.size > 0)) doubts.push('SIZE_UNKNOWN');
    if (listing.price && b.p.price) {
      // Up to twice the price is ordinary between marketplaces; four times is usually an accessory or a set.
      const times = Math.abs(Math.log(listing.price / (b.p.price * ratio)));
      if (times > Math.log(2)) score *= Math.max(0.6, 1 - 0.35 * (times - Math.log(2)));
      if (times > Math.log(2.5)) doubts.push('PRICE');
    }
    // "Чорна сумка Lacoste" fits ten different bags. Certainty needs two marks in common: a model, a code, a capacity.
    if (reason === 'TITLE') {
      const { shared, extra } = marks(a.facts, b.facts);
      if (shared < 2 && (extra || score < 0.9)) doubts.push('VAGUE');
    }
    if (doubts.length) score = Math.min(score, DOUBTFUL);
    return result(Math.min(score, 0.99), reason);
  }

  private titleScore(a: Parsed, b: Parsed): number {
    const common = [...a.tokens].filter((t) => b.tokens.has(t));
    if (!common.length) return 0;
    const sum = (tokens: Iterable<string>) => [...tokens].reduce((s, t) => s + this.weight(t), 0);
    const shared = sum(common);
    const onlyA = sum(a.tokens) - shared;
    const onlyB = sum(b.tokens) - shared;
    const likeness = shared / (shared + 0.75 * Math.min(onlyA, onlyB) + 0.1 * Math.max(onlyA, onlyB));
    // One common word is a hint, three rare ones are proof.
    let score = likeness * (1 - Math.exp(-1.6 * shared));

    const [fa, fb] = [a.facts, b.facts];
    // "Чохол для iPhone 15" is not an iPhone 15: something besides what it is meant for must be common.
    const target = fa.target.size ? fa.target : fb.target;
    if (fa.target.size > 0 !== fb.target.size > 0 && common.every((t) => target.has(t))) score *= 0.4;
    if (disjoint(gender(fa), gender(fb))) score *= 0.7;
    if (fa.codes.size && fb.codes.size && !sharedCode(fa.codes, fb.codes)) score *= 0.7;
    if (disjoint(fa.names, fb.names)) score *= 0.6;
    if (fa.dimensions.length && fb.dimensions.length && !fa.dimensions.some((d) => fb.dimensions.includes(d))) score *= 0.8;
    if (differs(fa, fb, 'cm') || differs(fa, fb, 'mm')) score *= 0.8;
    return score;
  }

  /** Rare words say more; a name in Latin letters is the same in every title and says the most. */
  private weight(t: string) {
    const rarity = Math.log(1 + this.total / (this.frequency.get(t) ?? 1)) / Math.log(1 + this.total);
    return rarity * (t.startsWith('color:') || GENDER.has(t) ? 0.4 : /^[a-z\d]/.test(t) ? 1.4 : 1);
  }

  private parse(title: string, rawSku: string | null): Parsed {
    const facts = parseTitle(title);
    const sku = usableSku(rawSku);
    const tokens = new Set<string>([...facts.models, ...facts.numbers]);
    for (const w of [...facts.words, ...facts.names]) tokens.add(this.memory?.words.get(w) ?? w);
    for (const c of facts.colors) tokens.add(`color:${c}`);
    return { facts, tokens, sku, codes: new Set([...facts.codes, ...(sku.length >= 5 ? [sku] : [])]), signature: signature(facts) };
  }
}

const GENDER = new Set(['жиноч', 'чолович']);
const gender = (f: TitleFacts) => new Set([...f.words].filter((w) => GENDER.has(w)));
/** What tells one product from another of the same kind. */
function marks(a: TitleFacts, b: TitleFacts) {
  const of = (f: TitleFacts) => new Set([...f.names, ...f.models, ...f.codes, ...[...f.measures.keys()]]);
  const [x, y] = [of(a), of(b)];
  const shared = [...x].filter((m) => y.has(m)).length;
  return { shared, extra: x.size > shared || y.size > shared };
}
const codeKey = (code: string) => code.slice(0, 5);

function push(map: Map<string, number[]>, key: string, value: number) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
