import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import type { NormalizedListing } from '../src/marketplaces/marketplace.types.js';
import { mapPromOrder } from '../src/marketplaces/prom/prom.mapper.js';
import { promOrder } from '../src/marketplaces/prom/prom.spec.js';
import { mapRozetkaOrder } from '../src/marketplaces/rozetka/rozetka.mapper.js';
import { rozetkaOrder } from '../src/marketplaces/rozetka/rozetka.spec.js';
import { SyncRunner } from '../src/sync/sync-runner.service.js';
import { createTestApp, registerOrg } from './app.js';
import type { FakePromAdapter, FakeRozetkaAdapter } from './fake-prom.js';

let app: INestApplication;
let prisma: PrismaService;
let prom: FakePromAdapter;
let rozetka: FakeRozetkaAdapter;
let runner: SyncRunner;

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const api = () => request(app.getHttpServer());

const listing = (over: Partial<NormalizedListing>): NormalizedListing => ({
  externalId: '1', externalSku: null, title: '', price: 10000, currency: 'UAH', quantity: 5, status: 'ACTIVE', externalStatus: 'on_display', url: null, imageUrl: null, ...over,
});

/** One product sold as a single on Prom and as a set of 3, under another name, on Rozetka. */
async function setup() {
  const { token } = await registerOrg(app);
  const h = auth(token);
  const shop = async (marketplace: string) => {
    const id = (await api().post('/api/shops').set(h).send({ marketplace, name: marketplace, credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id as string;
    await api().patch(`/api/shops/${id}`).set(h).send({ writeLocked: false }).expect(200);
    return id;
  };
  const promId = await shop('PROM');
  const rozetkaId = await shop('ROZETKA');
  const product = (await api().post('/api/products').set(h).send({ sku: 'GLASS-15', name: 'Захисне скло iPhone 15', price: 20000, cost: 6000, stockOnHand: 10 }).expect(201)).body.id as string;
  prom.listings = [listing({ externalId: '777', externalSku: 'GLASS-15', title: 'Захисне скло iPhone 15', price: 20000, quantity: 10 })];
  rozetka.listings = [listing({ externalId: '38221768', externalSku: 'ART-99', title: 'Защитное стекло для iPhone 15, набор 3 шт', price: 50000, quantity: 10, commissionBp: 2000 })];
  await runner.run(promId, 'LISTINGS', { manual: true });
  await runner.run(rozetkaId, 'LISTINGS', { manual: true });
  const stock = async () => {
    const p = await prisma.product.findUniqueOrThrow({ where: { id: product } });
    return [p.stockOnHand, p.stockReserved];
  };
  const suggestion = async () => (await api().get('/api/listings/suggestions').set(h).expect(200)).body;
  return { token, h, promId, rozetkaId, product, stock, suggestion };
}

beforeAll(async () => {
  ({ app, prisma, fake: prom, rozetka } = await createTestApp());
  runner = app.get(SyncRunner);
});
afterAll(async () => {
  await app?.close();
});
beforeEach(() => {
  for (const f of [prom, rozetka]) {
    f.orders = [];
    f.listings = [];
    f.updates = [];
    f.refuse = {};
  }
});

describe('Linking one product across marketplaces', () => {
  it('suggests the pair, and one link moves stock by whole packs on both sides', async () => {
    const t = await setup();
    const s = await t.suggestion();
    expect(s.items).toHaveLength(1); // Prom was linked by SKU on its own.
    expect(s.items[0]).toMatchObject({ listing: { externalSku: 'ART-99' }, candidates: [{ productId: t.product, packSize: 3, strong: true }] });

    // An order that came before the link starts holding stock once linked.
    rozetka.orders = [mapRozetkaOrder(rozetkaOrder({ id: 1 }))]; // 2 sets
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    expect(await t.stock()).toEqual([10, 0]);
    await api().post('/api/listings/link').set(t.h).send({ items: [{ listingId: s.items[0].listing.id, productId: t.product, packSize: 3 }] }).expect(201);
    expect(await t.stock()).toEqual([10, 6]);
    expect((await t.suggestion()).items).toHaveLength(0);

    const plan = (await api().get(`/api/pricing/plan?productId=${t.product}`).set(t.h).expect(200)).body;
    const by = Object.fromEntries(plan.map((p: { shop: { marketplace: string } }) => [p.shop.marketplace, p]));
    expect(by.PROM).toMatchObject({ newQuantity: 4, packSize: 1, warnings: ['NO_COMMISSION'] });
    // 500 − 20 % − 3 × 60
    expect(by.ROZETKA).toMatchObject({ newQuantity: 1, packSize: 3, commissionBp: 2000, currentProfit: 22000 });

    // Re-sync changes nothing; unlinking frees the stock and survives the next sync.
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    expect(await t.stock()).toEqual([10, 6]);
    await api().post('/api/listings/link').set(t.h).send({ items: [{ listingId: s.items[0].listing.id, productId: null }] }).expect(201);
    expect(await t.stock()).toEqual([10, 0]);
    await runner.run(t.rozetkaId, 'LISTINGS', { manual: true });
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    expect(await t.stock()).toEqual([10, 0]);
  });

  it('remembers "not the same" and what was confirmed, and shares it only between sellers who agreed', async () => {
    const t = await setup();
    const l = (await t.suggestion()).items[0].listing;
    await api().post(`/api/listings/${l.id}/not-same`).set(t.h).send({ productId: t.product }).expect(200);
    expect((await t.suggestion()).items).toEqual([]);
    const stored = async () => (await prisma.matchVerdict.findMany({ where: { listingId: l.id } })).map((v) => v.same);
    expect(await stored()).toEqual([false]);

    // Changing one's mind by hand replaces the answer; unlinking takes it back.
    const link = (productId: string | null) => api().post('/api/listings/link').set(t.h).send({ items: [{ listingId: l.id, productId }] }).expect(201);
    await link(t.product);
    expect(await stored()).toEqual([true]);
    await api().post(`/api/listings/${l.id}/not-same`).set(t.h).send({ productId: t.product }).expect(409);
    await link(null);
    expect(await stored()).toEqual([]);
    await link(t.product);

    // Two sellers confirmed the pair of titles that a third one has under other words.
    const share = (h: Record<string, string>) => api().patch('/api/organization/match-sharing').set(h).send({ shareMatches: true }).expect(200);
    const seller = async () => {
      const s = await setup();
      const shops = await prisma.listing.findMany({ where: { shopId: s.rozetkaId } });
      await prisma.listing.update({ where: { id: shops[0]!.id }, data: { title: 'Бронескельце Айф' } });
      const ask = async () => (await s.suggestion()).items[0]?.candidates[0];
      return { ...s, listingId: shops[0]!.id, ask };
    };
    const [a, b, c] = [await seller(), await seller(), await seller()];
    for (const s of [a, b]) await api().post('/api/listings/link').set(s.h).send({ items: [{ listingId: s.listingId, productId: s.product }] }).expect(201);
    expect(await c.ask()).toBeUndefined();
    await share(c.h);
    expect(await c.ask()).toBeUndefined();
    await share(a.h);
    await share(b.h);
    expect(await c.ask()).toMatchObject({ productId: c.product, reason: 'MEMORY', strong: true });
    await api().patch('/api/organization/match-sharing').set(b.h).send({ shareMatches: false }).expect(200);
    expect(await c.ask()).toMatchObject({ strong: false });
    // Whoever stops sharing stops receiving, though the others still share.
    await share(b.h);
    await api().patch('/api/organization/match-sharing').set(c.h).send({ shareMatches: false }).expect(200);
    expect(await c.ask()).toBeUndefined();

    // Nobody answers for another seller.
    await api().post(`/api/listings/${c.listingId}/not-same`).set(a.h).send({ productId: a.product }).expect(404);
    await api().post(`/api/listings/${a.listingId}/not-same`).set(a.h).send({ productId: c.product }).expect(404);
  });

  it('does not merge sizes that share one article', async () => {
    const t = await setup();
    const boots = (await api().post('/api/products').set(t.h).send({ sku: 'M1906', name: 'Кросівки Balance 1906 41', stockOnHand: 1 }).expect(201)).body.id;
    prom.listings = ['41', '42'].map((s) => listing({ externalId: `19${s}`, externalSku: 'M1906', title: `Кроссовки Balance 1906 ${s}` }));
    await runner.run(t.promId, 'LISTINGS', { manual: true });
    const linked = await prisma.listing.findMany({ where: { shopId: t.promId, externalSku: 'M1906' }, orderBy: { externalId: 'asc' } });
    expect(linked.map((l) => l.productId)).toEqual([boots, null]);
    // An order for the other size must not take the stock of this one either.
    prom.orders = [mapPromOrder(promOrder({ id: 90, products: [{ ...promOrder().products[0]!, id: 1942, sku: 'M1906', external_id: null, name: 'Кроссовки Balance 1906 42' }] }))];
    await runner.run(t.promId, 'ORDERS', { manual: true });
    expect(await prisma.product.findUniqueOrThrow({ where: { id: boots } })).toMatchObject({ stockOnHand: 1, stockReserved: 0 });
  });

  it('keeps shipped orders as they were when a listing is relinked', async () => {
    const t = await setup();
    const other = (await api().post('/api/products').set(t.h).send({ sku: 'OTHER', name: 'Інше', stockOnHand: 5 }).expect(201)).body.id;
    prom.orders = [mapPromOrder(promOrder({ id: 50, status: 'received' }))]; // listing 777 × 2
    await runner.run(t.promId, 'ORDERS', { manual: true });
    const order = await prisma.order.findFirstOrThrow({ where: { shopId: t.promId } });
    await api().post(`/api/orders/${order.id}/status`).set(t.h).send({ status: 'SHIPPED' }).expect(201);
    expect(await t.stock()).toEqual([8, 0]);
    const l = await prisma.listing.findFirstOrThrow({ where: { shopId: t.promId } });
    await api().post('/api/listings/link').set(t.h).send({ items: [{ listingId: l.id, productId: other }] }).expect(201);
    // A later change of the same order must not move its history to the other product.
    prom.orders = [mapPromOrder(promOrder({ id: 50, status: 'received', client_notes: 'нова нотатка' }))];
    expect(await runner.run(t.promId, 'ORDERS', { manual: true })).toMatchObject({ updated: 1 });
    expect(await t.stock()).toEqual([8, 0]);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: other } })).stockOnHand).toBe(5);
  });

  it('does not subtract orders that were finished before the shop was connected', async () => {
    const t = await setup();
    prom.orders = [mapPromOrder(promOrder({ id: 60, status: 'delivered' }))]; // placed in July
    await runner.run(t.promId, 'ORDERS', { manual: true });
    expect(await t.stock()).toEqual([10, 0]);
  });

  it('builds the catalog from listings, counting open orders on top of the marketplace stock', async () => {
    const t = await setup();
    prom.listings = [listing({ externalId: '900', externalSku: 'NEW-1', title: 'Новий товар', price: 30000, quantity: 7 })];
    prom.orders = [mapPromOrder(promOrder({ id: 70, products: [{ ...promOrder().products[0]!, id: 900, sku: 'NEW-1', external_id: null }] }))];
    await runner.run(t.promId, 'LISTINGS', { manual: true });
    await runner.run(t.promId, 'ORDERS', { manual: true });
    const l = await prisma.listing.findFirstOrThrow({ where: { shopId: t.promId, externalId: '900' } });
    const res = await api().post('/api/listings/to-catalog').set(t.h).send({ listingIds: [l.id] }).expect(201);
    expect(res.body).toEqual({ created: 1, skipped: [] });
    expect(await prisma.product.findFirstOrThrow({ where: { sku: 'NEW-1', listings: { some: { id: l.id } } } })).toMatchObject({ price: 30000, stockOnHand: 9, stockReserved: 2 });
  });
});

