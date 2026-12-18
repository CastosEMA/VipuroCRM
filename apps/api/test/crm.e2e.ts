import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { mapPromOrder } from '../src/marketplaces/prom/prom.mapper.js';
import { SyncRunner } from '../src/sync/sync-runner.service.js';
import type { PrismaService } from '../src/database/prisma.service.js';
import { promOrder } from '../src/marketplaces/prom/prom.spec.js';
import { createTestApp, registerOrg } from './app.js';
import type { FakePromAdapter } from './fake-prom.js';

let app: INestApplication;
let prisma: PrismaService;
let fake: FakePromAdapter;
let runner: SyncRunner;

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const api = () => request(app.getHttpServer());

async function connectShop(token: string, name = 'Prom main') {
  const res = await api().post('/api/shops').set(auth(token)).send({ marketplace: 'PROM', name, credentials: { apiToken: 'x'.repeat(40) } }).expect(201);
  await api().patch(`/api/shops/${res.body.id}`).set(auth(token)).send({ writeLocked: false }).expect(200);
  return res.body.id as string;
}

beforeAll(async () => {
  ({ app, prisma, fake } = await createTestApp());
  runner = app.get(SyncRunner);
});

afterAll(async () => {
  await app?.close();
});

beforeEach(() => {
  fake.orders = [];
  fake.conversations = [];
  fake.pushed = [];
  fake.sent = [];
  fake.rejectToken = false;
  fake.failPush = false;
});

describe('Shops', () => {
  it('stores credentials encrypted and never returns them', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    const list = await api().get('/api/shops').set(auth(token)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain('credentials');
    expect(JSON.stringify(list.body)).not.toContain('x'.repeat(40));
    const row = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    expect(row.credentialsEncrypted).toMatch(/^v1\./);
    expect(row.credentialsEncrypted).not.toContain('xxxx');
  });

  it('allows several shops on the same marketplace', async () => {
    const { token } = await registerOrg(app);
    await connectShop(token, 'Prom A');
    await connectShop(token, 'Prom B');
    const list = await api().get('/api/shops').set(auth(token)).expect(200);
    expect(list.body.filter((s: { marketplace: string }) => s.marketplace === 'PROM')).toHaveLength(2);
  });

  it('rejects a shop whose token the marketplace refuses', async () => {
    const { token } = await registerOrg(app);
    fake.rejectToken = true;
    await api().post('/api/shops').set(auth(token)).send({ marketplace: 'PROM', name: 'Bad', credentials: { apiToken: 'x'.repeat(40) } }).expect(400);
  });
});

describe('Tenant isolation', () => {
  it('one organization cannot see or touch another organization data', async () => {
    const a = await registerOrg(app, 'A');
    const b = await registerOrg(app, 'B');
    const shopA = await connectShop(a.token);
    fake.orders = [mapPromOrder(promOrder({ id: 9001 }))];
    await runner.run(shopA, 'ORDERS', { manual: true });

    const ordersA = await api().get('/api/orders').set(auth(a.token)).expect(200);
    expect(ordersA.body.total).toBe(1);
    const orderId = ordersA.body.items[0].id;

    const ordersB = await api().get('/api/orders').set(auth(b.token)).expect(200);
    expect(ordersB.body.total).toBe(0);
    await api().get(`/api/orders/${orderId}`).set(auth(b.token)).expect(404);
    await api().post(`/api/orders/${orderId}/status`).set(auth(b.token)).send({ status: 'CONFIRMED' }).expect(404);
    await api().get(`/api/shops/${shopA}`).set(auth(b.token)).expect(404);
    await api().post(`/api/shops/${shopA}/sync`).set(auth(b.token)).send({}).expect(404);
    const customersB = await api().get('/api/customers').set(auth(b.token)).expect(200);
    expect(customersB.body.total).toBe(0);
  });
});

