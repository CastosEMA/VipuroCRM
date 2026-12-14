import { NovaPoshtaApi } from './nova-poshta.api.js';
import { isCollected, isNpNumber, kyivDate, parseNpDate, paysOnDelivery, recipientOf } from './nova-poshta.rules.js';

describe('Nova Poshta rules', () => {
  it('reads every date format it answers with, in Kyiv time', () => {
    const at = '2026-12-14T08:24:31.000Z';
    expect(parseNpDate('2026-12-14 10:24:31')?.toISOString()).toBe(at);
    expect(parseNpDate('14.12.2026 10:24:31')?.toISOString()).toBe(at);
    expect(parseNpDate('10:24 14.12.2026')?.toISOString()).toBe('2026-12-14T08:24:00.000Z');
    for (const empty of ['', null, undefined, '0001-01-01 00:00:00']) expect(parseNpDate(empty)).toBeNull();
    expect(kyivDate(new Date('2026-12-14T22:30:00Z'))).toBe('15.12.2026');
  });

  it('counts only a parcel in the hands of the buyer as collected', () => {
    expect([9, 10, 11].every(isCollected)).toBe(true);
    // created, not found, on the way, at the branch, refused, returning
    expect([1, 2, 3, 4, 5, 6, 7, 8, 102, 103, 105, 111].some(isCollected)).toBe(false);
    expect(isNpNumber('20451616036948')).toBe(true);
    expect(isNpNumber('0503344556677')).toBe(false);
  });

  it('asks for money at the post office only when the buyer has not paid', () => {
    const pays = (paymentMethod: string | null, paymentStatus: 'UNPAID' | 'PAID' | 'PAID_OUT' = 'UNPAID') => paysOnDelivery({ paymentMethod, paymentStatus });
    for (const m of ['Наложенный платеж', 'Оплата під час отримання товару', 'Післяплата «Нова Пошта»']) expect(pays(m)).toBe(true);
    for (const m of ['Пром-оплата', 'Оплата на рахунок продавця', 'Передплата на картку продавця', null]) expect(pays(m)).toBe(false);
    expect(pays('Наложенный платеж', 'PAID')).toBe(false);
  });

  it('takes the recipient and the branch from what the marketplace sent', () => {
    const buyer = { customerName: 'Тестовий Покупець Іванович', customerPhone: '+380500000002' };
    const ref = '1496924b-b359-11e4-a77a-005056887b8d';
    expect(recipientOf({ ...buyer, raw: { delivery_provider_data: { recipient_warehouse_id: ref } } })).toEqual({ lastName: 'Тестовий', firstName: 'Покупець', middleName: 'Іванович', phone: '380500000002', warehouseRef: ref });
    // Somebody else collects it.
    expect(recipientOf({ ...buyer, raw: { delivery: { ref_id: ref, recipient_title: { last_name: 'Інша', first_name: 'Людина' }, recipient_phone: '0500000003' } } })).toMatchObject({ lastName: 'Інша', firstName: 'Людина', phone: '380500000003', warehouseRef: ref });
    expect(recipientOf({ ...buyer, raw: null }).warehouseRef).toBeNull();
  });
});

describe('Nova Poshta client', () => {
  afterEach(() => vi.unstubAllGlobals());
  const KEY = 'a'.repeat(32);

  it('never lets the key into an error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`failed https://x/${KEY}`)));
    const api = new NovaPoshtaApi();
    for (const run of [() => api.call(KEY, 'A', 'b'), () => api.label(KEY, '20450000000000')]) {
      const err = await run().then(() => null, (e: Error) => e);
      expect(err).toMatchObject({ refused: false });
      expect(`${err!.message}${err!.stack}${JSON.stringify(err)}`).not.toContain(KEY);
    }
  });

  it('tells a refusal from silence, and a page from a sticker', async () => {
    const api = new NovaPoshtaApi();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, errors: ['User is undefined'] }))));
    await expect(api.call(KEY, 'A', 'b')).rejects.toMatchObject({ refused: true, message: expect.stringContaining('ключ') });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>502</html>', { status: 502 })));
    await expect(api.call(KEY, 'A', 'b')).rejects.toMatchObject({ refused: false });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>login</html>')));
    await expect(api.label(KEY, '20450000000000')).rejects.toMatchObject({ refused: true });
  });
});
