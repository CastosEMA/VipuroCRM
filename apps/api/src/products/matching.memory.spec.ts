import { describe, expect, it } from 'vitest';
import { MatchMemory, type Verdict } from './matching.memory.js';
import { ProductMatcher, sameBySku } from './matching.rules.js';
import { parseTitle } from './matching.words.js';

const product = (id: string, name: string, over: { sku?: string; price?: number } = {}) => ({ id, sku: id, name, price: 0, ...over });
/** How a listing looks against a single product, with an unrelated one beside it. */
const pair = (title: string, name: string, over: { sku?: string; productSku?: string; price?: number; productPrice?: number } = {}) =>
  new ProductMatcher([product('p', name, { sku: over.productSku ?? 'p', price: over.productPrice ?? 0 }), product('x', 'Каструля емальована з кришкою')], [title]).match({ title, externalSku: over.sku ?? null, price: over.price ?? 0 })[0];

describe('reading a title', () => {
  it('does not take an article number for litres, or dimensions for a pack', () => {
    expect(parseTitle('Жилет Gorham чорний, 100045167 L')).toMatchObject({ sizes: new Set(['L']), codes: new Set(['100045167']), measures: new Map() });
    expect(parseTitle('Рюкзак 34 x 25 x 14 см')).toMatchObject({ pack: 1, dimensions: ['14x25x34'] });
    expect(parseTitle('Сумка Noelle 4G Logo').measures.size).toBe(0);
    expect(parseTitle('Рюкзак 26 L')).toMatchObject({ sizes: new Set(), measures: new Map([['ml', [26000]]]) });
  });

  it('knows the colour of the product from the colour of its details', () => {
    expect([...parseTitle('Худі біле з червоним логотипом').colors]).toEqual(['white']);
    expect([...parseTitle('Сумка черная с золотистой фурнитурой').colors]).toEqual(['black']);
    expect([...parseTitle('Рюкзак Super Pack White Label чорний').colors]).toEqual(['black']);
    expect([...parseTitle('Сыр твердый, серия 5').colors]).toEqual([]);
  });

  it('reads Ukrainian and Russian alike', () => {
    const words = (t: string) => [...parseTitle(t).words].sort();
    expect(words('Женский кожаный кошелек на молнии')).toEqual(words('Жіночий шкіряний гаманець на блискавці'));
    expect(words('Компресс на колено холодный')).toEqual(words('Компрес на коліно холодний'));
  });
});

describe('pairs that must not be confused', () => {
  it.each([
    ['another size', 'Худі Paris Coeur Zipped біле L', 'Худі Paris Coeur Zipped біле M'],
    ['another colour', 'Сумка Rider Zip чорна через плече', 'Сумка Rider Zip белая через плечо'],
    ['another volume', 'Сумка Undeniable 5.0 25L чорна', 'Сумка Undeniable 5.0 40L черная'],
    ['another model', 'Чохол iPhone 14 чорний', 'Чохол iPhone 15 чорний'],
    ['another memory', 'Телефон Galaxy S24 128 ГБ', 'Телефон Galaxy S24 256GB'],
    ['another length', 'Кабель USB Type-C 1 м', 'Кабель USB Type-C 2 м'],
  ])('%s', (_, a, b) => expect(pair(a, b)).toBeUndefined());

  it('a case is not a phone, whatever the price says', () => {
    expect(pair('Чохол для iPhone 15 Pro', 'iPhone 15 Pro 128GB')).toBeUndefined();
  });

  it('one brand and one colour are not enough to be sure', () => {
    const m = pair('Чоловіча сумка Lacoste чорна шкіряна', 'Сумка Lacoste Monogram черная мужская');
    expect(m).toMatchObject({ strong: false, doubts: ['VAGUE'] });
  });

  it('two products that fit equally are left to a person', () => {
    const m = new ProductMatcher([product('a', 'Рюкзак Refugio Daypack 26L чорний'), product('b', 'Рюкзак Refugio Daypack 26L чорний міський')]).match({ title: 'Рюкзак Refugio Daypack 26 л черный', externalSku: null, price: 0 });
    expect(m).toHaveLength(2);
    expect(m[0]).toMatchObject({ strong: false, doubts: ['TWINS'] });
  });

  it('the same article on another size is shown with a warning, never as certain', () => {
    expect(pair('Кросівки Balance 1906 M1906RV 43', 'Кроссовки Balance 1906 M1906RV 41', { sku: 'M1906RV', productSku: 'M1906RV' })).toMatchObject({ strong: false, doubts: ['SIZE'] });
  });

  it('doubts a pack that does not divide and a price that is far off', () => {
    expect(pair('Захисне скло iPhone 15', 'Захисне скло iPhone 15, 3 шт')).toMatchObject({ strong: false, doubts: ['PACK'], packSize: 1 });
    expect(pair('Захисне скло iPhone 15', 'Защитное стекло iPhone 15', { price: 10000, productPrice: 50000 })!.doubts).toContain('PRICE');
  });
});

describe('pairs that must be found', () => {
  it.each([
    ['Чехол для Apple iPhone 15 черный матовый', 'Чохол Айфон 15 чорний'],
    ['Жіноча сумка Saint Laurent Le 5 à 7 чорна через плече, модна сумочка багет', 'Женская сумка Saint Laurent Le 5 A 7 черная кожаная сумка-багет Италия'],
    ['Чоловіча сумка Rider 2.0 Zip Dior чорна, шкіряна сумка-месенджер', 'Сумка мужская Dior Rider 2.0 Zip черная через плечо мессенджер'],
    ['Спортивна балаклава Hyperwarm Hood чорна, N.HK.63.058.OS', 'Балаклава Hyperwarm Hood NHK63-058 черная мужская маска зимняя'],
  ])('%s', (a, b) => expect(pair(a, b)).toMatchObject({ productId: 'p', strong: true }));
});

