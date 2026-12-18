import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { mapPromOrder } from '../src/marketplaces/prom/prom.mapper.js';
import { promOrder } from '../src/marketplaces/prom/prom.spec.js';
import type { PromOrder } from '../src/marketplaces/prom/prom.types.js';
import { OrderIngestService } from '../src/sync/order-ingest.service.js';
import { TelegramApi, TelegramError } from '../src/telegram/telegram.api.js';
import { TelegramNotifier } from '../src/telegram/telegram-notifier.js';
import { TelegramPoller } from '../src/telegram/telegram-poller.js';
import { createTestApp, registerOrg } from './app.js';

type Sent = { method: string; chat_id: string; text: string; photo?: string; disable_notification?: boolean };
let app: INestApplication;
let prisma: PrismaService;
let ingest: OrderIngestService;
let notifier: TelegramNotifier;
let configured = true;
let fail: ((method: string) => TelegramError | undefined) | undefined;
const sent: Sent[] = [];
const api = () => request(app.getHttpServer());
const MIN = 60_000;

beforeAll(async () => {
  ({ app, prisma } = await createTestApp());
  ingest = app.get(OrderIngestService);
  notifier = app.get(TelegramNotifier);
  const bot = app.get(TelegramApi);
  Object.defineProperty(bot, 'configured', { get: () => configured });
  Object.assign(bot, {
    botUsername: async () => 'test_bot',
    call: async (method: string, b: Sent & { caption?: string }) => {
      const err = fail?.(method);
      if (err) throw err;
      sent.push({ ...b, method, text: b.text ?? b.caption });
    },
  });
});
afterAll(async () => app?.close());
beforeEach(async () => {
  fail = undefined;
  configured = true;
  sent.length = 0;
  await prisma.telegramLink.deleteMany();
});

const write = (chat: number, text: string, type = 'private') => app.get(TelegramPoller).handle({ update_id: 1, message: { text, chat: { id: chat, type } } });
const to = (chat: number) => sent.filter((s) => s.chat_id === String(chat));
let chats = 100;
let ids = 1000;

async function seller() {
  const { token, email } = await registerOrg(app);
  const h = { Authorization: `Bearer ${token}` };
  const { memberships } = await prisma.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
  const { organizationId } = memberships[0]!;
  const { id: shopId } = await prisma.shop.create({ data: { organizationId, marketplace: 'PROM', name: 'Шкарпетки <3', credentialsEncrypted: 'x', createdAt: new Date(Date.now() - 86_400_000) } });
  const chat = ++chats;
  const code = async () => new URL((await api().post('/api/telegram/link').set(h).expect(201)).body.url).searchParams.get('start')!;
  const connect = async () => {
    await write(chat, `/start ${await code()}`);
    sent.length = 0;
  };
  const add = (id: number, over: Partial<PromOrder> = {}) => ingest.ingest({ id: shopId, organizationId }, mapPromOrder(promOrder({ id, date_created: new Date().toISOString(), ...over })));
  const status = async () => (await api().get('/api/telegram').set(h).expect(200)).body;
  return { h, chat, code, connect, add, status, organizationId, shopId, membershipId: memberships[0]!.id };
}
const refused = { status: 'received', delivery_provider_data: { ...promOrder().delivery_provider_data!, unified_status: 'rejected' } };

