import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { mapPromOrder } from '../src/marketplaces/prom/prom.mapper.js';
import { promOrder } from '../src/marketplaces/prom/prom.spec.js';
import type { PromOrder } from '../src/marketplaces/prom/prom.types.js';
import { OrderIngestService } from '../src/sync/order-ingest.service.js';
import { createTestApp, registerOrg } from './app.js';

let app: INestApplication;
let prisma: PrismaService;
let ingest: OrderIngestService;
const api = () => request(app.getHttpServer());
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
  ingest = app.get(OrderIngestService);
});
afterAll(async () => app?.close());

async function shop() {
  const { token, email } = await registerOrg(app);
  const { memberships } = await prisma.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
  const organizationId = memberships[0]!.organizationId;
  const { id } = await prisma.shop.create({ data: { organizationId, marketplace: 'PROM', name: 'S', credentialsEncrypted: 'x' } });
  const add = (orderId: number, over: Partial<PromOrder> = {}) => ingest.ingest({ id, organizationId }, mapPromOrder(promOrder({ id: orderId, date_created: new Date().toISOString(), ...over })));
  return { h: auth(token), organizationId, add };
}
const delivery = (unified_status: string) => ({ ...promOrder().delivery_provider_data!, unified_status });
const refused = { status: 'received', delivery_provider_data: delivery('rejected') };

describe('Buyer history', () => {
  it('warns on a new order once refusals are a habit, and only inside the same organization', async () => {
    const a = await shop();
    const b = await shop();
    await a.add(1, refused);
    await a.add(2, refused);
    await a.add(10);
    const row = async (s: typeof a) => (await api().get('/api/orders').query({ q: 'P-10' }).set(s.h).expect(200)).body.items[0];
    expect((await row(a)).buyer).toMatchObject({ notCollected: 2, risky: false }); // two is still fine

    await a.add(3, refused);
    const order = await row(a);
    expect(order.buyer).toEqual({ received: 0, notCollected: 3, canceled: 0, rating: null, risky: true });
    const detail = await api().get(`/api/orders/${order.id}`).set(a.h).expect(200);
    expect(detail.body.buyer).toMatchObject({ notCollected: 3, risky: true });
    expect((await api().get(`/api/customers/${detail.body.customer.id}`).set(a.h).expect(200)).body.buyer).toMatchObject({ notCollected: 3 });

    expect(order.items).toEqual([expect.objectContaining({ name: 'Чохол', quantity: 2, imageUrl: null })]);

    // The same phone number at another seller: nothing leaks.
    await b.add(10);
    expect((await row(b)).buyer).toBeNull();
  });

  it('remembers a refused parcel after the marketplace moves the order on', async () => {
    const s = await shop();
    await s.add(1, refused);
    await s.add(1, { status: 'canceled', cancellation: { title: 'Інше', initiator: 'company' } });
    expect(await prisma.order.findFirstOrThrow({ where: { organizationId: s.organizationId } })).toMatchObject({ status: 'CANCELED', outcome: 'NOT_COLLECTED' });
  });
});