describe('linking by SKU without asking', () => {
  const same = (sku: string, title: string, name: string) => sameBySku({ title, sku }, { name, sku });
  it('trusts a real article and nothing else', () => {
    expect(same('CASE-15', 'Чехол черный', 'Чохол iPhone 15')).toBe(true);
    expect(same('M1906RV', 'Кросівки 1906 M1906RV 43', 'Кроссовки 1906 M1906RV 41')).toBe(false);
    expect(same('Nike', 'Рюкзак Nike Hayward', 'Сумка Nike Heritage')).toBe(false);
    expect(same('Nike', 'Рюкзак Nike Hayward (COPY)', 'Рюкзак Nike Hayward')).toBe(true);
    expect(same('GLASS-15', 'Скло iPhone 15, 3 шт', 'Скло iPhone 15')).toBe(false);
  });
});

describe('what people decided before', () => {
  const v = (organizationId: string, listingTitle: string, productName: string, same = true, ids: [string, string] | null = null): Verdict => ({ organizationId, listingId: ids?.[0] ?? null, productId: ids?.[1] ?? null, same, listingTitle, productName });
  const ask = (verdicts: Verdict[], title = 'Торба міська полотняна', name = 'Шопер тканинний') =>
    new ProductMatcher([product('p', name), product('x', 'Каструля')], [title], new MatchMemory(verdicts, 'me')).match({ id: 'l', title, externalSku: null, price: 0 })[0];
  const [title, name] = ['Торба міська полотняна', 'Шопер тканинний'];
  const alike = ['Рюкзак Refugio Daypack 26L чорний', 'Рюкзак Refugio Daypack 26 л черный'] as const;

  it('own answer is final, in both directions', () => {
    expect(ask([])).toBeUndefined();
    // Not a word in common, and the order of words does not matter.
    expect(ask([v('me', title, name)], 'Полотняна торба міська')).toMatchObject({ productId: 'p', strong: true, reason: 'MEMORY' });
    expect(ask([v('stranger', title, name)])).toMatchObject({ strong: false });
    expect(ask([v('me', alike[0], alike[1], false)], ...alike)).toBeUndefined();
    expect(ask([v('me', 'щось', 'інше', false, ['l', 'p'])], ...alike)).toBeUndefined();
  });

  it('counts other sellers, not their clicks', () => {
    const before = ask([], ...alike)!;
    expect(before.strong).toBe(true);
    // Ten answers of one seller are one voice: it lowers the score but does not decide.
    const one = ask(Array.from({ length: 10 }, () => v('other', alike[0], alike[1], false)), ...alike)!;
    expect(one.strong).toBe(false);
    expect(one.score).toBeGreaterThan(0.45);
    expect(ask([v('a', ...alike), v('b', ...alike)], ...alike)).toMatchObject({ strong: true, reason: 'MEMORY' });
    // Strangers cannot talk us into joining two colours; the seller can.
    const colours = ['Рюкзак Refugio Daypack чорний', 'Рюкзак Refugio Daypack білий'] as const;
    expect(ask([v('a', ...colours), v('b', ...colours)], ...colours)).toBeUndefined();
    expect(ask([v('me', ...colours)], ...colours)).toMatchObject({ strong: true });
  });

  const brand = (source: string, same = true) => ['Сумка', 'Рюкзак', 'Ремінь', 'Гаманець'].map((w, i) => v(source, `${w} Лонгшам фасон${'абвг'[i]}`, `${w} Longchamp фасон${'абвг'[i]}`, same));
  it('learns that two words mean the same', () => {
    expect(new MatchMemory(brand('me'), 'me').words.size).toBe(1);
    expect([...new MatchMemory(brand('me'), 'me').words.values()]).toEqual(['longchamp']);
  });

  it('does not learn from one stranger, from repeats, from brands or against a rejection', () => {
    const words = (list: Verdict[]) => new MatchMemory(list, 'me').words.size;
    expect(words(brand('stranger'))).toBe(0);
    expect(words([...brand('a').slice(0, 2), ...brand('b').slice(2)])).toBe(1);
    expect(words(Array.from({ length: 9 }, () => brand('me')[0]!))).toBe(0);
    expect(words([...brand('me'), v('me', 'Парасоля Лонгшам', 'Парасоля Longchamp', false)])).toBe(0);
    expect(words(['Сумка', 'Рюкзак', 'Ремінь'].map((w) => v('me', `${w} Gucci`, `${w} Prada`)))).toBe(0);
  });

  it('keeps a contradiction even between learned words', () => {
    expect(ask(brand('me'), 'Сумка Лонгшам чорна', 'Сумка Longchamp біла')).toBeUndefined();
  });
});

describe('a large shop', () => {
  it('matches thousands of listings in reasonable time', () => {
    const kinds = ['Сумка', 'Рюкзак', 'Гаманець', 'Ремінь', 'Футболка'];
    const name = (i: number) => `${kinds[i % 5]} чорна міська стильна Model${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + (Math.floor(i / 26) % 26))} ${i}`;
    const products = Array.from({ length: 3000 }, (_, i) => product(`p${i}`, name(i)));
    const matcher = new ProductMatcher(products, products.map((p) => p.name));
    const started = performance.now();
    for (let i = 0; i < 500; i++) expect(matcher.match({ title: name(i), externalSku: null, price: 0 })[0]!.productId).toBe(`p${i}`);
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});