describe('Shop name', () => {
  it('can be changed by the seller; the same name may be used on another marketplace only', async () => {
    const owner = await registerOrg(app);
    const h = auth(owner.token);
    const [first, second] = [await connectShop(owner.token, 'Перший'), await connectShop(owner.token, 'Другий')];
    const before = await prisma.shop.findUniqueOrThrow({ where: { id: first } });
    const rename = (id: string, name: string) => api().patch(`/api/shops/${id}`).set(h).send({ name });
    await rename(first, '  MyLook ').expect(200).expect((r) => expect(r.body.name).toBe('MyLook'));
    const after = await prisma.shop.findUniqueOrThrow({ where: { id: first } });
    expect({ ...after, updatedAt: null }).toEqual({ ...before, name: 'MyLook', updatedAt: null });
    await rename(first, 'MyLook').expect(200);
    await rename(first, '   ').expect(400);
    await rename(second, 'MyLook').expect(409).expect((r) => expect(r.body.message).toContain('вже є'));
    await prisma.shop.update({ where: { id: second }, data: { marketplace: 'ROZETKA' } });
    await rename(second, 'MyLook').expect(200);

    const stranger = await registerOrg(app);
    await api().patch(`/api/shops/${first}`).set(auth(stranger.token)).send({ name: 'Чужий' }).expect(404);
  });
});

describe('Roles', () => {
  it('operator can work orders but cannot manage shops or members', async () => {
    const owner = await registerOrg(app);
    const shopId = await connectShop(owner.token);
    const added = await api().post('/api/organization/members').set(auth(owner.token)).send({ email: `op-${Date.now()}@test.local`, name: 'Op', role: 'OPERATOR' }).expect(201);
    expect(added.body.temporaryPassword).toBeTruthy();
    const members = await api().get('/api/organization/members').set(auth(owner.token)).expect(200);
    const opEmail = members.body.find((m: { role: string }) => m.role === 'OPERATOR').user.email;
    const login = await api().post('/api/auth/login').send({ email: opEmail, password: added.body.temporaryPassword }).expect(200);
    const op = login.body.accessToken as string;

    await api().get('/api/orders').set(auth(op)).expect(200);
    await api().post('/api/shops').set(auth(op)).send({ marketplace: 'PROM', name: 'X', credentials: { apiToken: 'x'.repeat(40) } }).expect(403);
    await api().delete(`/api/shops/${shopId}`).set(auth(op)).expect(403);
    await api().post('/api/organization/members').set(auth(op)).send({ email: 'z@test.local', name: 'Z', role: 'OPERATOR' }).expect(403);
    await api().get('/api/audit-log').set(auth(op)).expect(403);

    // Removing the member revokes access immediately, even with a still-valid token.
    const opMembership = members.body.find((m: { role: string }) => m.role === 'OPERATOR').id;
    await api().delete(`/api/organization/members/${opMembership}`).set(auth(owner.token)).expect(204);
    await api().get('/api/orders').set(auth(op)).expect(401);
  });

  it('the last owner cannot be demoted', async () => {
    const owner = await registerOrg(app);
    const members = await api().get('/api/organization/members').set(auth(owner.token)).expect(200);
    await api().delete(`/api/organization/members/${members.body[0].id}`).set(auth(owner.token)).expect(400);
  });
});

