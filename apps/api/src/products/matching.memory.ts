/**
 * What people have already decided about pairs. Every "yes, the same" and "no, another one"
 * makes the next suggestions better: for the same pair, for the same titles in another shop,
 * and for words that turn out to mean the same.
 */
import { type TitleFacts, parseTitle, signature } from './matching.words.js';

export interface Verdict {
  organizationId: string;
  listingId: string | null;
  productId: string | null;
  same: boolean;
  listingTitle: string;
  productName: string;
}

/** CONFIRMED and REJECTED are the seller's own words; AGREED means several other sellers. */
export type Recall = 'CONFIRMED' | 'REJECTED' | 'AGREED' | 'LIKELY' | 'UNLIKELY' | undefined;

const MIN_PAIRS = 3;
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export class MatchMemory {
  /** word -> the word it stands for */
  readonly words: Map<string, string>;
  private readonly rejected = new Set<string>();
  /** signature -> signatures it was confirmed with */
  private readonly confirmed = new Map<string, Set<string>>();
  private readonly titles = new Map<string, { yes: Set<string>; no: Set<string> }>();

  constructor(
    verdicts: Verdict[],
    private readonly organizationId: string,
  ) {
    const pairs = verdicts.map((v) => ({ v, a: parseTitle(v.listingTitle), b: parseTitle(v.productName) }));
    for (const { v, a, b } of pairs) {
      if (!v.same && v.organizationId === organizationId && v.listingId && v.productId) this.rejected.add(`${v.listingId}|${v.productId}`);
      const [signA, signB] = [signature(a), signature(b)];
      if (v.same) {
        for (const [x, y] of [[signA, signB], [signB, signA]] as const) this.confirmed.set(x, (this.confirmed.get(x) ?? new Set()).add(y));
      }
      const key = pairKey(signA, signB);
      const votes = this.titles.get(key) ?? { yes: new Set(), no: new Set() };
      votes[v.same ? 'yes' : 'no'].add(v.organizationId);
      this.titles.set(key, votes);
    }
    this.words = learnWords(
      pairs.map(({ v, a, b }) => ({ a, b, same: v.same, source: v.organizationId })),
      organizationId,
    );
  }

  /** Titles that may have no word in common and still be one product. */
  partners(sign: string): Iterable<string> {
    return this.confirmed.get(sign) ?? [];
  }

  /** The seller's own decision is final. Others count by the number of sellers, never by the number of clicks. */
  recall(p: { listingId?: string | undefined; productId: string; a: string; b: string }): Recall {
    if (p.listingId && this.rejected.has(`${p.listingId}|${p.productId}`)) return 'REJECTED';
    const votes = this.titles.get(pairKey(p.a, p.b));
    if (!votes) return undefined;
    const yes = votes.yes.has(this.organizationId);
    const no = votes.no.has(this.organizationId);
    if (yes !== no) return yes ? 'CONFIRMED' : 'REJECTED';
    if (votes.yes.size >= 2 && !votes.no.size) return 'AGREED';
    if (votes.yes.size > votes.no.size) return 'LIKELY';
    return votes.no.size > votes.yes.size ? 'UNLIKELY' : undefined;
  }
}

interface Pair {
  a: TitleFacts;
  b: TitleFacts;
  same: boolean;
  source: string;
}

/**
 * "гесс" keeps standing where the other title says "guess", so they are one word.
 * Learned only from confirmed pairs, only when it repeats, and never if a rejected pair shows the same difference.
 */
export function learnWords(pairs: Pair[], own: string): Map<string, string> {
  const single = new Map<string, number>();
  const together = new Map<string, { x: string; y: string; count: number; sources: Set<string> }>();
  const against = new Set<string>();
  const seen = new Set<string>();
  for (const { a, b, same, source } of pairs) {
    const [inA, inB] = [new Set([...a.words, ...a.names]), new Set([...b.words, ...b.names])];
    // One title copied over five sizes is one observation, not five.
    const key = `${same}|${pairKey([...inA].sort().join(' '), [...inB].sort().join(' '))}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const onlyA = [...inA].filter((w) => !inB.has(w));
    const onlyB = [...inB].filter((w) => !inA.has(w));
    if (same) for (const w of [...onlyA, ...onlyB]) single.set(w, (single.get(w) ?? 0) + 1);
    for (const x of onlyA) {
      for (const y of onlyB) {
        const k = pairKey(x, y);
        if (!same) {
          against.add(k);
          continue;
        }
        const t = together.get(k) ?? { x, y, count: 0, sources: new Set<string>() };
        t.count++;
        t.sources.add(source);
        together.set(k, t);
      }
    }
  }

  const options = [...together]
    .filter(([k, t]) => t.count >= MIN_PAIRS && !against.has(k) && mayBeSynonyms(t.x, t.y) && (t.sources.has(own) || t.sources.size >= 2))
    .map(([, t]) => ({ ...t, fit: (2 * t.count) / (single.get(t.x)! + single.get(t.y)!) }))
    .filter((o) => o.fit >= 0.7)
    .sort((p, q) => q.fit - p.fit);
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const o of options) {
    if (used.has(o.x) || used.has(o.y)) continue;
    // Several words that always come together fit equally well. There is nothing to choose by, so learn none of them.
    if (options.some((p) => p !== o && p.fit === o.fit && [p.x, p.y].some((w) => w === o.x || w === o.y))) continue;
    used.add(o.x).add(o.y);
    if (isLatin(o.x)) out.set(o.y, o.x);
    else out.set(o.x, o.y);
  }
  return out;
}

const WHO = new Set(['жиноч', 'чолович', 'дитяч']);
const isLatin = (w: string) => /^[a-z]/.test(w);
/** Two names in Latin letters are two brands, whatever the statistics say. */
const mayBeSynonyms = (x: string, y: string) => !(isLatin(x) && isLatin(y)) && !WHO.has(x) && !WHO.has(y);
