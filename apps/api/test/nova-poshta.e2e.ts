import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/database/prisma.service.js';
import { MarketplaceError } from '../src/marketplaces/marketplace.types.js';
import { mapPromOrder } from '../src/marketplaces/prom/prom.mapper.js';
import { promOrder } from '../src/marketplaces/prom/prom.spec.js';
import { NovaPoshtaError } from '../src/nova-poshta/nova-poshta.api.js';
import { ParcelTracker } from '../src/nova-poshta/parcel-tracker.js';
import { SyncRunner } from '../src/sync/sync-runner.service.js';
import { createTestApp, registerOrg } from './app.js';
import { BRANCH, type FakeNovaPoshtaApi, LOCKER } from './fake-nova-poshta.js';
import type { FakePromAdapter } from './fake-prom.js';

let app: INestApplication;
let prisma: PrismaService;
let prom: FakePromAdapter;
let np: FakeNovaPoshtaApi;
let tracker: ParcelTracker;
const api = () => request(app.getHttpServer());
const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const KEY = 'ab'.repeat(16);
let seq = 5000;

beforeAll(async () => {
  ({ app, prisma, fake: prom, np } = await createTestApp());
  tracker = app.get(ParcelTracker);
});
afterAll(async () => app?.close());
beforeEach(async () => {
  np.calls = [];
  np.statuses = [];
  np.saveError = null;
  np.labelKey = '';
  np.documents = [];
  prom.pushed = [];
  prom.failPush = false;
  // The tracker goes through every shop there is.
  await prisma.order.deleteMany();
});

async function setup(opts: { connect?: boolean; unlocked?: boolean } = {}) {
  const h = auth((await registerOrg(app)).token);
  const shopId = (await api().post('/api/shops').set(h).send({ marketplace: 'PROM', name: 'Live', credentials: { apiToken: 'x'.repeat(40) } }).expect(201)).body.id as string;
  const raw = promOrder({ id: ++seq, date_created: new Date().toISOString() });
  raw.delivery_provider_data = { provider: 'nova_poshta', type: 'W2W', sender_warehouse_id: null, recipient_warehouse_id: BRANCH, declaration_number: null };
  raw.payment_option = { id: 1, name: 'Наложенный платеж' };
  raw.payment_data = null;
  prom.orders = [mapPromOrder(raw)];
  await app.get(SyncRunner).run(shopId, 'ORDERS', { manual: true });
  const order = await prisma.order.findFirstOrThrow({ where: { shopId } });
  if (opts.unlocked) await api().patch(`/api/shops/${shopId}`).set(h).send({ writeLocked: false }).expect(200);
  const addSender = async (body: object) => {
    const { id } = (await api().post('/api/nova-poshta/senders').set(h).send(body).expect(201)).body;
    return (await api().patch(`/api/nova-poshta/senders/${id}`).set(h).send({ warehouseRef: BRANCH }).expect(200)).body as { id: string; name: string; isDefault: boolean };
  };
  const senderId = opts.connect === false ? crypto.randomUUID() : (await addSender({ apiKey: KEY })).id;
  const url = `/api/orders/${order.id}/waybill`;
  const body = {
    senderId, warehouseRef: BRANCH, senderPays: false, declared: 139900, cod: 139900, weightGrams: 1500, lengthCm: 30, widthCm: 20, heightCm: 10,
    lastName: 'Тестовий', firstName: 'Покупець', phone: '050 000 00 02', description: 'Сумка',
  };
  const fresh = () => prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  return { h, shopId, order, url, body, fresh, addSender, senderId };
}

const SENDERS = '/api/nova-poshta/senders';
const KEY2 = 'cd'.repeat(16);

