import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { createTestApp, registerOrg } from './app.js';
import { BRANCH, type FakeNovaPoshtaApi, LOCKER } from './fake-nova-poshta.js';
import type { FakeRozetkaAdapter } from './fake-prom.js';

let app: INestApplication;
let prisma: PrismaService;
let np: FakeNovaPoshtaApi;
let rozetka: FakeRozetkaAdapter;
let calls: { method: string; path: string; body: any }[] = [];
/** "METHOD /path" -> content, a refusal, a file or a network failure. Shapes are from their docs. */
let answers: Record<string, unknown> = {};
const KEY = 'ab'.repeat(16);
const PDF = Symbol('pdf');
const DOWN = Symbol('down');
const refusal = (code: number, description: string) => ({ refused: { message: 'x', code, description, details: null } });
const api = () => request(app.getHttpServer());

beforeAll(async () => {
  ({ app, prisma, rozetka, np } = await createTestApp());
  rozetka.httpOptions = {
    maxRetries: 2,
    sleep: async () => {},
    fetchImpl: (async (input: URL | string, init: RequestInit) => {
      const url = new URL(input);
      calls.push({ method: init.method!, path: url.pathname + url.search, body: init.body ? JSON.parse(init.body as string) : undefined });
      const a = answers[`${init.method} ${url.pathname}`] as any;
      if (a === DOWN) throw new Error('socket hang up');
      if (a === PDF) return new Response('%PDF-1.4 fake');
      if (a === undefined) return Response.json({ success: false, errors: { code: 1404, description: `no answer for ${url.pathname}` } });
      return Response.json(a?.refused ? { success: false, errors: a.refused } : { success: true, content: a });
    }) as typeof fetch,
  };
});
afterAll(async () => app?.close());
beforeEach(() => {
  calls = [];
  answers = {};
  np.calls = [];
});

