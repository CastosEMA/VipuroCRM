import { PromAdapter } from './prom.adapter.js';
import { formatPromQueryDate, mapPromMessage, mapPromOrder, mapPromProduct, parsePromDate } from './prom.mapper.js';
import type { PromOrder, PromProduct } from './prom.types.js';

export const promOrder = (over: Partial<PromOrder> = {}): PromOrder => ({
  id: 1001,
  date_created: '2026-07-01T12:00:00+03:00',
  client_first_name: 'Іван',
  client_second_name: null,
  client_last_name: 'Петренко',
  client_id: 55,
  client_notes: 'Зателефонуйте',
  products: [
    { id: 777, external_id: 'SKU-1', image: null, quantity: 2, price: '150.50', url: null, name: 'Чохол', total_price: '301.00', measure_unit: 'шт.', sku: 'SKU-1' },
  ],
  phone: '+380671234567',
  email: 'ivan@example.com',
  price: '351,00 грн',
  delivery_option: { id: 1, name: 'Нова Пошта' },
  delivery_provider_data: { provider: 'nova_poshta', type: 'W2W', sender_warehouse_id: null, recipient_warehouse_id: '1', declaration_number: '' },
  delivery_address: 'Київ, відділення 1',
  delivery_cost: 50,
  payment_option: { id: 2, name: 'Пром-оплата' },
  payment_data: { type: 'evopay', status: 'paid', status_modified: '2026-07-01T12:05:00' },
  status: 'pending',
  cpa_commission: { amount: '10.50', is_refunded: false },
  ...over,
});

describe('Prom mapper', () => {
  it('tells how the order ended for the buyer', () => {
    const delivery = (unified_status: string) => ({ ...promOrder().delivery_provider_data!, unified_status });
    const outcome = (over: Partial<PromOrder>) => mapPromOrder(promOrder(over)).outcome;
    expect(outcome({})).toBeNull();
    expect(outcome({ status: 'delivered' })).toBe('RECEIVED');
    expect(outcome({ status: 'received', delivery_provider_data: delivery('delivered_cash_cruise') })).toBe('RECEIVED');
    expect(outcome({ status: 'received', delivery_provider_data: delivery('rejected') })).toBe('NOT_COLLECTED');
    expect(outcome({ status: 'canceled', cancellation: { title: 'Товар не потрібен', initiator: 'user' } })).toBe('BUYER_CANCELED');
    // Not the buyer's fault.
    expect(outcome({ status: 'canceled', cancellation: { title: 'Замовлення-дублікат', initiator: 'company' } })).toBeNull();
    expect(outcome({ status: 'canceled', cancellation: { title: 'Помилка при оплаті', initiator: 'user' } })).toBeNull();
  });

  it('maps an order to the unified shape', () => {
    const o = mapPromOrder(promOrder());
    expect(o).toMatchObject({
      externalId: '1001',
      number: 'P-1001',
      status: 'NEW',
      externalStatus: 'pending',
      paymentStatus: 'PAID',
      subtotal: 30100,
      total: 35100,
      deliveryCost: 5000,
      commission: 1050,
      trackingNumber: null,
      customer: { name: 'Петренко Іван', phone: '+380671234567', email: 'ivan@example.com', note: 'Зателефонуйте' },
    });
    expect(o.items[0]).toMatchObject({ externalId: '777', sku: 'SKU-1', quantity: 2, unitPrice: 15050, total: 30100 });
    expect(o.placedAt.toISOString()).toBe('2026-07-01T09:00:00.000Z');
  });

  it.each([
    ['pending', 'NEW'],
    ['received', 'CONFIRMED'],
    ['paid', 'PAID'],
    ['delivered', 'COMPLETED'],
    ['canceled', 'CANCELED'],
    ['some_custom_status', 'NEW'],
  ])('status %s -> %s', (prom, unified) => {
    expect(mapPromOrder(promOrder({ status: prom })).status).toBe(unified);
  });

  it('ignores refunded commission', () => {
    expect(mapPromOrder(promOrder({ cpa_commission: { amount: '10', is_refunded: true } })).commission).toBe(0);
  });

  it('treats zone-less order dates as Kyiv time (DST aware)', () => {
    expect(parsePromDate('2026-07-01T12:00:00')?.toISOString()).toBe('2026-07-01T09:00:00.000Z'); // UTC+3 summer
    expect(parsePromDate('2026-01-15T12:00:00')?.toISOString()).toBe('2026-01-15T10:00:00.000Z'); // UTC+2 winter
    expect(parsePromDate('2026-01-15T12:00:00', 'utc')?.toISOString()).toBe('2026-01-15T12:00:00.000Z');
  });

  it('formats query dates without the old minutes/month bug', () => {
    const d = new Date('2026-03-05T07:08:09Z');
    expect(formatPromQueryDate(d, 'utc')).toBe('2026-03-05T07:08:09');
    expect(formatPromQueryDate(d, 'kyiv')).toBe('2026-03-05T09:08:09');
  });

  it('maps chat messages', () => {
    const m = mapPromMessage({
      id: 5, room_id: '1', room_ident: 'r1', body: 'Є в наявності?', date_sent: '2026-07-01T10:00:00', type: 'message', status: 'new',
      context_item_id: null, context_item_image_url: null, context_item_type: null, attachments: null,
      user_name: 'Олена', user_ident: 'u1', user_phone: null, buyer_client_id: 9, is_sender: false,
    });
    expect(m).toMatchObject({ externalId: '5', direction: 'INBOUND', kind: 'TEXT', isRead: false, authorName: 'Олена' });
    expect(m.sentAt.toISOString()).toBe('2026-07-01T10:00:00.000Z');
  });

  it('maps texts, photos and the variant group of a product', () => {
    const base: PromProduct = { id: 5, external_id: null, name: 'Носки', sku: 'S', presence: 'available', in_stock: true, price: 1, currency: 'UAH', main_image: 'https://images.prom.ua/1.jpg', status: 'on_display', quantity_in_stock: 1 };
    const full = mapPromProduct({
      ...base, name_multilang: { uk: 'Шкарпетки', ru: 'Носки' }, description: 'Ру', description_multilang: { uk: 'Укр', ru: 'Ру' }, keywords: 'шкарпетки, носки',
      images: [{ url: 'https://images.prom.ua/1.jpg' }, { url: 'https://images.prom.ua/2.jpg' }], variation_group_id: 321, category: { id: 1, caption: 'Шкарпетки' }, group: { id: 9, name: 'Зимові шкарпетки' },
    });
    expect(full.variantGroup).toBe('321');
    expect(full.content).toEqual({
      titleUk: 'Шкарпетки', titleRu: 'Носки', descriptionUk: 'Укр', descriptionRu: 'Ру', keywords: 'шкарпетки, носки', category: 'Шкарпетки', categoryId: '1', ownCategory: 'Зимові шкарпетки', images: ['https://images.prom.ua/1.jpg', 'https://images.prom.ua/2.jpg'], lockedFields: [],
    });
    // Only a Russian text exists: do not pass it off as Ukrainian.
    expect(mapPromProduct({ ...base, name_multilang: { uk: null, ru: 'Носки' } }).content).toMatchObject({ titleUk: null, titleRu: 'Носки' });
    expect(mapPromProduct(base).content).toMatchObject({ titleUk: 'Носки', titleRu: null });
  });

  it('maps product visibility to listing status', () => {
    const base = { id: 1, external_id: null, name: 'X', sku: 'A', presence: 'available' as const, in_stock: true, price: 99.9, currency: 'UAH', main_image: null, quantity_in_stock: 3 };
    expect(mapPromProduct({ ...base, status: 'on_display' }).status).toBe('ACTIVE');
    expect(mapPromProduct({ ...base, status: 'on_display', presence: 'not_available', in_stock: false }).status).toBe('OUT_OF_STOCK');
    expect(mapPromProduct({ ...base, status: 'draft' }).status).toBe('HIDDEN');
    expect(mapPromProduct({ ...base, status: 'approval_pending' }).status).toBe('MODERATION');
    expect(mapPromProduct({ ...base, status: 'on_display' }).price).toBe(9990);
  });
});