describe('Telegram: connecting', () => {
  it('connects once by a one-time code, only in a private chat, and disconnects', async () => {
    const s = await seller();
    expect(await s.status()).toMatchObject({ available: true, connected: false });
    const code = await s.code();
    expect(JSON.stringify(await prisma.telegramLink.findMany())).not.toContain(code);

    await write(s.chat, `/start ${code}`, 'group');
    expect(sent).toHaveLength(0);
    await write(s.chat, '/start wrong');
    expect(sent.at(-1)!.text).toContain('недійсне');
    await write(s.chat, `/start ${code}`);
    expect(sent.at(-1)!.text).toContain('Готово');
    expect(await s.status()).toMatchObject({ connected: true });
    await write(999_999, `/start ${code}`); // someone else with the same link
    expect(sent.at(-1)!.text).toContain('недійсне');

    expect((await api().patch('/api/telegram').set(s.h).send({ chats: false }).expect(200)).body).toMatchObject({ orders: true, chats: false });
    await write(s.chat, '/stop');
    expect(await s.status()).toMatchObject({ connected: false });
    await api().patch('/api/telegram').set(s.h).send({ chats: true }).expect(400);
  });

  it('refuses an expired code and reports a bot that is not set up', async () => {
    const s = await seller();
    const code = await s.code();
    await prisma.telegramLink.updateMany({ data: { codeExpiresAt: new Date(Date.now() - 1) } });
    await write(s.chat, `/start ${code}`);
    expect(await s.status()).toMatchObject({ connected: false });
    configured = false;
    await api().post('/api/telegram/link').set(s.h).expect(503);
  });

  it('support signed in as the client cannot attach their own Telegram', async () => {
    const s = await seller();
    const admin = await registerOrg(app);
    await prisma.user.update({ where: { email: admin.email }, data: { isPlatformAdmin: true } });
    const { userId } = await prisma.membership.findUniqueOrThrow({ where: { id: s.membershipId } });
    const { body } = await api().post('/api/auth/impersonate').set({ Authorization: `Bearer ${admin.token}` }).send({ userId, organizationId: s.organizationId });
    const h = { Authorization: `Bearer ${body.accessToken}` };
    await api().get('/api/telegram').set(h).expect(200);
    await api().post('/api/telegram/link').set(h).expect(403);
    await api().delete('/api/telegram').set(h).expect(403);
  });
});

