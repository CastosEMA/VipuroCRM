import { ProductMatcher, STRONG_SCORE, detectPack } from './matching.rules.js';

const catalog = [
  { id: 'case15', sku: 'CASE-IP15-BLK', name: 'Чохол iPhone 15 чорний', price: 39900 },
  { id: 'case14', sku: 'CASE-IP14-BLK', name: 'Чохол iPhone 14 чорний', price: 34900 },
  { id: 'glass15', sku: 'GLASS-IP15', name: 'Захисне скло iPhone 15', price: 24900 },
  { id: 'chg65', sku: 'CHG-65W-GAN', name: 'Зарядка GaN 65W', price: 119900 },
  { id: 'cable', sku: 'CBL-USBC-2M', name: 'Кабель USB-C 2 м', price: 29900 },
];
const matcher = new ProductMatcher(catalog);
const best = (title: string, externalSku: string | null = null, price = 0) => matcher.match({ title, externalSku, price })[0];

describe('detectPack', () => {
  it.each([
    ['Скло iPhone 15, набір 3 шт', 3],
    ['Серветки 100 штук', 100],
    ['Кабель USB-C x2', 2],
    ['Чохол iPhone 15', 1],
    ['Плівка 5х10 см', 1],
    ['Кабель 1.5 м', 1],
    ['Штатив 120 см', 1],
  ])('%s -> %i', (title, size) => expect(detectPack(title).size).toBe(size));
});

describe('ProductMatcher', () => {
  it('matches the same SKU written differently', () => {
    expect(best('Зовсім інша назва', 'case ip15/blk')).toMatchObject({ productId: 'case15', reason: 'SKU' });
  });

  it('matches a differently worded title without any SKU', () => {
    expect(best('Силіконовий чохол для Apple iPhone 15 Black, чорний матовий')).toMatchObject({ productId: 'case15', reason: 'TITLE' });
  });

  it('matches a Russian title to a Ukrainian product', () => {
    const m = best('Чехол для iPhone 15 черный');
    expect(m?.productId).toBe('case15');
    expect(m!.score).toBeGreaterThanOrEqual(STRONG_SCORE);
  });

  it('never offers another model number', () => {
    const ids = matcher.match({ title: 'Чохол iPhone 16 чорний', externalSku: null, price: 0 }).map((m) => m.productId);
    expect(ids).not.toContain('case15');
    expect(ids).not.toContain('case14');
  });

  it('reads the pack size from the title', () => {
    expect(best('Захисне скло iPhone 15 (комплект 3 шт)', null, 59900)).toMatchObject({ productId: 'glass15', packSize: 3 });
  });

  it('understands a seller prefix around the same code', () => {
    expect(best('Кабель Type-C 2 м', 'ROZ-CBL-USBC-2M')).toMatchObject({ productId: 'cable', reason: 'SKU_PART' });
  });

  it('offers nothing for an unrelated item', () => {
    expect(best('Гумові чоботи зелені', 'BOOT-1')).toBeUndefined();
  });
});