describe('Nova Poshta senders', () => {
  it('keeps the key encrypted and never gives it back', async () => {
    const t = await setup({ connect: false });
    expect((await api().get(SENDERS).set(t.h).expect(200)).body).toEqual([]);
    await api().get(t.url).set(t.h).expect(400);
    for (const bad of [{ apiKey: 'bad0'.repeat(8) }, { apiKey: 'short' }, {}, { apiKey: KEY, keyOf: t.order.id }]) await api().post(SENDERS).set(t.h).send(bad).expect(400);
    const res = await api().post(SENDERS).set(t.h).send({ apiKey: KEY }).expect(201);
    expect(res.body).toMatchObject({ ready: false, isDefault: true, name: 'Продавець Тест', contactPhone: '380500000001' });
    const one = `${SENDERS}/${res.body.id}`;
    const saved = await api().patch(one).set(t.h).send({ warehouseRef: BRANCH, weightGrams: 800 }).expect(200);
    expect(saved.body).toMatchObject({ ready: true, cityName: 'Дніпро', weightGrams: 800 });
    const list = await api().get(SENDERS).set(t.h).expect(200);
    const stored = await prisma.postSender.findFirstOrThrow({ where: { organizationId: t.order.organizationId } });
    expect(stored.apiKeyEncrypted).not.toContain(KEY);
    expect(JSON.stringify([res.body, saved.body, list.body])).not.toMatch(new RegExp(`${KEY}|apiKey`));

    // Another organization sees and reaches nothing of this.
    const u = await setup();
    expect((await api().get(SENDERS).set(u.h).expect(200)).body).toHaveLength(1);
    await api().patch(one).set(u.h).send({ name: 'x' }).expect(404);
    await api().put(`${one}/key`).set(u.h).send({ apiKey: KEY }).expect(404);
    await api().get(`${one}/people`).set(u.h).expect(404);
    await api().delete(one).set(u.h).expect(404);
    await api().post(SENDERS).set(u.h).send({ keyOf: res.body.id }).expect(404);
    await api().patch(`/api/shops/${u.shopId}`).set(u.h).send({ postSenderId: res.body.id }).expect(400);
    await api().post(u.url).set(u.h).send({ ...u.body, senderId: res.body.id }).expect(404);
    for (const path of [t.url, `${t.url}/label`]) await api().get(path).set(u.h).expect(404);
    await api().delete(t.url).set(u.h).expect(404);
    expect(np.of('InternetDocument.save')).toHaveLength(0);
  });

  it('a shop uses its own sender or the common one, and a parcel may go from another', async () => {
    const t = await setup();
    const second = await t.addSender({ apiKey: KEY2, name: 'Другий ФОП' });
    expect(second).toMatchObject({ name: 'Другий ФОП', isDefault: false });
    const draft = async () => (await api().get(t.url).set(t.h).expect(200)).body;
    expect((await draft()).senderId).toBe(t.senderId);
    await api().patch(`/api/shops/${t.shopId}`).set(t.h).send({ postSenderId: second.id }).expect(200);
    expect(await draft()).toMatchObject({ senderId: second.id });

    await api().post(t.url).set(t.h).send({ ...t.body, senderId: second.id }).expect(201);
    expect(np.of('InternetDocument.save')[0]!.key).toBe(KEY2);
    expect((await api().get(`/api/orders/${t.order.id}`).set(t.h).expect(200)).body.waybill).toMatchObject({ senderName: 'Другий ФОП' });
    // The shop has moved on, the waybill still belongs to the account it was made in.
    await api().patch(`/api/shops/${t.shopId}`).set(t.h).send({ postSenderId: null }).expect(200);
    await api().get(`${t.url}/label`).set(t.h).expect(200);
    await api().delete(t.url).set(t.h).expect(204);
    expect([np.of('label')[0]!.key, np.of('InternetDocument.delete')[0]!.key]).toEqual([KEY2, KEY2]);
  });

  it('finds the sticker in whichever account has the parcel', async () => {
    const t = await setup();
    await t.addSender({ keyOf: t.senderId });
    await t.addSender({ apiKey: KEY2 });
    await api().post(`/api/orders/${t.order.id}/tracking`).set(t.h).send({ trackingNumber: '20451616000009' }).expect(201);
    np.labelKey = KEY2;
    await api().get(`${t.url}/label`).set(t.h).expect(200);
    expect(np.of('label').map((c) => c.key)).toEqual([KEY, KEY2]);
  });

  it('one key serves several branches and is replaced in all of them; there is always a common sender', async () => {
    const t = await setup();
    const same = await t.addSender({ keyOf: t.senderId, name: 'Постачальник' });
    const other = await t.addSender({ apiKey: 'ef'.repeat(16) });
    await api().put(`${SENDERS}/${same.id}/key`).set(t.h).send({ apiKey: KEY2 }).expect(200);
    np.calls = [];
    for (const id of [t.senderId, same.id, other.id]) await api().get(`${SENDERS}/${id}/people`).set(t.h).expect(200);
    expect(np.of('Counterparty.getCounterparties').map((c) => c.key)).toEqual([KEY2, KEY2, 'ef'.repeat(16)]);

    const common = async () => (await api().get(SENDERS).set(t.h).expect(200)).body.filter((s: { isDefault: boolean }) => s.isDefault).map((s: { id: string }) => s.id);
    await api().patch(`${SENDERS}/${other.id}`).set(t.h).send({ isDefault: true }).expect(200);
    expect(await common()).toEqual([other.id]);
    await api().patch(`/api/shops/${t.shopId}`).set(t.h).send({ postSenderId: other.id }).expect(200);
    await api().delete(`${SENDERS}/${other.id}`).set(t.h).expect(204);
    expect(await common()).toEqual([t.senderId]);
    expect((await api().get(`/api/shops/${t.shopId}`).set(t.h).expect(200)).body.postSenderId).toBeNull();
  });
});

