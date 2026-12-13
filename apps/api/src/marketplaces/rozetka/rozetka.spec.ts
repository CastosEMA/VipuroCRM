import { MarketplaceAuthError } from '../marketplace.types.js';
import { RozetkaAdapter } from './rozetka.adapter.js';
import { mapRozetkaChat, mapRozetkaGoods, mapRozetkaOrder, mapRozetkaStatus } from './rozetka.mapper.js';
import type { RozetkaChat, RozetkaGoods, RozetkaOrder } from './rozetka.types.js';

const creds = { apiToken: 'r'.repeat(40) };

export const rozetkaOrder = (over: Partial<RozetkaOrder> = {}): RozetkaOrder => ({
  id: 181667632,
  created: '2026-12-01 10:15:00',
  changed: '2026-12-01 10:20:00',
  amount: '640.00',
  amount_with_discount: '600.00',
  cost: '700.00',
  cost_with_discount: '660.00',
  status: 1,
  status_group: 1,
  comment: '',
  user_phone: '380689572356',
  user_title: { first_name: 'Василь', last_name: 'Василенко', second_name: null, full_name: 'Василенко Василь' },
  user: { id: 39919762, contact_fio: 'Василенко Василь' },
  ttn: '',
  delivery: { delivery_service_name: 'Нова Пошта', city: { name_ua: 'Київ' }, place_number: '12', cost: '60.00' },
  purchases: [
    { id: 1, item_id: 38221768, item_name: 'Чохол', price: '320.00', price_with_discount: '300.00', cost: '640.00', cost_with_discount: '600.00', quantity: 2, status: 1, item: { article: 'CASE-1', price_offer_id: '12106' } },
  ],
  items_photos: [{ id: 38221768, url: 'https://img/1.jpg' }],
  payment_type_name: 'Оплата під час отримання',
  status_payment: null,
  ...over,
});

const goods = (over: Partial<RozetkaGoods> = {}): RozetkaGoods => ({
  rz_item_id: 344560030, price_offer_id: '7372', item_id: 114053, name: 'Фильтр', name_ua: 'Фільтр', url: 'https://rozetka.com.ua/344560030/p344560030', article: '2348400',
  price: 450, commission_percent: 15, photo_preview: ['http://localhost/no-image.svg'], rz_sell_status: 3, available: 1, upload_status_title: 'Активний', stock_quantity: 4, ...over,
});

/** Records requests and answers each with the next canned body. */
function adapterWith(...responses: unknown[]) {
  const calls: { method: string; url: URL; body: any; headers: Record<string, string> }[] = [];
  const adapter = new RozetkaAdapter();
  adapter.httpOptions = {
    maxRetries: 0,
    fetchImpl: (async (url: URL, init: RequestInit) => {
      calls.push({ method: init.method!, url, body: init.body ? JSON.parse(init.body as string) : undefined, headers: init.headers as Record<string, string> });
      const next = responses.shift() ?? { success: true, content: {} };
      return new Response(JSON.stringify(next));
    }) as typeof fetch,
  };
  return { adapter, calls };
}
const ok = (content: unknown) => ({ success: true, content });
const collect = async <T>(it: AsyncIterable<T>) => {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
};

