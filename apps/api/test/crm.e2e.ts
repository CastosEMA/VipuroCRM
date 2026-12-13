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
    expect(await month('2026-02')).toMatchObject({ to: '2026-02-28', orders: 0, completeFrom: expect.any(String) });
    await api().get('/api/dashboard?month=2026-13').set(auth(token)).expect(400);
  });
});
