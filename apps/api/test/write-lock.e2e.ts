import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { MarketplaceError, type NormalizedListing } from '../src/marketplaces/marketplace.types.js';
import { mapPromOrder } from '../src/marketplaces/prom/prom.mapper.js';
import { promOrder } from '../src/marketplaces/prom/prom.spec.js';
import { SyncRunner } from '../src/sync/sync-runner.service.js';
import { createTestApp, registerOrg } from './app.js';
import type { FakePromAdapter } from './fake-prom.js';

let app: INestApplication;
let prisma: PrismaService;
let prom: FakePromAdapter;
let runner: SyncRunner;
const api = () => request(app.getHttpServer());
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  ({ app, prisma, fake: prom } = await createTestApp());
  runner = app.get(SyncRunner);
});
afterAll(async () => app?.close());

/** A shop exactly as a client connects it: nobody has unlocked anything. The CRM stock differs from the live one. */
async function setup() {
  const h = auth((await registerOrg(app)).token);
  const shopId = (await api().post('/api/shops').set(h).send({ marketplace: 'PROM', name: 'Live', credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id as string;
  const productId = (await api().post('/api/products').set(h).send({ sku: 'LOCK-1', name: 'Товар', price: 20000, cost: 6000, stockOnHand: 0 }).expect(201)).body.id as string;
  prom.listings = [{ externalId: '1', externalSku: 'LOCK-1', title: 'Товар', price: 10000, currency: 'UAH', quantity: 9, status: 'ACTIVE', externalStatus: 'on_display', url: null, imageUrl: null } as NormalizedListing];
  prom.orders = [mapPromOrder(promOrder({ id: 9001 }))];
  await runner.run(shopId, 'LISTINGS', { manual: true });
  await runner.run(shopId, 'ORDERS', { manual: true });
  const listing = await prisma.listing.update({ where: { id: (await prisma.listing.findFirstOrThrow({ where: { shopId } })).id }, data: { productId } });
  const order = await prisma.order.findFirstOrThrow({ where: { shopId } });
  prom.updates = [];
  prom.pushed = [];
  prom.sent = [];
  const tracking = vi.spyOn(prom, 'pushTracking').mockClear();
  return { h, shopId, listing, order, tracking };
}

describe('Shop write lock', () => {
  it('a newly connected shop sends no price, stock, status or tracking', async () => {
    const t = await setup();
    expect((await api().get(`/api/shops/${t.shopId}`).set(t.h).expect(200)).body).toMatchObject({ writeLocked: true, autoPushStock: false });

    const status = await api().post(`/api/orders/${t.order.id}/status`).set(t.h).send({ status: 'CONFIRMED' }).expect(400);
    expect(status.body.message).toContain('закрито від змін');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: t.order.id } })).status).toBe('NEW');

    await api().post(`/api/orders/${t.order.id}/tracking`).set(t.h).send({ trackingNumber: '20450000000000' }).expect(201);
    // Kept here only: the marketplace was not told.
    expect((await prisma.order.findUniqueOrThrow({ where: { id: t.order.id } })).trackingNumber).toBe('20450000000000');

    const push = await api().post('/api/pricing/apply').set(t.h).send({ items: [{ listingId: t.listing.id, quantity: 0 }] }).expect(200);
    expect(push.body.updated).toEqual([]);
    expect(push.body.errors[t.listing.id]).toContain('закрито від змін');

    await api().patch(`/api/shops/${t.shopId}`).set(t.h).send({ autoPushStock: true }).expect(400);
    // Even if the flag is somehow on, the background sync stays silent.
    await prisma.shop.update({ where: { id: t.shopId }, data: { autoPushStock: true } });
    await runner.run(t.shopId, 'ORDERS', { manual: true });

    expect(prom.updates).toEqual([]);
    expect(prom.pushed).toEqual([]);
    expect(t.tracking).not.toHaveBeenCalled();
  });

  it('only an owner unlocks; locking again also stops the automatic stock push', async () => {
    const t = await setup();
    const added = await api().post('/api/organization/members').set(t.h).send({ email: `adm-${Date.now()}@test.local`, name: 'Adm', role: 'ADMIN' }).expect(201);
    const email = (await prisma.user.findUniqueOrThrow({ where: { id: added.body.userId } })).email;
    const admin = auth((await api().post('/api/auth/login').send({ email, password: added.body.temporaryPassword }).expect(200)).body.accessToken);
    const patch = (h: object, body: object) => api().patch(`/api/shops/${t.shopId}`).set(h).send(body);

    await patch(admin, { writeLocked: false }).expect(403);
    await patch(t.h, { writeLocked: false }).expect(200);
    await api().post(`/api/orders/${t.order.id}/status`).set(t.h).send({ status: 'CONFIRMED' }).expect(201);
    expect(prom.pushed).toHaveLength(1);

    await patch(t.h, { autoPushStock: true }).expect(200);
    expect((await patch(admin, { writeLocked: true }).expect(200)).body).toMatchObject({ writeLocked: true, autoPushStock: false });
    expect(await prisma.auditLog.count({ where: { entityId: t.shopId, action: 'shop.updated' } })).toBe(3);
  });

  it('chat replies still work, and an unclear failure says not to resend blindly', async () => {
    const t = await setup();
    const { organizationId } = t.order;
    const chat = await prisma.conversation.create({ data: { organizationId, shopId: t.shopId, externalId: 'room', title: 'Покупець' } });
    await api().post(`/api/conversations/${chat.id}/messages`).set(t.h).send({ body: 'Добрий день' }).expect(201);
    expect(prom.sent).toHaveLength(1);
    vi.spyOn(prom, 'sendMessage').mockRejectedValueOnce(new MarketplaceError('Network error', undefined, true));
    const res = await api().post(`/api/conversations/${chat.id}/messages`).set(t.h).send({ body: 'Ще' }).expect(502);
    expect(res.body.message).toContain('Невідомо, чи повідомлення дійшло');
  });
});