let seq = 900_000;
async function setup(opts: { provider?: string; unlocked?: boolean; ttn?: string } = {}) {
  const h = { Authorization: `Bearer ${(await registerOrg(app)).token}` };
  const shopId = (await api().post('/api/shops').set(h).send({ marketplace: 'ROZETKA', name: 'Rz', credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id as string;
  if (opts.unlocked) await api().patch(`/api/shops/${shopId}`).set(h).send({ writeLocked: false }).expect(200);
  const { organizationId } = await prisma.shop.findUniqueOrThrow({ where: { id: shopId } });
  const externalId = String(++seq);
  const order = await prisma.order.create({
    data: {
      organizationId, shopId, externalId, number: externalId, status: 'CONFIRMED', externalStatus: '26', customerName: 'Тестовий Покупець', customerPhone: '380500000002', subtotal: 50000, total: 50000,
      paymentMethod: 'Оплата під час отримання товару', paymentStatus: 'UNPAID', deliveryProvider: opts.provider ?? 'ukrposhta', trackingNumber: opts.ttn, placedAt: new Date(), raw: {},
      items: { create: [{ name: 'Сумка', quantity: 1, unitPrice: 50000, total: 50000 }] },
    },
  });
  return { h, shopId, externalId, order, url: `/api/orders/${order.id}/waybill`, fresh: () => prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { waybill: true } }) };
}
const FORM = { lastName: 'Тестовий', firstName: 'Покупець', phone: '0500000002', description: 'Сумка', senderPays: false, declared: 50000, cod: 50000, weightGrams: 1200, lengthCm: 30, widthCm: 20, heightCm: 10 };
const created = () => calls.filter((c) => c.method === 'POST' && c.path.includes('create'));

describe('Nova Poshta key kept at Rozetka', () => {
  const SENDERS = '/api/nova-poshta/senders';
  const setting = (over: object = {}) => ({
    id: 1, ttn_key: KEY, selected_sender: JSON.stringify({ Ref: 'contact-1' }), selected_address: null, is_warehouse: true, is_add_payment_control: false,
    conterparty: { Ref: 'sender-1' }, sender: { Ref: 'contact-1' }, address: { Ref: BRANCH }, cargo: JSON.stringify({ Weight: '0.5', CargoType: 'Parcel', Description: 'Сумка' }), ...over,
  });

  it('is taken with the person, the branch and the weight; nothing is written and the key is never shown', async () => {
    const t = await setup();
    answers['GET /ttn-settings/setting'] = setting();
    const res = await api().post(SENDERS).set(t.h).send({ shopId: t.shopId }).expect(201);
    expect(res.body).toMatchObject({ ready: true, isDefault: true, warehouseRef: BRANCH, contactRef: 'contact-1', weightGrams: 500, description: 'Сумка', codMode: 'TRANSFER' });
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    expect(calls.map((c) => c.method)).toEqual(['GET']);
    // A second press does not make a twin.
    expect((await api().post(SENDERS).set(t.h).send({ shopId: t.shopId }).expect(201)).body.id).toBe(res.body.id);
    // Somebody else's shop gives nothing.
    const u = await setup();
    await api().post(SENDERS).set(u.h).send({ shopId: t.shopId }).expect(404);
  });

  it('outdated details do not spoil the key; no key is said plainly', async () => {
    const t = await setup();
    answers['GET /ttn-settings/setting'] = setting({ sender: { Ref: 'gone' }, address: { Ref: 'gone' }, cargo: null, selected_cargo: null });
    expect((await api().post(SENDERS).set(t.h).send({ shopId: t.shopId }).expect(201)).body).toMatchObject({ ready: false, contactRef: 'contact-1' });
    const u = await setup();
    answers['GET /ttn-settings/setting'] = setting({ ttn_key: null });
    expect((await api().post(SENDERS).set(u.h).send({ shopId: u.shopId }).expect(400)).body.message).toContain('немає ключа');
    const prom = (await api().post('/api/shops').set(u.h).send({ marketplace: 'PROM', name: 'P', credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id;
    await api().post(SENDERS).set(u.h).send({ shopId: prom }).expect(400);
  });
});

describe('Stickers from Rozetka', () => {
  it('prints each carrier in its own way, also for a locked shop and without our own key', async () => {
    Object.assign(answers, { 'GET /ttns/ttn-print/zebra': PDF, 'GET /ukrposhta/ttn-print/sticker/0500000000001': PDF, 'POST /delivery-rozetka/ttn-print-batch': PDF });
    for (const [provider, ttn] of [['nova_poshta', '20451616000001'], ['ukrposhta', '0500000000001'], ['rozetka_delivery', 'RMP-000000001']] as const) {
      const t = await setup({ provider, ttn });
      expect((await api().get(`${t.url}/label`).set(t.h).expect(200)).headers['content-type']).toContain('pdf');
    }
    expect(calls).toEqual([
      { method: 'GET', path: '/ttns/ttn-print/zebra?ttnNumbers[]=20451616000001', body: undefined },
      { method: 'GET', path: '/ukrposhta/ttn-print/sticker/0500000000001', body: undefined },
      { method: 'POST', path: '/delivery-rozetka/ttn-print-batch', body: { track_numbers: ['RMP-000000001'] } },
    ]);
    const t = await setup({ ttn: '0500000000002' });
    answers['GET /ukrposhta/ttn-print/sticker/0500000000002'] = refusal(1019, 'Сутність не знайдено');
    expect((await api().get(`${t.url}/label`).set(t.h).expect(400)).body.message).toContain('не знає такої ТТН');
  });
});

describe('Waybills made by Rozetka', () => {
  const ukr = () =>
    Object.assign(answers, {
      'GET /ukrposhta/ttn-settings': { selected_sender: { type: 'INDIVIDUAL', firstName: 'Продавець', lastName: 'Тест', middleName: null, phoneNumber: '380500000001', default_type: 0, address: { postcode: '04210', city: 'Київ' } }, selected_cargo: { weight: '700', length: '25', width: '15', height: '8', description: 'Одяг' } },
      'GET /ukrposhta/get-user-info/X': null,
      'POST /ukrposhta/create-ttn': { ttn: '0500000000009', delivery_price: 43, oriented_delivery_date: '2026-12-20 00:00:00' },
    });
  const person = (id: string, over: object = {}) => (answers[`GET /ukrposhta/get-user-info/${id}`] = { name: 'Тестовий Покупець', deliveryType: 'W2W', postcode: '88888', country: 'UA', region: 'Закарпатська', district: '', city: 'Ужгород', street: 'Миру', houseNumber: '9', apartmentNumber: '', ...over });

  it('Ukrposhta: fills the form, creates once and cannot be deleted from here', async () => {
    const t = await setup({ unlocked: true });
    ukr();
    person(t.externalId);
    const push = vi.spyOn(rozetka, 'pushTracking').mockResolvedValue();
    expect((await api().get(`${t.url}/marketplace`).set(t.h).expect(200)).body).toMatchObject({ sender: 'Тест Продавець', address: '88888, Ужгород, Миру, 9', weightGrams: 700, lengthCm: 25, contents: 'Одяг', cod: 50000, declared: 50000, buyerMayPay: true });
    const codes = (await Promise.all([1, 2].map(() => api().post(`${t.url}/marketplace`).set(t.h).send(FORM)))).map((r) => r.status).sort();
    expect(codes[0]).toBe(201);
    expect(codes[1]).toBeGreaterThanOrEqual(400);
    expect(created()).toHaveLength(1);
    expect(created()[0]!.body).toEqual({
      order_id: Number(t.externalId),
      senderData: { type: 'INDIVIDUAL', firstName: 'Продавець', lastName: 'Тест', phoneNumber: '380500000001', address: { postcode: '04210', city: 'Київ' } },
      recipientData: { type: 'INDIVIDUAL', firstName: 'Покупець', lastName: 'Тестовий', phoneNumber: '380500000002', address: { postcode: '88888', country: 'UA', region: 'Закарпатська', city: 'Ужгород', street: 'Миру', houseNumber: '9' } },
      deliveryType: 'W2W', parcels: [{ weight: '1200', length: '30', width: '20', height: '10', declaredPrice: '500' }],
      paidByRecipient: true, postPay: '500', description: 'Сумка', checkOnDelivery: false, onFailReceiveType: 'RETURN', sms: true,
    });
    expect(await t.fresh()).toMatchObject({ trackingNumber: '0500000000009', waybill: { state: 'CREATED', carrier: 'ukrposhta', deliveryCost: 4300, estimatedDate: '20.12.2026' } });
    expect(push).toHaveBeenCalledOnce();
    await api().delete(t.url).set(t.h).expect(400);
    expect((await t.fresh()).trackingNumber).toBe('0500000000009');
    push.mockRestore();
  });

  it('a locked shop sends nothing', async () => {
    const t = await setup();
    ukr();
    person(t.externalId);
    expect((await api().post(`${t.url}/marketplace`).set(t.h).send(FORM).expect(400)).body.message).toContain('закрито від змін');
    expect(calls).toEqual([]);
    expect((await t.fresh()).waybill).toBeNull();
  });

  it('a refusal leaves nothing behind; silence is never repeated and blocks a second one', async () => {
    const t = await setup({ unlocked: true });
    ukr();
    person(t.externalId, { postcode: '' });
    expect((await api().post(`${t.url}/marketplace`).set(t.h).send(FORM).expect(400)).body.message).toContain('індексу');
    person(t.externalId);
    for (const bad of [{ cod: 50050 }, { declared: 40000 }]) await api().post(`${t.url}/marketplace`).set(t.h).send({ ...FORM, ...bad }).expect(400);
    expect(created()).toHaveLength(0);
    answers['POST /ukrposhta/create-ttn'] = refusal(1108, 'Помилка Укрпошти');
    expect((await api().post(`${t.url}/marketplace`).set(t.h).send(FORM).expect(400)).body.message).toContain('Помилка Укрпошти');
    expect((await t.fresh()).waybill).toBeNull();

    for (const silence of [DOWN, refusal(0, 'Код непередбачуваної помилки')]) {
      calls = [];
      answers['POST /ukrposhta/create-ttn'] = silence;
      await api().post(`${t.url}/marketplace`).set(t.h).send(FORM).expect(502);
      await api().post(`${t.url}/marketplace`).set(t.h).send(FORM).expect(409);
      expect(created()).toHaveLength(1);
      expect((await t.fresh()).waybill?.state).toBe('UNKNOWN');
      await api().delete(t.url).set(t.h).expect(204);
    }
  });

  it('Rozetka Delivery', async () => {
    const t = await setup({ unlocked: true, provider: 'rozetka_delivery' });
    const push = vi.spyOn(rozetka, 'pushTracking').mockResolvedValue();
    const sender = { type: 'legal', city: 'Київ', address: 'вул. Тестова 1', department: '25029323-59b2-4726-8d23-85bd7ffb4b90', name: 'ТОВ Тест', phones: ['380500000001'], info: '', carrier: 1 };
    answers['GET /delivery-rozetka/settings'] = { is_active_insurance: false, sender: null, parcels: [] };
    answers[`GET /delivery-rozetka/get-user-info/${t.externalId}`] = { city: 'Київ', placeNumber: 'Магазин №1', itemDimensions: { width: 20, height: 10, length: 30, weight: 1 } };
    answers['POST /delivery-rozetka/create-order-ttn'] = { ttn: 'RMP-000000001', delivery_price: 0, oriented_delivery_date: null };
    expect((await api().get(`${t.url}/marketplace`).set(t.h).expect(200)).body).toMatchObject({ sender: null, weightGrams: 1000, lengthCm: 30 });
    await api().post(`${t.url}/marketplace`).set(t.h).send(FORM).expect(400);
    answers['GET /delivery-rozetka/settings'] = { is_active_insurance: false, sender, parcels: [] };
    await api().post(`${t.url}/marketplace`).set(t.h).send({ ...FORM, cod: 0 }).expect(201);
    const { info: _i, carrier: _c, ...from } = sender;
    expect(created()[0]!.body).toEqual({ order_id: Number(t.externalId), payer: 'sender', places: 1, params: { weight: 1.2, length: 30, width: 20, height: 10, volume: 1.5 }, sender: from, description: 'Сумка', has_paid: true, cost: 0, carrier: 1 });
    push.mockRestore();
  });

  it('other carriers are refused', async () => {
    const t = await setup({ unlocked: true, provider: 'meest' });
    await api().get(`${t.url}/marketplace`).set(t.h).expect(400);
    await api().post(`${t.url}/marketplace`).set(t.h).send(FORM).expect(400);
    expect(calls).toEqual([]);
  });
});

describe('Changing a Nova Poshta waybill', () => {
  it('keeps the number; another sender or a sum taken off make a new waybill', async () => {
    const t = await setup({ provider: 'nova_poshta' });
    const { id: senderId } = (await api().post('/api/nova-poshta/senders').set(t.h).send({ apiKey: KEY }).expect(201)).body;
    await api().patch(`/api/nova-poshta/senders/${senderId}`).set(t.h).send({ warehouseRef: BRANCH }).expect(200);
    const body = { ...FORM, senderId, warehouseRef: BRANCH };
    await api().put(t.url).set(t.h).send(body).expect(404);
    const { number } = (await api().post(t.url).set(t.h).send(body).expect(201)).body;
    const res = await api().put(t.url).set(t.h).send({ ...body, warehouseRef: LOCKER, cod: 40000, phone: '0500000003' }).expect(200);
    expect(res.body).toEqual({ number, replaced: null, warning: null });
    expect(np.of('InternetDocument.update')[0]!.props).toMatchObject({ Ref: 'doc-1', RecipientAddress: LOCKER, ServiceType: 'WarehousePostomat', RecipientsPhone: '380500000003', BackwardDeliveryData: [{ RedeliveryString: '400' }] });
    expect(await t.fresh()).toMatchObject({ trackingNumber: number, waybill: { cod: 40000, recipientPhone: '380500000003', address: 'Дніпро, Поштомат №5001', form: { warehouseRef: LOCKER } } });
    expect(np.of('InternetDocument.save')).toHaveLength(1);
    // An unknown sender is found out before anything is deleted.
    await api().put(t.url).set(t.h).send({ ...body, senderId: crypto.randomUUID() }).expect(404);
    expect(np.of('InternetDocument.delete')).toHaveLength(0);
    const renewed = (await api().put(t.url).set(t.h).send({ ...body, cod: 0 }).expect(200)).body;
    expect(renewed.replaced).toBe(number);
    expect(renewed.number).not.toBe(number);
    expect(np.of('InternetDocument.delete')[0]!.props).toEqual({ DocumentRefs: ['doc-1'] });
    expect(np.of('InternetDocument.save')).toHaveLength(2);
    expect(np.of('InternetDocument.save')[1]!.props).not.toHaveProperty('BackwardDeliveryData');
    expect(await t.fresh()).toMatchObject({ trackingNumber: renewed.number, waybill: { cod: 0, number: renewed.number } });
    const u = await setup();
    await api().put(t.url).set(u.h).send(body).expect(404);
    expect(np.of('InternetDocument.update')).toHaveLength(1);
  });
});