describe('Order sync, status flow and stock', () => {
  it('syncs idempotently, links items, reserves and ships stock, keeps CRM-only status', async () => {
    const { token } = await registerOrg(app);
    const product = await api().post('/api/products').set(auth(token)).send({ sku: 'SKU-1', name: 'Чохол', price: 15050, cost: 9000, stockOnHand: 10 }).expect(201);
    const shopId = await connectShop(token);

    fake.orders = [mapPromOrder(promOrder({ id: 7001 }))];
    const first = await runner.run(shopId, 'ORDERS', { manual: true });
    expect(first).toMatchObject({ created: 1, updated: 0, errors: 0 });

    let p = await prisma.product.findUniqueOrThrow({ where: { id: product.body.id } });
    expect([p.stockOnHand, p.stockReserved]).toEqual([10, 2]);

    // Same data again: nothing changes, nothing duplicated, no double reservation.
    expect(await runner.run(shopId, 'ORDERS', { manual: true })).toMatchObject({ created: 0, updated: 0 });
    expect(await prisma.order.count({ where: { shopId } })).toBe(1);
    p = await prisma.product.findUniqueOrThrow({ where: { id: product.body.id } });
    expect(p.stockReserved).toBe(2);

    const list = await api().get('/api/orders?q=0671234567').set(auth(token)).expect(200);
    expect(list.body.total).toBe(1);
    const orderId = list.body.items[0].id as string;
    const detail = await api().get(`/api/orders/${orderId}`).set(auth(token)).expect(200);
    expect(detail.body.customer.phone).toBe('380671234567');
    expect(detail.body.items[0].product.sku).toBe('SKU-1');

    // Status changed in the Prom cabinet.
    fake.orders = [mapPromOrder(promOrder({ id: 7001, status: 'received' }))];
    expect(await runner.run(shopId, 'ORDERS', { manual: true })).toMatchObject({ updated: 1 });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('CONFIRMED');

    // Operator ships it in the CRM (Prom has no "shipped" status).
    await api().post(`/api/orders/${orderId}/status`).set(auth(token)).send({ status: 'SHIPPED' }).expect(201);
    p = await prisma.product.findUniqueOrThrow({ where: { id: product.body.id } });
    expect([p.stockOnHand, p.stockReserved]).toEqual([8, 0]);

    // Prom still says "received": the CRM-only SHIPPED must survive the next sync.
    await runner.run(shopId, 'ORDERS', { manual: true });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).status).toBe('SHIPPED');

    await api().post(`/api/orders/${orderId}/status`).set(auth(token)).send({ status: 'NEW' }).expect(400);

    // Return puts goods back.
    await api().post(`/api/orders/${orderId}/status`).set(auth(token)).send({ status: 'RETURNED' }).expect(201);
    p = await prisma.product.findUniqueOrThrow({ where: { id: product.body.id } });
    expect([p.stockOnHand, p.stockReserved]).toEqual([10, 0]);

    const movements = await prisma.stockMovement.findMany({ where: { productId: product.body.id }, orderBy: { createdAt: 'asc' } });
    expect(movements.map((m) => m.reason)).toEqual(['RECEIPT', 'ORDER_RESERVED', 'ORDER_RELEASED', 'ORDER_SHIPPED', 'ORDER_RETURNED']);

    const events = (await api().get(`/api/orders/${orderId}`).set(auth(token))).body.events.map((e: { type: string }) => e.type);
    expect(events).toContain('CREATED');
    expect(events.filter((t: string) => t === 'STATUS_CHANGED').length).toBe(3);
  });

  it('does not change the order locally when the marketplace refuses', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    fake.orders = [mapPromOrder(promOrder({ id: 7100 }))];
    await runner.run(shopId, 'ORDERS', { manual: true });
    const order = await prisma.order.findFirstOrThrow({ where: { shopId } });
    fake.failPush = true;
    await api().post(`/api/orders/${order.id}/status`).set(auth(token)).send({ status: 'CANCELED', cancelReason: 'not_available' }).expect(502);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('NEW');
  });

  it('marks the shop AUTH_ERROR when the token is revoked', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    fake.rejectToken = true;
    const res = await runner.run(shopId, 'ORDERS', { manual: true });
    expect(res).toHaveProperty('failed');
    const shop = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    expect(shop.status).toBe('AUTH_ERROR');
    expect(await runner.run(shopId, 'ORDERS')).toEqual({ skipped: 'disabled' });
  });
});

