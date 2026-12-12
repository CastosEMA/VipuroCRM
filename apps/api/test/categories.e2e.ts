import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { MarketplaceError, type NormalizedListing } from '../src/marketplaces/marketplace.types.js';
import { SyncRunner } from '../src/sync/sync-runner.service.js';
import { createTestApp, registerOrg } from './app.js';
import type { FakePromAdapter, FakeRozetkaAdapter } from './fake-prom.js';

let app: INestApplication;
let prom: FakePromAdapter;
let rozetka: FakeRozetkaAdapter;
const api = () => request(app.getHttpServer());

const listing = (id: string, sku: string, category: string, categoryId: string, ownCategory: string | null): NormalizedListing => ({
  externalId: id, externalSku: sku, title: sku, price: 10000, currency: 'UAH', quantity: 5, status: 'ACTIVE', externalStatus: 'x', url: null, imageUrl: null,
  content: { titleUk: sku, titleRu: null, descriptionUk: 'Опис', descriptionRu: null, keywords: null, category, categoryId, ownCategory, images: [], lockedFields: [] },
});

async function setup() {
  const { token } = await registerOrg(app);
  const h = { Authorization: `Bearer ${token}` };
  const product = async (sku: string) => (await api().post('/api/products').set(h).send({ sku, name: sku, price: 10000, cost: 4000 }).expect(201)).body.id as string;
  const list = async () => (await api().get('/api/categories').set(h).expect(200)).body;
  const create = async (name: string) => (await api().post('/api/categories').set(h).send({ name }).expect(201)).body.id as string;
  const shop = async (marketplace: 'PROM' | 'ROZETKA', listings: NormalizedListing[]) => {
    const id = (await api().post('/api/shops').set(h).send({ marketplace, name: marketplace, credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id as string;
    (marketplace === 'PROM' ? prom : rozetka).listings = listings;
    await app.get(SyncRunner).run(id, 'LISTINGS', { manual: true });
  };
  return { h, product, list, create, shop };
}

beforeAll(async () => {
  ({ app, fake: prom, rozetka } = await createTestApp());
  rozetka.categories = [
    { id: '10', name: 'Шкарпетки', path: ['Одяг'], leaf: false },
    { id: '11', name: 'Чоловічі шкарпетки', path: ['Одяг', 'Шкарпетки'], leaf: true },
    { id: '12', name: 'Жіночі шкарпетки', path: ['Одяг', 'Шкарпетки'], leaf: true },
  ];
});
afterAll(async () => {
  await app?.close();
});

describe('Categories', () => {
  it('builds categories from the seller\'s own groups and shows where Prom put the products', async () => {
    const { h, product, list, create, shop } = await setup();
    for (const s of ['A', 'B', 'C', 'D']) await product(s);
    const kept = await create('взуття');
    await shop('PROM', [listing('1', 'A', 'Носки чоловічі', '501', 'Шкарпетки чоловічі'), listing('2', 'B', 'Подарункові набори', '502', 'Шкарпетки чоловічі'), listing('3', 'C', 'Кросівки', '503', 'Взуття')]);

    expect((await api().post('/api/categories/import').set(h).expect(200)).body).toEqual({ created: 1, assigned: 3 });
    const { items, uncategorized } = await list();
    expect(uncategorized).toBe(1);
    expect(items.find((c: any) => c.id === kept)).toMatchObject({ name: 'взуття', products: 1 });
    expect(items.find((c: any) => c.name === 'Шкарпетки чоловічі')).toMatchObject({ products: 2, rozetka: null, onProm: expect.arrayContaining([{ name: 'Носки чоловічі', products: 1 }, { name: 'Подарункові набори', products: 1 }]) });
    expect((await api().post('/api/categories/import').set(h).expect(200)).body).toEqual({ created: 0, assigned: 0 });
  });

  it('suggests a Rozetka category, checks the choice and flags misplaced products', async () => {
    const { h, product, list, create, shop } = await setup();
    const [a, b] = [await product('A'), await product('B')];
    const id = await create('Шкарпетки чоловічі');
    await api().post('/api/categories/assign').set(h).send({ productIds: [a, b], categoryId: id }).expect(200);
    await api().get('/api/categories/rozetka/search?q=шкарпетки').set(h).expect(400);
    await shop('ROZETKA', [listing('1', 'A', 'Жіночі шкарпетки', '12', null)]);

    const { body } = await api().get(`/api/categories/${id}/suggestions`).set(h).expect(200);
    expect(body.items.map((i: any) => [i.id, i.products])).toEqual([['12', 1], ['11', 0]]);

    const bind = (rz: unknown) => api().patch(`/api/categories/${id}`).set(h).send({ rozetka: rz });
    await bind({ id: '10' }).expect(400); // a section, not an end category
    await bind({ id: '999' }).expect(400);
    await bind({ id: '11' }).expect(200);
    expect((await list()).items[0]).toMatchObject({ rozetka: { id: '11', name: 'Одяг → Шкарпетки → Чоловічі шкарпетки' }, misplacedOnRozetka: 1 });

    // An exception for one product stops the warning and survives on the product.
    await api().patch(`/api/products/${a}`).set(h).send({ rozetkaCategory: { id: '12' } }).expect(200);
    expect((await list()).items[0].misplacedOnRozetka).toBe(0);
    expect((await api().get(`/api/products/${a}`).set(h).expect(200)).body).toMatchObject({ price: 10000, cost: 4000 }); // an edit of one field leaves the rest
    expect((await api().get(`/api/products/${a}`).set(h).expect(200)).body).toMatchObject({ category: { id, rozetkaId: '11' }, rozetkaCategoryId: '12', rozetkaCategoryName: 'Одяг → Шкарпетки → Жіночі шкарпетки' });
    await api().patch(`/api/products/${a}`).set(h).send({ rozetkaCategory: null }).expect(200);
    expect((await list()).items[0].misplacedOnRozetka).toBe(1);
    await bind(null).expect(200);
    expect((await list()).items[0].rozetka).toBeNull();
  });

  it('binds by id without a Rozetka shop or when Rozetka is down', async () => {
    const { h, list, create, shop } = await setup();
    const id = await create('Каструлі');
    await api().patch(`/api/categories/${id}`).set(h).send({ rozetka: { id: '777', name: null } }).expect(200);
    expect((await list()).items[0].rozetka).toEqual({ id: '777', name: null });
    await shop('ROZETKA', []);
    const original = rozetka.findCategories;
    rozetka.findCategories = async () => { throw new MarketplaceError('недоступно', 503, true); };
    await api().get('/api/categories/rozetka/search?q=каструлі').set(h).expect(502);
    await api().patch(`/api/categories/${id}`).set(h).send({ rozetka: { id: '778' } }).expect(200);
    rozetka.findCategories = original;
  });

  it('keeps organizations apart, names unique and products alive', async () => {
    const a = await setup();
    const b = await setup();
    const id = await a.create('Посуд');
    const product = await a.product('A');
    await a.create('Інше');
    await api().post('/api/categories').set(a.h).send({ name: 'ПОСУД' }).expect(409);
    await api().patch(`/api/categories/${id}`).set(a.h).send({ name: 'інше' }).expect(409);
    await api().patch(`/api/categories/${id}`).set(b.h).send({ name: 'Моє' }).expect(404);
    await api().delete(`/api/categories/${id}`).set(b.h).expect(404);
    await api().post('/api/categories/assign').set(b.h).send({ productIds: [product], categoryId: id }).expect(404);
    const other = await b.create('Чужа');
    await api().patch(`/api/products/${product}`).set(a.h).send({ categoryId: other }).expect(404);
    expect((await api().post('/api/categories/assign').set(b.h).send({ productIds: [product], categoryId: other }).expect(200)).body).toEqual({ assigned: 0 });

    await api().patch(`/api/products/${product}`).set(a.h).send({ categoryId: id }).expect(200);
    const inCategory = async (c: string) => (await api().get(`/api/products?category=${c}`).set(a.h).expect(200)).body.total;
    expect([await inCategory(id), await inCategory('none')]).toEqual([1, 0]);
    await api().delete(`/api/categories/${id}`).set(a.h).expect(204);
    expect([await inCategory('none')]).toEqual([1]);
  });
});