describe('Rozetka mapper', () => {
  it('maps an order to the unified shape', () => {
    const o = mapRozetkaOrder(rozetkaOrder());
    expect(o).toMatchObject({
      externalId: '181667632', number: 'R-181667632', status: 'NEW', externalStatus: '1', paymentStatus: 'UNPAID',
      subtotal: 60000, deliveryCost: 6000, total: 66000, trackingNumber: null, deliveryProvider: 'nova_poshta', deliveryAddress: 'Київ, відділення №12',
      customer: { name: 'Василенко Василь', phone: '380689572356', note: null },
    });
    expect(o.items).toEqual([{ externalId: '38221768', sku: 'CASE-1', name: 'Чохол', imageUrl: 'https://img/1.jpg', quantity: 2, unitPrice: 30000, total: 60000 }]);
    // Kyiv winter time is UTC+2.
    expect(o.placedAt.toISOString()).toBe('2026-12-01T08:15:00.000Z');
  });

  it('tells how the order ended for the buyer and takes the Rozetka rating', () => {
    const outcome = (status: number) => mapRozetkaOrder(rozetkaOrder({ status })).outcome;
    expect([6, 12, 45].map(outcome)).toEqual(['RECEIVED', 'NOT_COLLECTED', 'BUYER_CANCELED']);
    expect([1, 18, 42, 44, 49].map(outcome)).toEqual([null, null, null, null, null]); // new, unreachable, out of stock, "fake", re-order
    expect([3, null, 7].map((user_rating) => mapRozetkaOrder(rozetkaOrder({ user_rating })).buyerRating)).toEqual([3, null, null]);
  });

  it('drops returned lines but never empties the order', () => {
    const [line] = rozetkaOrder().purchases!;
    expect(mapRozetkaOrder(rozetkaOrder({ purchases: [line!, { ...line!, id: 2, item_id: 5, status: 2 }] })).items).toHaveLength(1);
    expect(mapRozetkaOrder(rozetkaOrder({ purchases: [{ ...line!, status: 2 }] })).items).toHaveLength(1);
  });

  it.each([[1, 1, 'NEW'], [26, 1, 'CONFIRMED'], [4, 1, 'SHIPPED'], [5, 1, 'DELIVERED'], [6, 2, 'COMPLETED'], [42, 3, 'CANCELED'], [12, 3, 'RETURNED'], [999, 3, 'CANCELED'], [999, 2, 'COMPLETED']] as const)(
    'status %i (group %i) -> %s',
    (id, group, unified) => expect(mapRozetkaStatus(id, group)).toBe(unified),
  );

  it('maps goods: hryvnias to kopiyky, commission, availability', () => {
    expect(mapRozetkaGoods(goods())).toMatchObject({ externalId: '344560030', externalSku: '2348400', title: 'Фільтр', price: 45000, quantity: 4, commissionBp: 1500, status: 'ACTIVE', imageUrl: null });
    expect(mapRozetkaGoods(goods({ available: 0 }))?.status).toBe('OUT_OF_STOCK');
    expect(mapRozetkaGoods(goods({ rz_sell_status: 8 }))?.status).toBe('HIDDEN');
    expect(mapRozetkaGoods(goods({ commission_percent: null }))?.commissionBp).toBeNull();
    expect(mapRozetkaGoods(goods({ rz_item_id: null }))).toBeNull();
  });

  it('keeps both languages, real photos and locked fields', () => {
    const l = mapRozetkaGoods(
      goods({ name_ru: 'Фильтр', description: '<p>Ру</p>', description_ua: '<p>Укр</p>', photo: ['https://content.rozetka.com.ua/1.jpg', 'http://localhost/x.svg'], rz_group_id: 77, rz_category: { id: 4626, title: 'Носки', title_ua: 'Шкарпетки' }, price_category: { title: 'Мої шкарпетки', title_ua: null }, non_editable_fields: ['name'] }),
    )!;
    expect(l.variantGroup).toBe('77');
    expect(l.content).toEqual({
      titleUk: 'Фільтр', titleRu: 'Фильтр', descriptionUk: '<p>Укр</p>', descriptionRu: '<p>Ру</p>', keywords: null, category: 'Шкарпетки', categoryId: '4626', ownCategory: 'Мої шкарпетки', images: ['https://content.rozetka.com.ua/1.jpg'], lockedFields: ['name'],
    });
  });

  it('tells buyer, seller and automatic chat messages apart', () => {
    const chat: RozetkaChat = {
      id: 205506, created: '2026-12-01 10:00:00', updated: '2026-12-01 11:00:00', subject: 'Питання', user_id: 42, user_fio: 'Людмила Гром', order_id: 1, item_id: null, read_market: '2026-12-01 10:30:00.298054',
      messages: [
        { chat_id: 205506, body: 'Відповідь', created: '2026-12-01 10:45:00', sender: 2, seller: { fio: 'Менеджер' } },
        { chat_id: 205506, body: 'Надійшло замовлення<br><br>№ 1', created: '2026-12-01 10:00:00', sender: 0 },
        { chat_id: 205506, body: 'Є в наявності?', created: '2026-12-01 10:20:00', sender: 3 },
        { chat_id: 205506, body: 'Агов', created: '2026-12-01 11:00:00', sender: 3 },
      ],
    };
    const c = mapRozetkaChat(chat);
    expect(c).toMatchObject({ externalId: '205506', externalUserId: '42', title: 'Людмила Гром', archived: false });
    expect(c.messages.map((m) => [m.direction, m.kind, m.isRead])).toEqual([
      ['INBOUND', 'SYSTEM', true],
      ['INBOUND', 'TEXT', true],
      ['OUTBOUND', 'TEXT', true],
      ['INBOUND', 'TEXT', false],
    ]);
    expect(c.messages[0]!.body).toBe('Надійшло замовлення\n\n№ 1');
    expect(new Set(c.messages.map((m) => m.externalId)).size).toBe(4);
  });
});