describe('Waybills', () => {
  it('fills the form from the order and creates one waybill, without touching a locked shop', async () => {
    const t = await setup();
    const tracking = vi.spyOn(prom, 'pushTracking').mockClear();
    const draft = (await api().get(t.url).set(t.h).expect(200)).body;
    expect(draft).toMatchObject({ warehouse: { ref: BRANCH, name: 'Дніпро, Відділення №77' }, senderId: t.senderId });
    expect(draft.cod).toBe(draft.declared);
    expect(draft.cod).toBeGreaterThan(0);
    expect((await api().post(`${t.url}/price`).set(t.h).send(t.body).expect(200)).body).toEqual({ delivery: 9700, codFee: 4798 });

    const res = await api().post(t.url).set(t.h).send(t.body).expect(201);
    expect(res.body.warning).toContain('закрито від змін');
    const [save] = np.of('InternetDocument.save');
    expect(save!.key).toBe(KEY);
    expect(save!.props).toMatchObject({
      ServiceType: 'WarehouseWarehouse', PayerType: 'Recipient', Weight: '1.5', Cost: '1399', SenderAddress: BRANCH, RecipientAddress: BRANCH, RecipientsPhone: '380500000002', InfoRegClientBarcodes: t.order.number,
      BackwardDeliveryData: [{ PayerType: 'Recipient', CargoType: 'Money', RedeliveryString: '1399' }],
      OptionsSeat: [{ weight: '1.5', volumetricLength: '30', volumetricWidth: '20', volumetricHeight: '10' }],
    });
    const detail = (await api().get(`/api/orders/${t.order.id}`).set(t.h).expect(200)).body;
    expect(detail).toMatchObject({ trackingNumber: res.body.number, deliveryProvider: 'nova_poshta', waybill: { state: 'CREATED', cod: 139900, codFee: 4798, deliveryCost: 10700 } });
    expect(tracking).not.toHaveBeenCalled();
    await api().post(t.url).set(t.h).send(t.body).expect(400);
    expect(np.of('InternetDocument.save')).toHaveLength(1);

    const label = await api().get(`${t.url}/label`).set(t.h).expect(200);
    expect(label.headers['content-type']).toContain('application/pdf');
    expect(np.of('label')[0]!.props).toEqual({ number: res.body.number });

    // The marketplace still knows no number: the next sync must not wipe ours.
    await app.get(SyncRunner).run(t.shopId, 'ORDERS', { manual: true });
    expect((await t.fresh()).trackingNumber).toBe(res.body.number);

    await api().delete(t.url).set(t.h).expect(204);
    expect(np.of('InternetDocument.delete')[0]!.props).toEqual({ DocumentRefs: ['doc-1'] });
    expect((await t.fresh()).trackingNumber).toBeNull();
  });

  it('an unlocked shop gets the number; its refusal does not lose the waybill', async () => {
    const t = await setup({ unlocked: true });
    const tracking = vi.spyOn(prom, 'pushTracking').mockClear();
    expect((await api().post(t.url).set(t.h).send({ ...t.body, cod: 0, warehouseRef: LOCKER }).expect(201)).body.warning).toBeNull();
    expect(tracking).toHaveBeenCalledOnce();
    const { props } = np.of('InternetDocument.save')[0]!;
    expect(props.ServiceType).toBe('WarehousePostomat');
    expect(props).not.toHaveProperty('BackwardDeliveryData');

    const u = await setup({ unlocked: true });
    tracking.mockRejectedValueOnce(new MarketplaceError('ні', 400));
    const res = await api().post(u.url).set(u.h).send(u.body).expect(201);
    expect(res.body.warning).toContain('Маркетплейс не прийняв');
    expect((await u.fresh()).trackingNumber).toBe(res.body.number);
  });

  it('two clicks at once make one waybill', async () => {
    const t = await setup();
    const codes = (await Promise.all([1, 2, 3].map(() => api().post(t.url).set(t.h).send(t.body)))).map((r) => r.status);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(np.of('InternetDocument.save')).toHaveLength(1);
  });

  it('a refusal leaves nothing behind; silence blocks a second waybill until a person has looked', async () => {
    const t = await setup();
    np.saveError = new NovaPoshtaError('Нова Пошта відповіла: невірна адреса', true);
    expect((await api().post(t.url).set(t.h).send(t.body).expect(400)).body.message).toContain('невірна адреса');
    expect(await prisma.waybill.count({ where: { orderId: t.order.id } })).toBe(0);

    np.saveError = new NovaPoshtaError('timeout', false);
    expect((await api().post(t.url).set(t.h).send(t.body).expect(502)).body.message).toContain('невідомо');
    await api().post(t.url).set(t.h).send(t.body).expect(409);
    await api().delete(t.url).set(t.h).expect(204);
    await api().post(t.url).set(t.h).send(t.body).expect(201);
  });

  it('checks what is typed', async () => {
    const t = await setup();
    for (const bad of [{ phone: '123' }, { weightGrams: 0 }, { cod: -1 }, { firstName: '' }, { warehouseRef: 'x' }]) await api().post(t.url).set(t.h).send({ ...t.body, ...bad }).expect(400);
    await api().post(t.url).set(t.h).send({ ...t.body, warehouseRef: '00000000-0000-0000-0000-000000000000' }).expect(400);
    expect(np.of('InternetDocument.save')).toHaveLength(0);
  });
});

