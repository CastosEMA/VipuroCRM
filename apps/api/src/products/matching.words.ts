/**
 * Turns a marketplace title into comparable facts: words, model codes, sizes,
 * measures, colours. Ukrainian and Russian titles end up with the same words.
 */

/** Letters the two languages spell differently; doubled letters are a common misspelling. */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[іїы]/g, 'и')
    .replace(/[єэё]/g, 'е')
    .replace(/ґ/g, 'г')
    .replace(/[àáâä]/g, 'a')
    .replace(/[èéêë]/g, 'e')
    .replace(/[òóôö]/g, 'o')
    .replace(/[ùúûü]/g, 'u')
    .replace(/['’ʼ`]/g, '')
    .replace(/([бвгджзклмнпрстфхцчшщ])\1/g, '$1');

/** Same meaning, different words. Beginnings of words, already folded; the first one names the group. */
const GROUPS = `
жиноч жинк жинок женск женщин | чолович чоловик мужск мужчин | дитяч детск | унисекс unisex
гаманец гаманц кошелек кошельк кошельок портмоне | шкирян кожан | екошкир екокож екозам | замшев | ремин ремен ремеш ремн | сумк сумок сумочк сумочок | барсетк борсетк | месенджер messenger
блискавц блискавк молни | ланцюж цепоч | подарун подароч подарк | кишен карман | логотип | багаторазов многоразов | поперек поясниц | компрес
навушник наушник | годинник часи часов | бездротов беспровод безпровод | зарядн зарядк | клавиатур | миша мишк мишь | екран | акумулятор | ноутбук | iphone айфон | samsung самсунг | xiaomi ксяоми сяоми
чохол чехол чехл | скло стекл | захисн защитн | пливк пленк | тримач держател | пилосос пилесос | викрутк викруток отвертк отверток | дрил дрел | лихтар фонар | свитильник светильник | праск утюг | дзеркал зеркал
кросивк кросивок кросовк кросовок sneakers | взутт обув | сукн плать | спидниц юбк | сорочк рубаш | штан брюк | футболк | шкарпет носки носков | рукавич рукавиц перчат | билизн белье | куртк | пухов | жилет | худи hoodie | светр свитер
ковдр одеял | рушник полотен | килим ковер ковр | подушк | лижк кроват | тарилк тарелк | виделк вилк | пляшк бутилк | склянк стакан | каструл кастрюл | сковор | шухляд ящик
играшк игрушк | намет палатк | вудк вудочк удочк | парасол зонт | окуляр очки очков | сережк серьг | каблучк кильц кольц | парфум духи духив духов | кави кава кофе | собак собач | котяч кошач кошк
бавовн хлопк хлопч | вовн шерст | стальн сталев | водонепрон | водовидштовх водоотталк | маленьк мини mini | велик больш | зимов зимн | литн | набир набор комплект
`
  .trim()
  .split(/[|\n]/)
  .map((g) => g.trim().split(/\s+/));
const BY_PREFIX = new Map(GROUPS.flatMap((g) => g.map((p) => [p, g[0]!] as const)));
const PREFIX_LENGTHS = [...new Set([...BY_PREFIX.keys()].map((p) => p.length))].sort((a, b) => b - a);

const STOP = new Set(
  'на з с и та в из у по або или без к от вид шт the and of with in зи через новий нова нове новая новое оригинал оригинальний купити купить киив украина украини цина доставка бренд брендов брендова брендове брендовий брендовая copy копия'.split(' '),
);
/** Said about everything, so it tells nothing. */
const FILLER = /^(стильн|колир|кольор|цвет|використан|использован|щоденн|повсякденн|повседневн)/;

/** [name, Ukrainian and Russian, English] */
const COLORS: [string, RegExp, RegExp][] = [
  ['black', /^(чорн|черн)/, /^black$/],
  ['white', /^(бил|бел)/, /^white$/],
  ['grey', /^(сир|сер)/, /^gr[ea]y$/],
  ['graphite', /^графитов/, /^graphite$/],
  ['red', /^(червон|красн)/, /^red$/],
  ['burgundy', /^бордов/, /^burgundy$/],
  ['blue', /^син/, /^(blue|navy)$/],
  ['lightblue', /^(блакитн|голуб)/, /^sky$/],
  ['green', /^зелен/, /^green$/],
  ['khaki', /^(хаки|оливков)/, /^(khaki|olive)$/],
  ['yellow', /^(жовт|желт)/, /^yellow$/],
  ['orange', /^(помаранчев|оранжев)/, /^orange$/],
  ['pink', /^(рожев|розов)/, /^pink$/],
  ['purple', /^(фиолетов|бузков|сиренев)/, /^(purple|violet)$/],
  ['brown', /^коричнев/, /^brown$/],
  ['beige', /^(бежев|кремов|молочн)/, /^(beige|latte|cream)$/],
  ['silver', /^(срибн|сриблист|серебрист|серебрян)/, /^silver$/],
  ['gold', /^(золотист|золот)/, /^gold$/],
];
const ADJECTIVE = /^(ий|а|е|и|ая|яя|я|ое|ее|ие|ого|ього|его|о)$/;
/** "з червоним логотипом", "с золотистой фурнитурой": the colour of a detail, not of the product. */
const OF_DETAIL = /^(им|ими|ою|ею|ой|ей)$/;
const NEAR_COLORS = [['grey', 'silver', 'graphite'], ['black', 'graphite'], ['blue', 'lightblue'], ['red', 'burgundy'], ['beige', 'brown'], ['beige', 'white'], ['green', 'khaki'], ['yellow', 'gold'], ['pink', 'purple']];
export const nearColors = (a: string, b: string) => a === b || NEAR_COLORS.some((g) => g.includes(a) && g.includes(b));

const PACK_PATTERNS = [/(?<![\d.,])(\d{1,3})\s*(?:шт|штук|pcs|pc|пар)(?![a-zа-яіїєґ])\.?/i, /(?<!\d\s*)(?<=^|\s)[xх×]\s?(\d{1,2})(?=[\s),.]|$)(?!\s*[xх×]\s?\d)/i];

/** "Скло iPhone 15, набір 3 шт" -> { size: 3, rest: "Скло iPhone 15, набір " } */
export function detectPack(title: string): { size: number; rest: string } {
  for (const re of PACK_PATTERNS) {
    const m = title.match(re);
    const size = Number(m?.[1]);
    if (m && size >= 1 && size <= 500) return { size, rest: title.replace(m[0], ' ') };
  }
  return { size: 1, rest: title };
}

const END = '(?![\\p{L}\\d])';
/** [measure, factor, how the unit is written] */
const UNITS = (
  [
    ['ml', 1, 'мл|ml'],
    ['ml', 1000, 'літр[а-яі]*|литр[а-я]*|л|l|liters?|litres?'],
    ['mah', 1, 'mah|маг|мач|ма\\*?год'],
    ['gb', 1000, 'тб|tb'],
    ['gb', 1, 'гб|gb'],
    ['w', 1, 'вт|ват|w'],
    ['g', 1000, 'кг|kg'],
    ['g', 1, 'гр?|грам[а-яі]*|g'],
    ['mm', 1, 'мм|mm'],
    ['cm', 1, 'см|cm'],
    ['m', 1, 'м|метр[а-яі]*|m'],
    ['inch', 1, 'дюйм[а-яі]*|"|″|”|inch'],
    ['pa', 1, 'pa|па'],
    ['v', 1, 'вольт|v'],
  ] as [string, number, string][]
).map(([unit, factor, written]) => ({ unit, factor, re: new RegExp(`(?<![\\d.,\\p{L}-])(\\d{1,${unit === 'mah' || unit === 'pa' ? 6 : 4}}(?:[.,]\\d+)?)\\s?(?:${written})${END}`, 'giu') }));
const DIMENSIONS = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s?[xх×*]\\s?(\\d+(?:[.,]\\d+)?)(?:\\s?[xх×*]\\s?(\\d+(?:[.,]\\d+)?))?\\s?(?:см|мм|cm|mm|м|m)?${END}`, 'giu');
const SHOES = /крос+[іио]вк|черевик|ботин|крокс|туфл|кед[иы]|сандал|тапо?ч|чобот|сапог|шкарпет|носк|sneaker/i;
const SHOE_SIZE = /(?<![\d.,\p{L}-])(3[4-9]|4[0-9])(?:[.,]5)?(?:\s?[-–]\s?(3[4-9]|4[0-9]))?(?![\d.,\p{L}]|\s?(?:см|cm|мм|л|l)(?!\p{L}))/giu;
const NAMED_SIZE = /(?:розмір|размер|size|р\.)\s*:?\s*(\d{2,3}|[SMLX\d]{1,4})(?:\s?[-–]\s?(\d{2}))?(?![\p{L}\d])/giu;
const LETTER_SIZE = /(?<![\p{L}\d.&'’-])(XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL)(?![\p{L}\d.&'’-])/gu;
const LATIN_RUN = /(?<![\p{L}\d])[A-Za-z\d]+(?:[-./][A-Za-z\d]+)*(?:\s\d{3,}(?![\p{L}\d]))?/gu;

export interface TitleFacts {
  words: Set<string>;
  /** Words in Latin letters: brands and model names, the same in every language. */
  names: Set<string>;
  /** Numbers of a model: "iPhone 15", "S24". */
  models: Set<string>;
  /** Numbers that may mean anything. */
  numbers: Set<string>;
  codes: Set<string>;
  sizes: Set<string>;
  colors: Set<string>;
  measures: Map<string, number[]>;
  dimensions: string[];
  /** What the product is meant FOR: "чохол для iPhone 15". */
  target: Set<string>;
  pack: number;
}

const ENDING = /^(.{3,}?)(иями|ями|ами|ого|ього|его|ому|ему|ими|ая|яя|ое|ее|ие|ия|ья|ий|ой|ей|ою|ею|их|им|ов|ев|ив|ам|ям|ах|ях|ом|ем|а|я|о|е|и|у|ю|ь|й)$/;
const num = (s: string) => Number(s.replace(',', '.'));
export const normCode = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-ZА-ЯІЇЄҐ0-9]/g, '');

/** One form for all cases, genders and both languages: "чёрная" and "чорний" meet here. */
export function canonical(word: string): string {
  for (const n of PREFIX_LENGTHS) {
    const group = word.length >= n ? BY_PREFIX.get(word.slice(0, n)) : undefined;
    if (group) return group;
  }
  if (!/[а-я]/.test(word)) return word;
  const stem = word.length < 4 ? word : word.replace(ENDING, '$1');
  // колено / коліно, дверь / двері: the vowels that differ between the languages.
  return stem.length < 4 ? stem : stem.replace(/[еио]/g, 'о').replace(/[ьъй]/g, '');
}

export function parseTitle(title: string): TitleFacts {
  const { size: pack, rest } = detectPack(title.replace(/\(\s*(copy|копія|копия)\s*\)/gi, ' '));
  const f: TitleFacts = { words: new Set(), names: new Set(), models: new Set(), numbers: new Set(), codes: new Set(), sizes: new Set(), colors: new Set(), measures: new Map(), dimensions: [], target: new Set(), pack };

  // "4в1" is a figure of speech; "(8US)" repeats the European size next to it.
  let text = rest.replace(/\d+\s?[вbx]\s?1(?!\d)/gi, ' ').replace(/\d{1,2}(?:[.,]\d)?\s?US(?![a-z])/g, ' ');
  // A mobile network or a print, never grams.
  text = text.replace(/(?<![\p{L}\d.,])([2-5])G(?![\p{L}\d])/gu, (_, n: string) => (f.names.add(`${n}g`), ' '));
  text = text.replace(NAMED_SIZE, (_, a: string, b?: string) => (addSizes(f, a, b), ' '));
  if (SHOES.test(rest)) text = text.replace(SHOE_SIZE, (_, a: string, b?: string) => (addSizes(f, a, b), ' '));

  text = text.replace(DIMENSIONS, (_, a: string, b: string, c?: string) => (f.dimensions.push([a, b, ...(c ? [c] : [])].map(num).sort((x, y) => x - y).join('x')), ' '));
  for (const { unit, factor, re } of UNITS) {
    text = text.replace(re, (_, n: string) => (f.measures.set(unit, [...(f.measures.get(unit) ?? []), num(n) * factor]), ' '));
  }
  // Letter sizes are uppercase and alone; the "L" of litres has left together with its number.
  text = text.replace(LETTER_SIZE, (_, s: string) => (addSizes(f, s.replace(/^X{2,}L$/, (x) => `${x.length - 1}XL`)), ' '));

  // Model codes: "NHK63-058", "HWESG9 51021".
  text = text.replace(LATIN_RUN, (raw) => {
    const parts = raw.split(/\s/);
    const head = parts[0]!;
    const codes = (/[a-z]/i.test(head) && /\d/.test(head) ? [raw] : parts).filter(isCode);
    for (const c of codes) f.codes.add(normCode(c));
    return codes.reduce((left, c) => left.replace(c, ' '), raw);
  });

  let afterName = false;
  let target = 0;
  const latinColors = new Set<string>();
  const add = (set: Set<string>, value: string) => {
    set.add(value);
    if (target > 0) f.target.add(value);
    target--;
  };
  for (const raw of fold(text).match(/\d+(?:[.,]\d+)?(?![a-z])|[a-z]+\d+[a-z]*|\d+[a-z]+|[a-z]+|[а-я]+/g) ?? []) {
    if (/^(для|for|до|пид|под)$/.test(raw)) {
      target = raw === 'для' || raw === 'for' ? 4 : 0;
      afterName = false;
    } else if (/^\d+([.,]\d+)?$/.test(raw)) {
      add(afterName ? f.models : f.numbers, String(num(raw)));
      afterName = false;
    } else if (/\d/.test(raw)) {
      add(f.models, raw);
      afterName = true;
    } else {
      const latin = /^[a-z]/.test(raw);
      const color = colorOf(raw, latin);
      if (color) {
        if (color.detail) continue;
        (latin ? latinColors : f.colors).add(color.name);
        afterName = false;
        continue;
      }
      const word = canonical(raw);
      if (STOP.has(raw) || FILLER.test(raw) || raw.length < 2) {
        if (!latin) afterName = false;
        continue;
      }
      const name = /^[a-z]/.test(word);
      add(name ? f.names : f.words, word);
      afterName = name;
    }
  }
  // "White Label" on an otherwise black backpack: the local word wins.
  if (!f.colors.size) f.colors = latinColors;
  return f;
}

function colorOf(word: string, latin: boolean): { name: string; detail: boolean } | null {
  for (const [name, local, english] of COLORS) {
    if (latin) {
      if (english.test(word)) return { name, detail: false };
      continue;
    }
    if (!local.test(word)) continue;
    const ending = word.replace(local, '').replace(/^(н|ист|ев)(?=.)/, '');
    if (ADJECTIVE.test(ending) || word === 'хаки') return { name, detail: false };
    if (OF_DETAIL.test(ending)) return { name, detail: true };
  }
  return null;
}

function isCode(raw: string) {
  const c = normCode(raw);
  return c.length >= 5 && c.replace(/\D/g, '').length >= 3 && !/^\d{1,2}[-./]\d{1,2}[-./]\d{2,4}$/.test(raw);
}

function addSizes(f: TitleFacts, a: string, b?: string) {
  if (!/^\d+$/.test(a)) f.sizes.add(a.toUpperCase());
  else for (let n = Number(a); n <= Number(b ?? a) && n - Number(a) < 12; n++) f.sizes.add(String(n));
}

/** The same title in another word order gives the same signature. */
export const signature = (f: TitleFacts) =>
  [
    ...f.words,
    ...f.names,
    ...f.models,
    ...f.numbers,
    ...f.codes,
    ...[...f.sizes].map((s) => `size:${s}`),
    ...[...f.colors].map((c) => `color:${c}`),
    ...[...f.measures].map(([u, v]) => `${u}:${v.join()}`),
    ...f.dimensions,
    `pack:${f.pack}`,
  ]
    .sort()
    .join(' ');

const CATEGORY_STOP = new Set(['для', 'на', 'з', 'с', 'и', 'та', 'в', 'из', 'у', 'до', 'по']);
/** Comparable words of a short name, such as a category. */
export function tokenize(text: string): string[] {
  return [...new Set((fold(text).match(/[a-zа-я]+|\d+/g) ?? []).filter((w) => !CATEGORY_STOP.has(w)).map(canonical))];
}