describe('Conversations', () => {
  it('syncs chats without duplicates, replies through the marketplace, tracks unread', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    const now = Date.now();
    fake.conversations = [
      {
        externalId: 'room-1',
        externalUserId: 'buyer-1',
        title: 'Олена',
        customerPhone: '0501112233',
        archived: false,
        lastMessageAt: new Date(now),
        messages: [
          { externalId: 'm1', direction: 'INBOUND', kind: 'TEXT', body: 'Добрий день', authorName: 'Олена', isRead: false, sentAt: new Date(now - 2000), payload: null },
          { externalId: 'm2', direction: 'INBOUND', kind: 'TEXT', body: 'Є в наявності?', authorName: 'Олена', isRead: false, sentAt: new Date(now - 1000), payload: null },
        ],
      },
    ];
    await runner.run(shopId, 'CONVERSATIONS', { manual: true });
    await runner.run(shopId, 'CONVERSATIONS', { manual: true });

    const list = await api().get('/api/conversations').set(auth(token)).expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.unreadTotal).toBe(1);
    const conv = list.body.items[0];
    expect(conv.unreadCount).toBe(2);
    expect(conv.lastMessageText).toBe('Є в наявності?');
    expect(conv.customer.phone).toBe('380501112233');

    const msgs = await api().get(`/api/conversations/${conv.id}/messages`).set(auth(token)).expect(200);
    expect(msgs.body.map((m: { body: string }) => m.body)).toEqual(['Добрий день', 'Є в наявності?']);

    const sent = await api().post(`/api/conversations/${conv.id}/messages`).set(auth(token)).send({ body: 'Так, є!' }).expect(201);
    expect(sent.body.delivery).toBe('SENT');
    expect(fake.sent).toEqual([{ room: 'room-1', body: 'Так, є!' }]);

    await api().post(`/api/conversations/${conv.id}/read`).set(auth(token)).expect(204);
    const after = await api().get('/api/conversations').set(auth(token)).expect(200);
    expect(after.body.items[0].unreadCount).toBe(0);
  });
});