describe('Couriers, waybills made elsewhere, numbers for a locked shop', () => {
  const STREET = 'c0a1b2c3-0000-4000-8000-000000000001';
  const CITY = 'db5c88f0-391c-11dd-90d9-001a92567626';
  const DOOR = { cityRef: CITY, cityName: 'м. Дніпро, Дніпропетровська обл.', streetRef: STREET, streetName: 'вул. Тестова', house: '5', flat: '7' };

  it('brings the parcel to the door', async () => {
    const t = await setup();
    const { warehouseRef: _, ...rest } = t.body;
    expect((await api().get('/api/nova-poshta/streets').query({ cityRef: CITY, q: 'Тес' }).set(t.h).expect(200)).body).toEqual([{ ref: STREET, name: 'вул. Тестова' }]);
    await api().post(t.url).set(t.h).send(rest).expect(400);
    await api().post(t.url).set(t.h).send({ ...t.body, door: DOOR }).expect(400);
    expect((await api().post(`${t.url}/price`).set(t.h).send({ ...rest, door: DOOR }).expect(200)).body.delivery).toBe(9700);
    expect(np.of('InternetDocument.getDocumentPrice')[0]!.props).toMatchObject({ ServiceType: 'WarehouseDoors', CityRecipient: CITY });

    await api().post(t.url).set(t.h).send({ ...rest, door: DOOR }).expect(201);
    expect(np.of('Address.save')[0]!.props).toMatchObject({ CounterpartyRef: 'recipient-1', StreetRef: STREET, BuildingNumber: '5', Flat: '7' });
    expect(np.of('InternetDocument.save')[0]!.props).toMatchObject({ ServiceType: 'WarehouseDoors', CityRecipient: CITY, RecipientAddress: 'address-1' });
    const { waybill } = await prisma.order.findUniqueOrThrow({ where: { id: t.order.id }, include: { waybill: true } });
    expect(waybill).toMatchObject({ address: 'Дніпро, вул. Тестова, 5, кв. 7', form: { door: DOOR } });
  });

  it('takes a waybill made in the marketplace cabinet from the account it belongs to, then changes it', async () => {
    const NUMBER = '20451616822776';
    const t = await setup();
    const adopt = () => api().post(`${t.url}/adopt`).set(t.h);
    await adopt().expect(400); // no number yet
    await prisma.order.update({ where: { id: t.order.id }, data: { trackingNumber: NUMBER } });
    expect((await adopt().expect(400)).body.message).toContain('іншому кабінеті');

    np.documents = [{ Ref: 'doc-prom', IntDocNumber: NUMBER, PayerType: 'Recipient', Cost: '1399.00', Weight: '0.8', AfterpaymentOnGoodsCost: '0' }];
    np.statuses = [{ Number: NUMBER, StatusCode: '7', Status: 'Прибув' }];
    expect((await adopt().expect(400)).body.message).toContain('вже передано');
    np.statuses = [{
      Number: NUMBER, StatusCode: '1', Status: 'Створено', RefEW: 'doc-prom', WarehouseRecipientRef: BRANCH, WarehouseRecipient: 'Відділення №77', CityRecipient: 'Дніпро',
      RecipientFullName: 'Петренко Ольга Іванівна', PhoneRecipient: '380671112233', RedeliverySum: '1399', AnnouncedPrice: '1399', CargoDescriptionString: 'Сумка жіноча', ServiceType: 'WarehouseWarehouse',
    } as never];
    expect((await adopt().expect(200)).body).toEqual({ number: NUMBER });
    const list = np.of('InternetDocument.getDocumentList')[0]!;
    expect(list.key).toBe(KEY);
    expect(list.props).toMatchObject({ GetFullList: '1' });
    const detail = (await api().get(`/api/orders/${t.order.id}`).set(t.h).expect(200)).body;
    expect(detail.waybill).toMatchObject({
      state: 'CREATED', number: NUMBER, recipientName: 'Петренко Ольга Іванівна', recipientPhone: '380671112233', address: 'Дніпро, Відділення №77', cod: 139900, declared: 139900,
      form: { senderId: t.senderId, warehouseRef: BRANCH, cod: 139900, codMode: 'TRANSFER', weightGrams: 800, description: 'Сумка жіноча', lastName: 'Петренко', firstName: 'Ольга', middleName: 'Іванівна' },
    });
    await adopt().expect(200); // twice is fine
    // Nothing was changed at Nova Poshta by taking it.
    expect(np.of('InternetDocument.update')).toHaveLength(0);

    const res = await api().put(t.url).set(t.h).send({ ...detail.waybill.form, cod: 100000, phone: '0671112244' }).expect(200);
    expect(res.body).toEqual({ number: NUMBER, replaced: null, warning: null });
    expect((await t.fresh()).trackingNumber).toBe(NUMBER);
    expect(np.of('InternetDocument.update')[0]!.props).toMatchObject({ Ref: 'doc-prom', RecipientsPhone: '380671112244', BackwardDeliveryData: [{ RedeliveryString: '1000' }] });
  });

  it('keeps cash on delivery the way the waybill had it', async () => {
    const NUMBER = '20451616822777';
    const t = await setup();
    await prisma.order.update({ where: { id: t.order.id }, data: { trackingNumber: NUMBER } });
    np.documents = [{ Ref: 'doc-prom', IntDocNumber: NUMBER, AfterpaymentOnGoodsCost: '500', Cost: '500', PayerType: 'Sender' }];
    np.statuses = [{ Number: NUMBER, StatusCode: '1', Status: 'Створено' }];
    await api().post(`${t.url}/adopt`).set(t.h).expect(200);
    const { form } = (await prisma.waybill.findUniqueOrThrow({ where: { orderId: t.order.id } })) as { form: Record<string, unknown> };
    expect(form).toMatchObject({ cod: 50000, codMode: 'CONTROL', senderPays: true, warehouseRef: BRANCH });
    await api().put(t.url).set(t.h).send(form).expect(200);
    expect(np.of('InternetDocument.update')[0]!.props).toMatchObject({ AfterpaymentOnGoodsCost: '500' });
  });

  it('a locked shop gets the waybill number only once the owner allows it', async () => {
    const t = await setup();
    const tracking = vi.spyOn(prom, 'pushTracking').mockClear();
    expect((await api().patch(`/api/shops/${t.shopId}`).set(t.h).send({ pushTracking: true }).expect(200)).body).toMatchObject({ writeLocked: true, pushTracking: true });
    expect((await api().post(t.url).set(t.h).send(t.body).expect(201)).body.warning).toBeNull();
    expect(tracking).toHaveBeenCalledOnce();
    // Nothing else opens: stock still waits for the owner to unlock.
    await api().patch(`/api/shops/${t.shopId}`).set(t.h).send({ autoPushStock: true }).expect(400);

    const u = await setup();
    tracking.mockClear();
    await api().post(`/api/orders/${u.order.id}/tracking`).set(u.h).send({ trackingNumber: '20450000000001' }).expect(201);
    expect(tracking).not.toHaveBeenCalled();
    await api().patch(`/api/shops/${u.shopId}`).set(u.h).send({ pushTracking: true }).expect(200);
    await api().post(`/api/orders/${u.order.id}/tracking`).set(u.h).send({ trackingNumber: '20450000000002' }).expect(201);
    expect(tracking).toHaveBeenCalledOnce();
  });
});

