import { describe, expect, it } from 'vitest';
import { formatMoney, parseDecimal, toCents } from '../../src/shared/money';

describe('parseDecimal', () => {
  it.each([
    ['12,5', 12.5],
    ['131.90', 131.9],
    ['131,90', 131.9],
    ['1,234', 1.234],
    ['  7 ', 7],
    ['0', 0],
    ['.5', 0.5],
  ])('parses %j as %j', (input, expected) => {
    expect(parseDecimal(input)).toBe(expected);
  });

  it.each(['1.234,5', '1,234.5', '1.2.3', '', '   ', '-1', '+1', 'abc', '12 g', '1 2', ',', '.'])(
    'rejects %j',
    (input) => {
      expect(parseDecimal(input)).toBeNull();
    },
  );
});

describe('toCents', () => {
  it('rounds amount x 100', () => {
    expect(toCents(131.9)).toBe(13190);
    expect(toCents(19.999)).toBe(2000);
    expect(toCents(0)).toBe(0);
  });
});

describe('formatMoney', () => {
  it('formats German euros', () => {
    const out = formatMoney(13100, 'EUR', 'de');
    expect(out).toContain('131,00');
    expect(out).toContain('€');
  });

  it('formats English dollars', () => {
    expect(formatMoney(13190, 'USD', 'en')).toMatch(/\$131\.90/);
  });
});