describe('Presets', () => {
  async function linked() {
    const t = await setup();
    const id = (await t.suggestion()).items[0].listing.id as string;
    await api().post('/api/listings/link').set(t.h).send({ items: [{ listingId: id, productId: t.product, packSize: 3 }] }).expect(201);
    const preset = (await api().post('/api/pricing/presets').set(t.h).send({ name: 'Rozetka', coverCommission: true, rounding: 'NINE', stockBuffer: 1 }).expect(201)).body.id as string;
    await api().patch(`/api/shops/${t.rozetkaId}`).set(t.h).send({ presetId: preset }).expect(200);
    const row = async () => (await api().get(`/api/pricing/plan?shopId=${t.rozetkaId}`).set(t.h).expect(200)).body[0];
    return { ...t, listingId: id, preset, row };
  }

  it('previews first, sends only what was confirmed, refuses stale numbers', async () => {
    const t = await linked();
    // 3 × 200 / (1 − 20 %) = 750 -> 759; (10 − 1) / 3 = 3 sets
    expect(await t.row()).toMatchObject({ newPrice: 75900, newQuantity: 3, priceChanged: true, preset: { name: 'Rozetka', inherited: true }, warnings: ['BIG_CHANGE'] });
    expect(rozetka.updates).toEqual([]);

    const stale = await api().post('/api/pricing/apply').set(t.h).send({ items: [{ listingId: t.listingId, price: 70000 }] }).expect(200);
    expect(stale.body.updated).toEqual([]);
    expect(stale.body.errors[t.listingId]).toMatch(/змінилися/);
    expect(rozetka.updates).toEqual([]);

    const sent = await api().post('/api/pricing/apply').set(t.h).send({ items: [{ listingId: t.listingId, price: 75900, quantity: 3 }] }).expect(200);
    expect(sent.body).toEqual({ updated: [t.listingId], errors: {} });
    expect(rozetka.updates).toEqual([{ externalId: '38221768', price: 75900, quantity: 3 }]);
    // +51 % waits for confirmation in the Rozetka cabinet, so the CRM keeps showing the live price.
    expect(await t.row()).toMatchObject({ currentPrice: 50000, currentQuantity: 3, quantityChanged: false });
  });

  it('a manual price wins over the preset', async () => {
    const t = await linked();
    await api().patch(`/api/listings/${t.listingId}`).set(t.h).send({ manualPrice: 55000 }).expect(200);
    expect(await t.row()).toMatchObject({ newPrice: 55000, manualPrice: 55000 });
    await api().patch(`/api/listings/${t.listingId}`).set(t.h).send({ manualPrice: null }).expect(200);
    expect((await t.row()).newPrice).toBe(75900);
  });

  it('a sale on Prom lowers the Rozetka quantity by itself, but only when switched on', async () => {
    const t = await linked();
    prom.orders = [mapPromOrder(promOrder({ id: 80 }))]; // 2 units
    await runner.run(t.promId, 'ORDERS', { manual: true });
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    expect(rozetka.updates).toEqual([]);

    await api().patch(`/api/shops/${t.rozetkaId}`).set(t.h).send({ autoPushStock: true }).expect(200);
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    expect(rozetka.updates).toEqual([{ externalId: '38221768', quantity: 2 }]); // (10 − 2 − 1) / 3, no price
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    expect(rozetka.updates).toHaveLength(1);
    expect(prom.updates).toEqual([]);
  });

  it('does not hammer the marketplace with a quantity it has refused', async () => {
    const t = await linked();
    rozetka.refuse = { '38221768': 'Товар на модерації' };
    await api().patch(`/api/shops/${t.rozetkaId}`).set(t.h).send({ autoPushStock: true }).expect(200);
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    expect(rozetka.updates).toHaveLength(1);
    expect((await t.row()).pushError).toBe('Товар на модерації');
  });

  it('estimates order profit from the listing commission on Rozetka', async () => {
    const t = await linked();
    rozetka.orders = [mapRozetkaOrder(rozetkaOrder({ id: 5 }))]; // 2 sets for 600
    await runner.run(t.rozetkaId, 'ORDERS', { manual: true });
    const order = await prisma.order.findFirstOrThrow({ where: { shopId: t.rozetkaId } });
    const res = await api().get(`/api/orders/${order.id}`).set(t.h).expect(200);
    expect(res.body.profit).toEqual({ amount: 60000 - 12000 - 36000, cost: 36000, commission: 12000, commissionSource: 'ESTIMATE' });
  });

  it('keeps organizations apart and operators away from live prices', async () => {
    const t = await linked();
    const stranger = auth((await registerOrg(app)).token);
    expect((await api().get('/api/pricing/plan').set(stranger).expect(200)).body).toEqual([]);
    expect((await api().get('/api/listings/suggestions').set(stranger).expect(200)).body.items).toEqual([]);
    await api().patch(`/api/pricing/presets/${t.preset}`).set(stranger).send({ name: 'x' }).expect(404);
    await api().delete(`/api/pricing/presets/${t.preset}`).set(stranger).expect(404);
    await api().patch(`/api/listings/${t.listingId}`).set(stranger).send({ manualPrice: 100 }).expect(404);
    await api().post('/api/listings/link').set(stranger).send({ items: [{ listingId: t.listingId, productId: null }] }).expect(404);
    const push = await api().post('/api/pricing/apply').set(stranger).send({ items: [{ listingId: t.listingId, quantity: 3 }] }).expect(200);
    expect(push.body.updated).toEqual([]);
    // A preset of another organization cannot be attached either.
    const own = (await api().post('/api/shops').set(stranger).send({ marketplace: 'PROM', name: 'S', credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id;
    await api().patch(`/api/shops/${own}`).set(stranger).send({ presetId: t.preset }).expect(404);

    const email = `op-${Date.now()}@test.local`;
    const added = await api().post('/api/organization/members').set(t.h).send({ email, name: 'Op', role: 'OPERATOR' }).expect(201);
    const op = auth((await api().post('/api/auth/login').send({ email, password: added.body.temporaryPassword }).expect(200)).body.accessToken);
    await api().post('/api/pricing/apply').set(op).send({ items: [{ listingId: t.listingId, quantity: 3 }] }).expect(403);
    await api().post('/api/pricing/presets').set(op).send({ name: 'x' }).expect(403);
    expect(rozetka.updates).toEqual([]);
  });
});