describe('Parcels', () => {
  const NUMBER = '20451616000001';
  const RETURN = '59001874585610';
  const say = (StatusCode: string, Status: string, RecipientDateTime = '') => (np.statuses = [{ Number: NUMBER, StatusCode, Status, RecipientDateTime }]);
  const later = (min: number) => new Date(Date.now() + min * 60_000);
  /** Kyiv wall clock, as Nova Poshta writes it. */
  const npTime = (d: Date) => d.toLocaleString('sv-SE', { timeZone: 'Europe/Kyiv' });
  async function sent(opts: { unlocked?: boolean } = {}) {
    const t = await setup({ connect: false, ...opts });
    await prisma.order.update({ where: { id: t.order.id }, data: { trackingNumber: NUMBER, status: 'CONFIRMED' } });
    return { ...t, auto: (on: boolean) => api().patch(`/api/shops/${t.shopId}`).set(t.h).send({ autoComplete: on }) };
  }

  it('shows where the parcel is, asks with the number only, and changes nothing by itself', async () => {
    const t = await sent({ unlocked: true });
    say('7', 'Прибув у відділення');
    await tracker.tick();
    expect(await t.fresh()).toMatchObject({ parcelNumber: NUMBER, parcelCode: 7, parcelStatus: 'Прибув у відділення', parcelReceivedAt: null });
    expect(np.calls).toEqual([{ key: '', method: 'TrackingDocument.getStatusDocuments', props: { Documents: [{ DocumentNumber: NUMBER }] } }]);
    await tracker.tick();
    expect(np.calls).toHaveLength(1);
    say('9', 'Відправлення отримано', npTime(new Date()));
    await tracker.tick(later(30));
    expect((await t.fresh()).parcelReceivedAt).not.toBeNull();
    expect(prom.pushed).toEqual([]);
    expect((await t.fresh()).status).toBe('CONFIRMED');
  });

  it('remembers the delivery price, also of a refused parcel that is no longer open', async () => {
    const t = await sent();
    await prisma.order.update({ where: { id: t.order.id }, data: { status: 'RETURNED', outcome: 'NOT_COLLECTED' } });
    np.statuses = [{ Number: NUMBER, StatusCode: '102', Status: 'Відмова від отримання', RecipientDateTime: '', DocumentCost: '75.7', LastCreatedOnTheBasisDocumentType: 'CargoReturn', LastCreatedOnTheBasisNumber: RETURN }];
    await tracker.tick();
    expect(await t.fresh()).toMatchObject({ parcelCost: 7570, status: 'RETURNED', returnNumber: RETURN });
    await tracker.tick(later(2 * 24 * 60));
    // Only the parcel coming back is asked about now.
    expect(np.calls.flatMap((c) => c.props.Documents.map((d: { DocumentNumber: string }) => d.DocumentNumber))).toEqual([NUMBER, RETURN, RETURN]);
    expect(prom.pushed).toEqual([]);
  });

  it('completes a collected order once, where it is switched on', async () => {
    const t = await sent({ unlocked: true });
    await t.auto(true).expect(200);
    say('7', 'Прибув у відділення');
    await tracker.tick();
    say('102', 'Відмова від отримання');
    await tracker.tick(later(30));
    expect(prom.pushed).toEqual([]);
    say('9', 'Відправлення отримано');
    await tracker.tick(later(60));
    await tracker.tick(later(90));
    expect(prom.pushed).toEqual([{ externalId: t.order.externalId, status: 'COMPLETED' }]);
    expect(await t.fresh()).toMatchObject({ status: 'COMPLETED', externalStatus: 'delivered' });
    expect(await prisma.orderEvent.findFirst({ where: { orderId: t.order.id, type: 'STATUS_CHANGED' } })).toMatchObject({ data: { from: 'CONFIRMED', to: 'COMPLETED', source: 'parcel' } });
  });

  it('never sweeps through parcels collected before it was switched on', async () => {
    const t = await sent({ unlocked: true });
    await t.auto(true).expect(200);
    say('9', 'Відправлення отримано', npTime(later(-120)));
    await tracker.tick();
    expect((await t.fresh()).parcelReceivedAt).not.toBeNull();
    // No date, and nobody saw this parcel on its way: it may be an old one.
    const u = await sent({ unlocked: true });
    await u.auto(true).expect(200);
    say('11', 'Відправлення отримано');
    await tracker.tick();
    expect(prom.pushed).toEqual([]);
    expect((await u.fresh()).status).toBe('CONFIRMED');
  });

  it('a locked shop refuses the switch, and locking turns it off', async () => {
    const t = await sent();
    await t.auto(true).expect(400);
    await prisma.shop.update({ where: { id: t.shopId }, data: { autoComplete: true, autoCompleteSince: new Date(0) } });
    say('9', 'Відправлення отримано', npTime(new Date()));
    await tracker.tick();
    expect(prom.pushed).toEqual([]);
    const u = await sent({ unlocked: true });
    await u.auto(true).expect(200);
    expect((await api().patch(`/api/shops/${u.shopId}`).set(u.h).send({ writeLocked: true }).expect(200)).body.autoComplete).toBe(false);
  });

  it('gives up after three refusals instead of knocking forever', async () => {
    const t = await sent({ unlocked: true });
    await t.auto(true).expect(200);
    prom.failPush = true;
    const push = vi.spyOn(prom, 'pushOrderStatus').mockClear();
    say('9', 'Відправлення отримано', npTime(later(1)));
    for (let i = 0; i < 5; i++) await tracker.tick(later(i * 30));
    expect(push).toHaveBeenCalledTimes(3);
    expect((await t.fresh()).status).toBe('CONFIRMED');
    push.mockRestore();
  });
});