describe('Dashboard', () => {
  it('aggregates revenue excluding canceled orders', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    fake.orders = [
      mapPromOrder(promOrder({ id: 8001, date_created: new Date().toISOString() })),
      mapPromOrder(promOrder({ id: 8002, status: 'canceled', date_created: new Date().toISOString() })),
    ];
    await runner.run(shopId, 'ORDERS', { manual: true });
    const res = await api().get('/api/dashboard?days=7').set(auth(token)).expect(200);
    expect(res.body.orders).toBe(1);
    expect(res.body.revenue).toBe(35100);
    expect(res.body.byStatus).toMatchObject({ NEW: 1, CANCELED: 1 });
    expect(res.body.daily).toHaveLength(7);
  });

  it('loads orders older than the first sync bit by bit, without touching stock', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    fake.orders = [mapPromOrder(promOrder({ id: 8201, date_created: ago(10) }))];
    fake.past = [mapPromOrder(promOrder({ id: 8202, date_created: ago(150) })), mapPromOrder(promOrder({ id: 8203, date_created: ago(700) }))];
    try {
      const loaded = async () => (await prisma.order.findMany({ where: { shopId }, orderBy: { placedAt: 'desc' } })).map((o) => `${o.externalId}:${o.stockTracked}`);
      fake.pastDown = true;
      expect(await runner.run(shopId, 'ORDERS', { manual: true })).toMatchObject({ created: 1, errors: 0 }); // new orders are not held up
      expect(await loaded()).toEqual(['8201:true']);
      expect((await api().get('/api/dashboard?days=365').set(auth(token)).expect(200)).body.completeFrom).toEqual(expect.any(String));

      fake.pastDown = false;
      expect(await runner.run(shopId, 'ORDERS', { manual: true })).toMatchObject({ created: 2 });
      expect(await loaded()).toEqual(['8201:true', '8202:false', '8203:false']);
      const { syncState } = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
      expect(syncState).toMatchObject({ ORDERS: expect.any(String), ORDERS_HISTORY: expect.any(String) });
      const res = await api().get('/api/dashboard?days=365').set(auth(token)).expect(200);
      expect(res.body).toMatchObject({ orders: 2, completeFrom: null });

      fake.past = [mapPromOrder(promOrder({ id: 8204, date_created: ago(200) }))];
      expect(await runner.run(shopId, 'ORDERS', { manual: true })).toMatchObject({ created: 0 }); // done once, never again
    } finally {
      fake.past = [];
      fake.pastDown = false;
    }
  });

  it('divides each day by marketplace and remembers who switched that off', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    fake.orders = [mapPromOrder(promOrder({ id: 8301, date_created: new Date().toISOString() })), mapPromOrder(promOrder({ id: 8302, status: 'canceled', date_created: new Date().toISOString() }))];
    await runner.run(shopId, 'ORDERS', { manual: true });
    const { organizationId } = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    const rz = await prisma.shop.create({ data: { organizationId, marketplace: 'ROZETKA', name: 'R', credentialsEncrypted: 'x' } });
    await prisma.order.create({ data: { organizationId, shopId: rz.id, externalId: 'r1', number: 'r1', externalStatus: '6', status: 'COMPLETED', customerName: 'R', subtotal: 5000, total: 5000, placedAt: new Date() } });
    const { body } = await api().get('/api/dashboard?days=7').set(auth(token)).expect(200);
    const today = body.daily.at(-1);
    expect(today).toMatchObject({ orders: 2, revenue: 40100 });
    expect(today.parts).toHaveLength(2);
    expect(today.parts).toEqual(expect.arrayContaining([{ marketplace: 'PROM', orders: 1, revenue: 35100 }, { marketplace: 'ROZETKA', orders: 1, revenue: 5000 }]));

    expect((await api().get('/api/auth/me').set(auth(token)).expect(200)).body.splitChart).toBe(true);
    await api().patch('/api/auth/me').set(auth(token)).send({ splitChart: 'no' }).expect(400);
    await api().patch('/api/auth/me').set(auth(token)).send({ splitChart: false }).expect(200);
    expect((await api().get('/api/auth/me').set(auth(token)).expect(200)).body.splitChart).toBe(false);
  });

  it('shows where the money went: refused parcels, commissions, sales below cost, stock that lies', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    const { organizationId } = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
    const rz = await prisma.shop.create({ data: { organizationId, marketplace: 'ROZETKA', name: 'R', credentialsEncrypted: 'x' } });
    const old = new Date(Date.now() - 40 * 86_400_000);
    const product = (sku: string, cost: number, stockOnHand = 0) => prisma.product.create({ data: { organizationId, sku, name: sku, cost, stockOnHand, createdAt: old } });
    const [cheap, dear] = [await product('cheap', 10000), await product('dear', 50000)];
    await product('lying', 1000, 5);
    await product('new', 1000, 5).then((p) => prisma.product.update({ where: { id: p.id }, data: { createdAt: new Date() } }));
    let seq = 0;
    const order = (data: object, items: object[] = []) =>
      prisma.order.create({ data: { organizationId, shopId, externalId: `l${++seq}`, number: `L-${seq}`, status: 'COMPLETED', customerName: 'Б', subtotal: 40000, total: 40000, placedAt: new Date(), ...data, items: { create: items as never } } });
    const line = (p: { id: string }, total: number) => ({ name: 'Товар', quantity: 1, unitPrice: total, total, productId: p.id });
    await order({ outcome: 'RECEIVED', commission: 5000 }, [line(cheap, 40000)]); // earns 25000
    await order({ outcome: 'RECEIVED', commission: 2000 }, [line(dear, 40000)]); // loses 12000
    await order({ status: 'CONFIRMED', outcome: 'NOT_COLLECTED', subtotal: 30000, total: 30000, trackingNumber: '20450000000001', parcelCost: 7000 });
    await order({ status: 'RETURNED', outcome: 'NOT_COLLECTED', subtotal: 20000, total: 20000 }); // price unknown: the usual one
    await order({ status: 'CANCELED', outcome: 'BUYER_CANCELED', subtotal: 10000, total: 10000 });
    await order({ status: 'CANCELED', subtotal: 5000, total: 5000 });
    await prisma.listing.create({ data: { organizationId, shopId: rz.id, externalId: 'g1', title: 'Сумка', price: 20000, status: 'ACTIVE', commissionBp: 1500 } });
    await order({ shopId: rz.id, outcome: 'RECEIVED', subtotal: 20000, total: 20000 }, [{ name: 'Сумка', quantity: 1, unitPrice: 20000, total: 20000, externalId: 'g1' }]);

    const { body } = await api().get('/api/dashboard?days=7').set(auth(token)).expect(200);
    expect(body.commission).toBe(10000);
    expect(body.losses).toEqual({
      notCollected: { count: 2, received: 3, goods: 50000, delivery: 28000, guessed: 1, unknown: 0 },
      canceled: { count: 2, byBuyer: 1, goods: 15000 },
      commission: { amount: 10000, estimated: 3000 },
      belowCost: { count: 1, amount: 12000, checked: 2 },
      idle: { days: 30, count: 1, units: 5, value: 5000, withoutCost: 0 },
      costsMissing: false,
    });
    const other = await registerOrg(app);
    expect((await api().get('/api/dashboard?days=7').set(auth(other.token)).expect(200)).body.losses).toMatchObject({ belowCost: null, costsMissing: true, notCollected: { count: 0, delivery: 0 } });
  });

  it('counts a calendar month by Kyiv days', async () => {
    const { token } = await registerOrg(app);
    const shopId = await connectShop(token);
    const at = (id: number, date_created: string) => mapPromOrder(promOrder({ id, date_created }));
    fake.orders = [
      at(8101, '2026-10-31T21:59:00Z'), // 23:59 in Kyiv, still October
      at(8102, '2026-10-31T22:30:00Z'), // 00:30, November already
      at(8103, '2026-11-30T21:30:00Z'), // 23:30, the last evening of November
      at(8104, '2026-11-30T22:00:00Z'), // midnight, December
    ];
    await runner.run(shopId, 'ORDERS', { manual: true });
    const month = async (m: string) => (await api().get(`/api/dashboard?month=${m}`).set(auth(token)).expect(200)).body;
    const nov = await month('2026-11');
    expect(nov).toMatchObject({ from: '2026-11-01', to: '2026-11-30', orders: 2, firstMonth: '2026-10' });
    expect(nov.daily).toHaveLength(30);
    expect(nov.daily.filter((d: { orders: number }) => d.orders).map((d: { day: string }) => d.day)).toEqual(['2026-11-01', '2026-11-30']);
    expect(nov.daily.reduce((s: number, d: { revenue: number }) => s + d.revenue, 0)).toBe(nov.revenue);
    expect((await month('2026-10')).orders).toBe(1);
    expect(await month('2026-02')).toMatchObject({ to: '2026-02-28', orders: 0, completeFrom: null });
    await api().get('/api/dashboard?month=2026-13').set(auth(token)).expect(400);
  });
});