describe('PromAdapter transport', () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it('paginates orders with last_id until a short page', async () => {
    const adapter = new PromAdapter();
    const page1 = Array.from({ length: 100 }, (_, i) => promOrder({ id: 500 - i }));
    const page2 = [promOrder({ id: 300 })];
    const fetchImpl = vi.fn().mockResolvedValueOnce(json({ orders: page1 })).mockResolvedValueOnce(json({ orders: page2 }));
    adapter.httpOptions = { fetchImpl, sleep: async () => {} };
    const ids: string[] = [];
    for await (const o of adapter.fetchOrders({ apiToken: 't'.repeat(30) }, { modifiedSince: new Date('2026-07-01T00:00:00Z') })) ids.push(o.externalId);
    expect(ids).toHaveLength(101);
    const second = new URL(String(fetchImpl.mock.calls[1]![0]));
    expect(second.searchParams.get('last_id')).toBe('400');
    expect(second.searchParams.get('last_modified_from')).toBe('2026-07-01T03:00:00');
    expect(fetchImpl.mock.calls[0]![1].headers.Authorization).toBe(`Bearer ${'t'.repeat(30)}`);
  });

  it('treats HTTP-200 token errors as auth errors', async () => {
    const adapter = new PromAdapter();
    adapter.httpOptions = { fetchImpl: vi.fn().mockResolvedValue(json({ error: 'Invalid token' })), sleep: async () => {} };
    await expect(adapter.testConnection({ apiToken: 'x'.repeat(30) })).rejects.toThrow(/Invalid token/);
  });

  it('pushes cancel with a reason and verifies processed ids', async () => {
    const adapter = new PromAdapter();
    const fetchImpl = vi.fn().mockResolvedValue(json({ processed_ids: [1001] }));
    adapter.httpOptions = { fetchImpl, sleep: async () => {} };
    await expect(adapter.pushOrderStatus({ apiToken: 'x'.repeat(30) }, '1001', 'CANCELED', { cancelReason: 'not_available' })).resolves.toBe('canceled');
    expect(JSON.parse(fetchImpl.mock.calls[0]![1].body)).toEqual({ status: 'canceled', ids: [1001], cancellation_reason: 'not_available' });
  });

  it('keeps SHIPPED as a CRM-only status (no API call)', async () => {
    const adapter = new PromAdapter();
    const fetchImpl = vi.fn();
    adapter.httpOptions = { fetchImpl, sleep: async () => {} };
    await expect(adapter.pushOrderStatus({ apiToken: 'x'.repeat(30) }, '1', 'SHIPPED', {})).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('fails when Prom does not process the id', async () => {
    const adapter = new PromAdapter();
    adapter.httpOptions = { fetchImpl: vi.fn().mockResolvedValue(json({ processed_ids: [], warning_message: 'nope' })), sleep: async () => {} };
    await expect(adapter.pushOrderStatus({ apiToken: 'x'.repeat(30) }, '1', 'CONFIRMED', {})).rejects.toThrow(/nope/);
  });
});