describe('Money for cash on delivery, and parcels coming back', () => {
  const NUMBER = '20451616000002';
  const RETURN = '59001874799156';
  const later = (min: number) => new Date(Date.now() + min * 60_000);
  const npTime = (d: Date) => d.toLocaleString('sv-SE', { timeZone: 'Europe/Kyiv' });
  async function sent() {
    const t = await setup({ connect: false });
    await prisma.order.update({ where: { id: t.order.id }, data: { trackingNumber: NUMBER, status: 'CONFIRMED' } });
    const list = async (parcel: string) => (await api().get('/api/orders').query({ parcel }).set(t.h).expect(200)).body.items.map((o: { id: string }) => o.id);
    const summary = async () => (await api().get('/api/dashboard').set(t.h).expect(200)).body;
    return { ...t, list, summary };
  }
  const collected = (code: string, extra: object = {}) => ({ Number: NUMBER, StatusCode: code, Status: 'Відправлення отримано', RecipientDateTime: npTime(new Date()), ...extra });
  const transfer = { LastCreatedOnTheBasisDocumentType: 'RedeliveryGM', LastCreatedOnTheBasisNumber: '103-0824956328', LastCreatedOnTheBasisDateTime: npTime(new Date()), LastAmountTransferGM: '2590', LastAmountReceivedCommissionGM: 71.8 };

  it('follows the money until Nova Poshta pays it out, also after the order is done', async () => {
    const t = await sent();
    np.statuses = [collected('10', transfer)];
    await tracker.tick();
    expect(await t.fresh()).toMatchObject({ codNumber: '103-0824956328', codAmount: 259000, codFee: 7180, codPaidAt: null });
    expect(await t.list('money')).toEqual([t.order.id]);
    expect((await t.summary()).money).toEqual({ count: 1, sum: 259000, late: 0, noTransfer: 0 });

    await prisma.order.update({ where: { id: t.order.id }, data: { status: 'COMPLETED' } });
    np.statuses = [collected('11', transfer)];
    await tracker.tick(later(60));
    expect((await t.fresh()).codPaidAt).toBeNull();
    await tracker.tick(later(4 * 60));
    expect(await t.fresh()).toMatchObject({ codPaidBy: null });
    expect((await t.fresh()).codPaidAt).not.toBeNull();
    expect(await t.list('money')).toEqual([]);
    // What Nova Poshta said is not taken back by hand.
    await api().post(`/api/orders/${t.order.id}/cod-paid`).set(t.h).send({ paid: false }).expect(400);
    expect(prom.pushed).toEqual([]);
  });

  it('a parcel paid at the post office without a transfer is shown until a person marks the money', async () => {
    const t = await sent();
    np.statuses = [collected('9')];
    await tracker.tick();
    expect(await t.list('money')).toEqual([t.order.id]);
    expect((await t.summary()).money).toMatchObject({ count: 1, noTransfer: 1 });
    const marked = (await api().post(`/api/orders/${t.order.id}/cod-paid`).set(t.h).send({ paid: true }).expect(201)).body;
    expect(marked.codPaidBy).toEqual(expect.any(String));
    expect(await t.list('money')).toEqual([]);
    await api().post(`/api/orders/${t.order.id}/cod-paid`).set(t.h).send({ paid: false }).expect(201);
    expect(await t.list('money')).toEqual([t.order.id]);
    // A prepaid order expects no money.
    await prisma.order.update({ where: { id: t.order.id }, data: { paymentStatus: 'PAID_OUT' } });
    expect(await t.list('money')).toEqual([]);
  });

  it('follows a refused parcel back to the branch and shows it until it is collected; each person may hide it', async () => {
    const t = await sent();
    np.statuses = [{ Number: NUMBER, StatusCode: '102', Status: 'Відмова від отримання', LastCreatedOnTheBasisDocumentType: 'CargoReturn', LastCreatedOnTheBasisNumber: RETURN }];
    await tracker.tick();
    await prisma.order.update({ where: { id: t.order.id }, data: { status: 'RETURNED', outcome: 'NOT_COLLECTED' } });
    expect(await t.fresh()).toMatchObject({ returnNumber: RETURN, returnArrivedAt: null });

    np.statuses = [{ Number: RETURN, StatusCode: '7', Status: 'Прибув у відділення', ActualDeliveryDate: npTime(later(-24 * 60)), WarehouseRecipient: 'Відділення №17: вул. Тестова, 1' }];
    await tracker.tick(later(30));
    expect(await t.fresh()).toMatchObject({ returnCode: 7, returnPlace: 'Відділення №17: вул. Тестова, 1', returnReceivedAt: null });
    expect((await t.fresh()).returnArrivedAt).not.toBeNull();
    expect(await t.list('returns')).toEqual([t.order.id]);
    expect((await t.summary()).returns.count).toBe(1);

    expect((await api().get('/api/auth/me').set(t.h).expect(200)).body.showReturns).toBe(true);
    expect((await api().patch('/api/auth/me').set(t.h).send({ showReturns: false }).expect(200)).body).toEqual({ splitChart: true, showReturns: false });
    expect((await api().get('/api/auth/me').set(t.h).expect(200)).body).toMatchObject({ showReturns: false, splitChart: true });

    np.statuses = [{ Number: RETURN, StatusCode: '9', Status: 'Відправлення отримано', ActualDeliveryDate: npTime(later(-24 * 60)), RecipientDateTime: npTime(new Date()) }];
    await tracker.tick(later(60));
    expect((await t.fresh()).returnReceivedAt).not.toBeNull();
    expect(await t.list('returns')).toEqual([]);
    expect(prom.pushed).toEqual([]);
  });

  it('a new waybill number forgets the money and the return of the old parcel', async () => {
    const t = await sent();
    np.statuses = [collected('10', transfer)];
    await tracker.tick();
    await prisma.order.update({ where: { id: t.order.id }, data: { trackingNumber: '20451616000003' } });
    np.statuses = [{ Number: '20451616000003', StatusCode: '5', Status: 'У дорозі' }];
    await tracker.tick();
    expect(await t.fresh()).toMatchObject({ parcelNumber: '20451616000003', codNumber: null, codAmount: null });
  });
});

