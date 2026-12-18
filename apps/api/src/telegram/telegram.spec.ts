import { chatText, hryvnia, isQuiet, largerPhoto, newOrderText } from './telegram.format.js';

const order = { number: 'P-1', total: 79800, customerName: 'Олена <b>', customerNote: null, shop: { name: 'Rozetka', marketplace: 'ROZETKA' as const }, items: [{ name: 'Чохол', quantity: 2 }] };

describe('Telegram texts', () => {
  it('writes an order, escaping what strangers typed', () => {
    const text = newOrderText(order, true);
    expect(text).toContain('P-1 · Rozetka\n');
    expect(text).toContain('Чохол × 2');
    expect(text).toContain('798 грн');
    expect(text).toContain('Олена &lt;b&gt;');
    expect(text).toContain('Може не забрати');
    expect(newOrderText(order, false)).not.toContain('Може не забрати');
  });

  it('stays within the 1024 characters of a photo caption', () => {
    const long = { ...order, number: '&'.repeat(20), customerName: 'ї'.repeat(500), customerNote: 'ї'.repeat(500), items: Array.from({ length: 30 }, () => ({ name: 'ї'.repeat(300), quantity: 3 })) };
    expect(newOrderText(long, true).length).toBeLessThan(1024);
    expect(newOrderText(long, true)).toContain('і ще 25');
  });

  it('formats the rest', () => {
    expect(hryvnia(12345)).toBe('123,45 грн');
    expect(chatText({ title: 'Іван', shop: order.shop, body: null, waitingMinutes: 130 })).toContain('чекає 2 год');
    expect(largerPhoto('https://content2.rozetka.com.ua/a_w100_h100.jpg')).toContain('_w100_h100');
    expect(isQuiet(new Date('2026-12-13T21:30:00Z'))).toBe(true); // 23:30 in Kyiv
    expect(isQuiet(new Date('2026-12-13T08:00:00Z'))).toBe(false);
  });
});
