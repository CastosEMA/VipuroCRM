import { toMinor } from './money.js';
import { normalizePhone } from './phone.js';

describe('toMinor', () => {
  it.each([
    ['1299.50', 129950],
    ['1 299,50 грн', 129950],
    ['0.1', 10],
    ['0.105', 11],
    ['12', 1200],
    [19.99, 1999],
    [0.1 + 0.2, 30],
    ['', 0],
    [null, 0],
    ['-5.5', -550],
  ])('%s -> %s', (input, expected) => {
    expect(toMinor(input as string | number | null)).toBe(expected);
  });
});

describe('normalizePhone', () => {
  it.each([
    ['+38 (067) 123-45-67', '380671234567'],
    ['0671234567', '380671234567'],
    ['671234567', '380671234567'],
    ['80671234567', '380671234567'],
    ['380671234567', '380671234567'],
    ['abc', null],
    ['123', null],
    [null, null],
  ])('%s -> %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
});