describe('Many orders at once', () => {
  async function more(t: Awaited<ReturnType<typeof setup>>, branch: string | null) {
    const raw = promOrder({ id: ++seq, date_created: new Date().toISOString() });
    raw.delivery_provider_data = { provider: 'nova_poshta', type: 'W2W', sender_warehouse_id: null, recipient_warehouse_id: branch, declaration_number: null };
    raw.payment_option = { id: 1, name: 'Наложенный платеж' };
    raw.payment_data = null;
    prom.orders = [mapPromOrder(raw)];
    await app.get(SyncRunner).run(t.shopId, 'ORDERS', { manual: true });
    return prisma.order.findFirstOrThrow({ where: { shopId: t.shopId, externalId: String(seq) } });
  }

  it('makes the waybills it can, says why for the rest, and prints the stickers in one file', async () => {
    const t = await setup();
    const second = await more(t, BRANCH);
    const noBranch = await more(t, null);
    const done = await more(t, BRANCH);
    await prisma.order.update({ where: { id: done.id }, data: { trackingNumber: '20451699999999' } });

    const { body } = await api().post('/api/waybills').set(t.h).send({ orderIds: [t.order.id, second.id, noBranch.id, done.id] }).expect(200);
    expect(body.results).toEqual([
      { orderId: t.order.id, number: expect.stringMatching(/^\d{14}$/) },
      { orderId: second.id, number: expect.stringMatching(/^\d{14}$/) },
      { orderId: noBranch.id, error: 'Маркетплейс не дав відділення: виберіть його в замовленні' },
      { orderId: done.id, error: 'Уже є ТТН 20451699999999' },
    ]);
    expect(body.warnings).toEqual([expect.stringContaining('лишився тільки в CRM')]);
    const saves = np.of('InternetDocument.save');
    expect(saves).toHaveLength(2);
    expect(saves[0].props).toMatchObject({ Weight: '1', SeatsAmount: '1', BackwardDeliveryData: [expect.objectContaining({ RedeliveryString: String(Math.min(t.order.subtotal, t.order.total) / 100) })] });
    expect(prom.pushed).toEqual([]);

    const pdf = await api().post('/api/waybills/labels').set(t.h).send({ orderIds: [t.order.id, second.id, noBranch.id] }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['x-skipped']).toBe(encodeURIComponent(noBranch.number));
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(pdf.body as Buffer)).getPageCount()).toBe(2);

    await api().post('/api/waybills/labels').set(t.h).send({ orderIds: [noBranch.id] }).expect(400);
    await api().post('/api/waybills').set(t.h).send({ orderIds: [] }).expect(400);
  });

  it('another organization’s orders are not touched', async () => {
    const t = await setup();
    const other = auth((await registerOrg(app)).token);
    const { body } = await api().post('/api/waybills').set(other).send({ orderIds: [t.order.id] }).expect(200);
    expect(body.results[0].error).toBe('Order not found');
    expect(np.of('InternetDocument.save')).toHaveLength(0);
  });
});