describe('Rozetka adapter', () => {
  it('pages orders and stops at the cursor', async () => {
    const meta = { totalCount: 60, pageCount: 3, currentPage: 1, perPage: 20 };
    const { adapter, calls } = adapterWith(
      ok({ orders: [rozetkaOrder({ id: 3, changed: '2026-12-01 12:00:00' })], _meta: meta }),
      ok({ orders: [rozetkaOrder({ id: 2, changed: '2026-12-01 11:00:00' }), rozetkaOrder({ id: 1, changed: '2026-12-01 09:00:00' })], _meta: meta }),
    );
    const orders = await collect(adapter.fetchOrders(creds, { modifiedSince: new Date('2026-12-01T08:00:00Z') }));
    expect(orders.map((o) => o.externalId)).toEqual(['3', '2']);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.headers.Authorization).toBe(`Bearer ${creds.apiToken}`);
    expect(calls[0]!.url.searchParams.get('changed_from')).toBe('2026-12-01');
    expect(calls[0]!.url.searchParams.get('sort')).toBe('-changed');
  });

  it('asks for a period by the days orders were placed', async () => {
    const { adapter, calls } = adapterWith(ok({ orders: [rozetkaOrder({ id: 3, changed: '2026-05-01 12:00:00' })], _meta: { totalCount: 1, pageCount: 1, currentPage: 1, perPage: 20 } }));
    await collect(adapter.fetchOrders(creds, { placed: { from: new Date('2026-04-01T10:00:00Z'), to: new Date('2026-05-01T10:00:00Z') } }));
    expect(Object.fromEntries(calls[0]!.url.searchParams)).toMatchObject({ created_from: '2026-04-01', created_to: '2026-05-01' });
    expect(calls[0]!.url.searchParams.has('changed_from')).toBe(false);
  });

  it('recognises a rejected token although Rozetka answers HTTP 200', async () => {
    const { adapter } = adapterWith({ success: false, errors: { message: 'invalid_credentials', code: 5401, description: 'Спроба неавторизованого доступу', details: null } });
    await expect(adapter.testConnection(creds)).rejects.toBeInstanceOf(MarketplaceAuthError);
  });

  it('confirms an order with the status Rozetka allows right now', async () => {
    const { adapter, calls } = adapterWith(ok(rozetkaOrder({ status_available: [{ child_id: 26 }, { child_id: 42 }] })), ok({}));
    await expect(adapter.pushOrderStatus(creds, '7', 'CONFIRMED', {})).resolves.toBe('26');
    expect(calls[1]).toMatchObject({ method: 'PUT', body: { status: 26 } });
  });

  it('refuses to ship without a tracking number and sends it when present', async () => {
    const ready = ok(rozetkaOrder({ status: 2, status_available: [{ child_id: 3 }] }));
    const a = adapterWith(ready);
    await expect(a.adapter.pushOrderStatus(creds, '7', 'SHIPPED', {})).rejects.toThrow(/ТТН/);
    expect(a.calls).toHaveLength(1);
    const b = adapterWith(ready, ok({}));
    await expect(b.adapter.pushOrderStatus(creds, '7', 'SHIPPED', { trackingNumber: '20450000000001' })).resolves.toBe('3');
    expect(b.calls[1]!.body).toEqual({ status: 3, ttn: '20450000000001' });
  });

  it('names the allowed cancel reasons when the chosen one is not accepted', async () => {
    const { adapter, calls } = adapterWith(ok(rozetkaOrder({ status_available: [{ child_id: 40 }] })));
    await expect(adapter.pushOrderStatus(creds, '7', 'CANCELED', { cancelReason: '42' })).rejects.toThrow(/Покупець передумав/);
    expect(calls).toHaveLength(1);
  });

  it('sends prices in whole hryvnias and isolates refused items', async () => {
    const { adapter, calls } = adapterWith({ success: false, errors: { '2': { reason: [{ id: 1, value: ['Ціна нижча за мінімальну'] }] } } }, { success: true, content: null });
    const res = await adapter.updateListings(creds, [{ externalId: '1', price: 45000, quantity: 3 }, { externalId: '2', price: 100 }]);
    expect(res).toEqual({ ok: ['1'], errors: { '2': 'Ціна нижча за мінімальну' } });
    expect(calls[0]!.body).toEqual({ isIgnoreCheck: false, items: [{ item_rz_id: 1, price: 450, stock_quantity: 3 }, { item_rz_id: 2, price: 1 }] });
    expect(calls[1]!.body.items).toHaveLength(1);
  });

  it('finds categories with their full path and tells sections from end categories', async () => {
    const parents = [{ id: 10, name: 'Одяг', parent_id: 0 }, { id: 20, name: 'Білизна', parent_id: 10 }];
    const { adapter, calls } = adapterWith(ok({ marketCategorys: [{ id: 30, name: 'Шкарпетки', parent_id: 20, parents: [...parents].reverse(), children: [] }, { id: 20, name: 'Білизна', parent_id: 10, parents: [parents[0]], children: [{ id: 30, name: 'Шкарпетки', parent_id: 20 }] }] }));
    expect(await adapter.findCategories({ apiToken: 't' }, { name: 'шкарпетки' })).toEqual([
      { id: '30', name: 'Шкарпетки', path: ['Одяг', 'Білизна'], leaf: true },
      { id: '20', name: 'Білизна', path: ['Одяг'], leaf: false },
    ]);
    expect(calls[0]!.url.searchParams.get('name')).toBe('шкарпетки');
    expect(calls[0]!.url.searchParams.get('expand')).toBe('parents,children');
  });

  it('reads characteristics of every type and drops empty ones', async () => {
    const params = [
      { id: 1, title: 'Розмір', value: [{ id: 5, value: '39' }, { id: 6, value: '42' }], unit: '' },
      { id: 2, title: 'Вага', value: 1.3, unit: 'кг' },
      { id: 3, title: 'Новинка', value: false },
      { id: 4, title: 'Матеріал', value: 'Хлопок', value_ua: 'Бавовна' },
      { id: 5, title: 'Порожня', value: null },
    ];
    const { adapter, calls } = adapterWith(ok({ item: [{ params }] }), ok({ item: { params: [] } }));
    const creds = { apiToken: 't' };
    expect(await adapter.fetchListingAttributes(creds, '344')).toEqual([
      { id: '1', title: 'Розмір', value: '39, 42', unit: null },
      { id: '2', title: 'Вага', value: '1.3', unit: 'кг' },
      { id: '3', title: 'Новинка', value: 'ні', unit: null },
      { id: '4', title: 'Матеріал', value: 'Бавовна', unit: null },
    ]);
    expect(calls[0]!.url.searchParams.get('rz_item_id')).toBe('344');
    expect(await adapter.fetchListingAttributes(creds, '344')).toEqual([]);
  });

  it('reads chats through search, which does not mark them as read', async () => {
    const { adapter, calls } = adapterWith(ok({ chats: [] }), ok({ chats: [] }));
    await collect(adapter.fetchConversations(creds, { since: new Date('2026-12-01T08:00:00Z') }));
    expect(calls.map((c) => [c.url.pathname, c.url.searchParams.get('msgType')])).toEqual([['/messages/search', 'orders'], ['/messages/search', 'items']]);
  });
});