describe('Telegram: notifications', () => {
  it('tells about a new order once, only to its own organization, and not about orders from before connecting', async () => {
    const [a, b] = [await seller(), await seller()];
    await a.add(++ids);
    await a.connect();
    await b.connect();
    const image = 'https://images.prom.ua/1_w100_h100_x.jpg';
    await a.add(++ids, { products: [{ ...promOrder().products[0]!, image }] });
    await a.add(++ids, { date_created: new Date(Date.now() - 2 * 86_400_000).toISOString() }); // history of a shop just connected
    await notifier.tick();
    await notifier.tick();
    expect(to(a.chat)).toHaveLength(1);
    expect(to(b.chat)).toHaveLength(0);
    expect(to(a.chat)[0]).toMatchObject({ method: 'sendPhoto', photo: 'https://images.prom.ua/1_w640_h640_x.jpg' });
    expect(to(a.chat)[0]!.text).toContain(`P-${ids - 1}`);
    expect(to(a.chat)[0]!.text).toContain('Шкарпетки &lt;3');
  });

  it('falls back to text without a picture, retries after an outage, forgets a person who blocked the bot', async () => {
    const s = await seller();
    await s.connect();
    await s.add(++ids, { products: [{ ...promOrder().products[0]!, image: 'https://images.prom.ua/gone.jpg' }] });
    fail = () => new TelegramError(429, 'slow down');
    await notifier.tick();
    expect(sent).toHaveLength(0);
    fail = (m) => (m === 'sendPhoto' ? new TelegramError(400, 'wrong file') : undefined);
    await notifier.tick();
    expect(to(s.chat).map((m) => m.method)).toEqual(['sendMessage']);
    await s.add(++ids);
    fail = () => new TelegramError(403, 'blocked');
    await notifier.tick();
    expect(await s.status()).toMatchObject({ connected: false });
  });

  it('a switched-off kind stays silent and brings no old news when switched on again', async () => {
    const s = await seller();
    await s.connect();
    await api().patch('/api/telegram').set(s.h).send({ orders: false }).expect(200);
    await s.add(++ids);
    await notifier.tick();
    await api().patch('/api/telegram').set(s.h).send({ orders: true }).expect(200);
    await notifier.tick();
    expect(sent).toHaveLength(0);
  });

  it('lets a person choose the shops for each kind', async () => {
    const [s, other] = [await seller(), await seller()];
    await s.connect();
    const { id: second } = await prisma.shop.create({ data: { organizationId: s.organizationId, marketplace: 'PROM', name: 'Другий', credentialsEncrypted: 'x', createdAt: new Date(Date.now() - 86_400_000) } });
    const set = (body: object) => api().patch('/api/telegram/shop').set(s.h).send(body);
    await set({ shopId: other.shopId, kind: 'orders', on: false }).expect(404);
    expect((await set({ shopId: s.shopId, kind: 'orders', on: false }).expect(200)).body).toMatchObject({ orders: true, muted: [`orders:${s.shopId}`] });

    await s.add(++ids);
    await ingest.ingest({ id: second, organizationId: s.organizationId }, mapPromOrder(promOrder({ id: ++ids, date_created: new Date().toISOString() })));
    const parcel = ++ids;
    const old = { date_created: new Date(Date.now() - 5 * 86_400_000).toISOString() };
    await s.add(parcel, { ...old, status: 'received' });
    await s.add(parcel, { ...old, ...refused }); // the other kinds of the same shop still come
    await notifier.tick();
    expect(sent.map((m) => m.text)).toEqual([expect.stringContaining(`P-${ids - 1}`), expect.stringContaining('не забрали')]);

    expect((await set({ shopId: s.shopId, kind: 'orders', on: true }).expect(200)).body.muted).toEqual([]);
    await notifier.tick();
    expect(sent).toHaveLength(2);
  });

  it('tells about a parcel only when it becomes refused, not when imported so', async () => {
    const s = await seller();
    await s.connect();
    await s.add(++ids, { ...refused, date_created: new Date(Date.now() - 5 * 86_400_000).toISOString() });
    const id = ++ids;
    await s.add(id, { date_created: new Date(Date.now() - 5 * 86_400_000).toISOString(), status: 'received' });
    await notifier.tick();
    expect(sent).toHaveLength(0);
    await s.add(id, { date_created: new Date(Date.now() - 5 * 86_400_000).toISOString(), ...refused });
    await notifier.tick();
    await notifier.tick();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain('не забрали');
    expect(sent[0]!.text).toContain(`P-${id}`);
  });

  it('tells about a waiting buyer after ten minutes, once per question, and not if it was read or answered', async () => {
    const s = await seller();
    await s.connect();
    const now = Date.now();
    const c = await prisma.conversation.create({ data: { organizationId: s.organizationId, shopId: s.shopId, externalId: 'r', title: 'Олена', unreadCount: 1, lastMessageAt: new Date(now) } });
    const say = (direction: 'INBOUND' | 'OUTBOUND', body: string, at: number) => prisma.message.create({ data: { conversationId: c.id, direction, body, sentAt: new Date(at) } });
    await say('INBOUND', 'Є розмір 42?', now);
    await notifier.tick(new Date(now + 9 * MIN));
    expect(sent).toHaveLength(0);
    await notifier.tick(new Date(now + 11 * MIN));
    await say('INBOUND', 'Ау?', now + 12 * MIN);
    await notifier.tick(new Date(now + 30 * MIN));
    expect(sent.map((m) => m.text)).toEqual([expect.stringContaining('Є розмір 42?')]);

    await say('OUTBOUND', 'Є!', now + 31 * MIN);
    await notifier.tick(new Date(now + 60 * MIN));
    expect(sent).toHaveLength(1);
    await say('INBOUND', 'Беру', now + 61 * MIN);
    await prisma.conversation.update({ where: { id: c.id }, data: { unreadCount: 0 } });
    await notifier.tick(new Date(now + 90 * MIN));
    expect(sent).toHaveLength(1);
    await prisma.conversation.update({ where: { id: c.id }, data: { unreadCount: 1 } });
    await notifier.tick(new Date(now + 91 * MIN));
    expect(sent.at(-1)!.text).toContain('Беру');
  });

  it('a person removed from the team hears nothing more', async () => {
    const s = await seller();
    await s.connect();
    await prisma.membership.delete({ where: { id: s.membershipId } });
    await s.add(++ids);
    await notifier.tick();
    expect(sent).toHaveLength(0);
  });
});
