import type { ExternalCategory } from '../marketplaces/marketplace.types.js';
import { tokenize } from '../products/matching.rules.js';

/** Words to search by, longest first: marketplaces name the same shelf in a different word order. */
export function searchWords(name: string, limit = 3): string[] {
  const words = [...new Set(name.toLowerCase().match(/[\p{L}\d]+/gu) ?? [])].filter((w) => w.length > 3);
  return words.sort((a, b) => b.length - a.length).slice(0, limit);
}

/** Only end categories can hold products. Best name match first. */
export function rankCategories(name: string, found: ExternalCategory[], limit = 8): ExternalCategory[] {
  const wanted = new Set(tokenize(name));
  const score = (c: ExternalCategory) => {
    const own = tokenize(c.name);
    const shared = own.filter((t) => wanted.has(t)).length;
    const inPath = new Set(c.path.flatMap(tokenize));
    const extra = [...wanted].filter((t) => !own.includes(t) && inPath.has(t)).length;
    return (2 * shared + extra) / (wanted.size + own.length || 1);
  };
  const unique = [...new Map(found.filter((c) => c.leaf).map((c) => [c.id, c])).values()];
  return unique
    .map((c) => ({ c, s: score(c) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.c.name.length - b.c.name.length)
    .slice(0, limit)
    .map((x) => x.c);
}
