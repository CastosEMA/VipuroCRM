import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { MarketplaceError, type NormalizedListing } from '../src/marketplaces/marketplace.types.js';
import { SyncRunner } from '../src/sync/sync-runner.service.js';
import { createTestApp, registerOrg } from './app.js';
import type { FakePromAdapter, FakeRozetkaAdapter } from './fake-prom.js';

let app: INestApplication;
let prisma: PrismaService;
let prom: FakePromAdapter;
let rozetka: FakeRozetkaAdapter;
const api = () => request(app.getHttpServer());

const listing = (id: string, sku: string, over: Partial<NormalizedListing> = {}): NormalizedListing => ({
  externalId: id, externalSku: sku, title: `Шкарпетки ${sku}`, price: 10000, currency: 'UAH', quantity: 5, status: 'ACTIVE', externalStatus: 'on_display', url: null, imageUrl: null, variantGroup: '321',
  content: { titleUk: `Шкарпетки ${sku}`, titleRu: null, descriptionUk: '<p>Бавовна <b>80%</b></p><script>x</script>', descriptionRu: null, keywords: null, category: 'Шкарпетки', images: ['https://x/1.jpg'], lockedFields: [] },
  ...over,
});

async function setup() {
  const { token } = await registerOrg(app);
  const h = { Authorization: `Bearer ${token}` };
  const product = async (sku: string, stockOnHand = 5) => (await api().post('/api/products').set(h).send({ sku, name: `Шкарпетки ${sku}`, price: 10000, cost: 4000, stockOnHand }).expect(201)).body.id as string;
  const get = async (id: string) => (await api().get(`/api/products/${id}`).set(h).expect(200)).body;
  const shop = async (marketplace: string, listings: NormalizedListing[]) => {
    const id = (await api().post('/api/shops').set(h).send({ marketplace, name: marketplace, credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id as string;
    (marketplace === 'PROM' ? prom : rozetka).listings = listings;
    await app.get(SyncRunner).run(id, 'LISTINGS', { manual: true });
    return id;
  };
  return { h, product, get, shop };
}

beforeAll(async () => {
  ({ app, prisma, fake: prom, rozetka } = await createTestApp());
});
afterAll(async () => {
  await app?.close();
});

describe('Variants', () => {
  it('groups existing products, adds a new one and keeps stock apart', async () => {
    const { h, product, get } = await setup();
    const [small, large] = [await product('S'), await product('L')];
    const body = { name: 'Шкарпетки', axes: ['Розмір'], variants: [{ productId: small, options: { Розмір: '39–42' } }, { productId: large, options: { Розмір: '43–46' } }, { sku: 'K', options: { Розмір: '35–38' }, stockOnHand: 3 }] };
    await api().put(`/api/products/${small}/variants`).set(h).send(body).expect(200);

    const { group } = await get(large);
    expect(group).toMatchObject({ name: 'Шкарпетки', axes: ['Розмір'] });
    expect(group.variants.map((v: any) => [v.sku, v.options['Розмір'], v.available]).sort()).toEqual([['K', '35–38', 3], ['L', '43–46', 5], ['S', '39–42', 5]]);
    const added = await get(group.variants.find((v: any) => v.sku === 'K').id);
    expect(added).toMatchObject({ name: 'Шкарпетки 35–38', price: 10000, cost: 4000, stockOnHand: 3 });
    expect(added.movements).toHaveLength(1);

    // Leaving one out makes it standalone; it is not deleted.
    await api().put(`/api/products/${small}/variants`).set(h).send({ ...body, variants: [body.variants[0], { productId: added.id, options: { Розмір: '35–38' } }] }).expect(200);
    expect((await get(large)).group).toBeNull();
    expect((await get(small)).group.variants).toHaveLength(2);

    await api().delete(`/api/products/${small}/variants`).set(h).expect(204);
    expect(await get(added.id)).toMatchObject({ group: null, options: {}, stockOnHand: 3 });
  });

  it('rejects twins, taken SKUs, lone variants and other organizations', async () => {
    const a = await setup();
    const b = await setup();
    const [one, two, three, four] = [await a.product('1'), await a.product('2'), await a.product('3'), await a.product('4')];
    const foreign = await b.product('X');
    const put = (id: string, variants: unknown[], h = a.h) => api().put(`/api/products/${id}/variants`).set(h).send({ name: 'Т', axes: ['Колір'], variants });
    const v = (productId: string, c: string) => ({ productId, options: { Колір: c } });
    await put(one, [v(one, 'чорний'), v(two, 'Чорний')]).expect(400);
    await put(one, [v(one, 'чорний')]).expect(400);
    await put(one, [v(two, 'чорний'), v(three, 'білий')]).expect(400);
    await put(one, [v(one, 'чорний'), { sku: '2', options: { Колір: 'білий' } }]).expect(409);
    await put(one, [v(one, 'чорний'), v(foreign, 'білий')]).expect(404);
    await put(one, [v(one, 'чорний'), v(foreign, 'білий')], b.h).expect(404);
    expect(await prisma.productGroup.count({ where: { name: 'Т' } })).toBe(0);
    await put(one, [v(one, 'чорний'), v(two, 'білий')]).expect(200);
    await put(three, [v(three, 'чорний'), v(two, 'білий')]).expect(409);
    await put(three, [v(three, 'чорний'), v(four, 'білий')]).expect(200);
    await api().delete(`/api/products/${one}/variants`).set(b.h).expect(404);
  });

  it('suggests what the marketplace already keeps as variants', async () => {
    const { product, get, shop } = await setup();
    const [small, large] = [await product('S'), await product('L')];
    await product('HAT');
    await shop('PROM', [listing('1', 'S'), listing('2', 'L'), listing('3', 'HAT', { variantGroup: null })]);
    expect((await get(small)).groupSuggestion.map((p: any) => p.id)).toEqual([large]);
  });
});

describe('Storefronts', () => {
  it('shows each marketplace text as plain text with its problems', async () => {
    const { product, get, shop } = await setup();
    const id = await product('S');
    await shop('PROM', [listing('1', 'S')]);
    await shop('ROZETKA', [listing('2', 'S', { content: { ...listing('2', 'S').content!, titleUk: null, titleRu: 'Носки', lockedFields: ['name'] } })]);
    const { storefronts } = await get(id);
    expect(storefronts.map((s: any) => [s.shop.marketplace, s.content.issues, s.canLoadAttributes])).toEqual([
      ['PROM', ['NO_KEYWORDS'], false],
      ['ROZETKA', ['NO_TITLE_UK'], true],
    ]);
    expect(storefronts[0].content.descriptionUk).toBe('Бавовна 80%');
    expect(storefronts[1].content.lockedFields).toEqual(['name']);
  });

  it('loads characteristics on request and keeps them through the next sync', async () => {
    const { h, product, get, shop } = await setup();
    const id = await product('S');
    const promId = await shop('PROM', [listing('1', 'S')]);
    const rozetkaId = await shop('ROZETKA', [listing('2', 'S')]);
    const byShop = async (s: string) => (await get(id)).storefronts.find((x: any) => x.shop.id === s);
    const target = (await byShop(rozetkaId)).listingId;
    await api().post(`/api/listings/${(await byShop(promId)).listingId}/attributes`).set(h).expect(400);

    rozetka.attributes = new MarketplaceError('недоступно', 503, true);
    await api().post(`/api/listings/${target}/attributes`).set(h).expect(502);
    rozetka.attributes = [{ id: '1', title: 'Розмір', value: '39, 42', unit: null }];
    await api().post(`/api/listings/${target}/attributes`).set(h).expect(200);
    await api().post(`/api/listings/${target}/attributes`).set((await setup()).h).expect(404);
    rozetka.listings = [listing('2', 'S')];
    await app.get(SyncRunner).run(rozetkaId, 'LISTINGS', { manual: true });
    expect((await byShop(rozetkaId)).content.attributes).toEqual(rozetka.attributes);
  });

  it('takes the description when a product is created from a listing', async () => {
    const { h, shop } = await setup();
    const shopId = await shop('PROM', [listing('1', 'NEW')]);
    const l = await prisma.listing.findFirstOrThrow({ where: { shopId } });
    await api().post('/api/listings/to-catalog').set(h).send({ listingIds: [l.id] }).expect(201);
    expect((await prisma.product.findFirstOrThrow({ where: { organizationId: l.organizationId } })).description).toBe('Бавовна 80%');
  });
});