describe('Many products at once', () => {
  it('sets the cost and the count on the shelf, archives and brings back, only in its own catalogue', async () => {
    const { token } = await registerOrg(app);
    const h = auth(token);
    const make = async (sku: string, stockOnHand: number) => (await api().post('/api/products').set(h).send({ sku, name: `Товар ${sku}`, price: 10000, stockOnHand }).expect(201)).body.id as string;
    const ids = [await make('B-1', 5), await make('B-2', 0)];
    const stranger = (await registerOrg(app)).token;
    const foreign = (await api().post('/api/products').set(auth(stranger)).send({ sku: 'X-1', name: 'Чужий', price: 100 }).expect(201)).body.id as string;
    const bulk = (change: object, list = ids) => api().post('/api/products/bulk').set(h).send({ ids: list, change });

    expect((await bulk({ kind: 'cost', value: 4550 }, [...ids, foreign]).expect(200)).body).toEqual({ changed: 2 });
    expect((await prisma.product.findUniqueOrThrow({ where: { id: foreign } })).cost).toBe(0);
    expect((await bulk({ kind: 'stock', value: 5 }).expect(200)).body).toEqual({ changed: 1 });
    const rows = await prisma.product.findMany({ where: { id: { in: ids } }, select: { cost: true, stockOnHand: true } });
    expect(rows).toEqual([{ cost: 4550, stockOnHand: 5 }, { cost: 4550, stockOnHand: 5 }]);
    expect(await prisma.stockMovement.count({ where: { productId: ids[1], reason: 'MANUAL_ADJUSTMENT', deltaOnHand: 5 } })).toBe(1);

    expect((await bulk({ kind: 'archive', value: true }).expect(200)).body).toEqual({ changed: 2 });
    expect((await api().get('/api/products').set(h).expect(200)).body.total).toBe(0);
    expect((await api().get('/api/products').query({ archived: true }).set(h).expect(200)).body.total).toBe(2);
    expect((await bulk({ kind: 'archive', value: false }).expect(200)).body).toEqual({ changed: 2 });

    await bulk({ kind: 'cost', value: -1 }).expect(400);
    await bulk({ kind: 'price', value: 1 }).expect(400);
    await api().post('/api/products/bulk').set(h).send({ ids: [], change: { kind: 'cost', value: 1 } }).expect(400);
  });
});
