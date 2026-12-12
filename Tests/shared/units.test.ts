import { describe, expect, it } from 'vitest';
import {
  formatWeight,
  fromCentigrams,
  GRAMS_PER_LB,
  GRAMS_PER_OZ,
  parseDecimal,
  parseUnit,
  toCentigrams,
} from '../../src/shared/units';

describe('constants', () => {
  it('exports the conversion factors', () => {
    expect(GRAMS_PER_OZ).toBe(28.349523125);
    expect(GRAMS_PER_LB).toBe(453.59237);
  });
});

describe('parseDecimal (re-exported)', () => {
  it('handles German and English input', () => {
    expect(parseDecimal('12,5')).toBe(12.5);
    expect(parseDecimal('131.90')).toBe(131.9);
    expect(parseDecimal('1.234,5')).toBeNull();
    expect(parseDecimal('')).toBeNull();
  });
});

describe('toCentigrams / fromCentigrams', () => {
  it('converts to centigrams', () => {
    expect(toCentigrams(288, 'g')).toBe(28800);
    expect(toCentigrams(1.25, 'kg')).toBe(125000);
    expect(toCentigrams(10.2, 'oz')).toBe(28917);
    expect(toCentigrams(1, 'lb')).toBe(45359);
  });

  it('round-trips every 0.1 oz from 0.1 to 40.0', () => {
    for (let tenths = 1; tenths <= 400; tenths++) {
      const oz = tenths / 10;
      const back = fromCentigrams(toCentigrams(oz, 'oz'), 'oz');
      expect(Math.round(back * 10) / 10).toBe(oz);
    }
  });

  it('converts back to other units', () => {
    expect(fromCentigrams(28800, 'g')).toBe(288);
    expect(fromCentigrams(125000, 'kg')).toBe(1.25);
  });
});

describe('formatWeight', () => {
  it('formats metric grams', () => {
    expect(formatWeight(28800, 'metric', 'en')).toBe('288 g');
    expect(formatWeight(1250, 'metric', 'en')).toBe('12.5 g');
    expect(formatWeight(1250, 'metric', 'de')).toBe('12,5 g');
    expect(formatWeight(0, 'metric', 'en')).toBe('0 g');
  });

  it('formats metric kilograms with two decimals', () => {
    expect(formatWeight(125000, 'metric', 'de')).toBe('1,25 kg');
    expect(formatWeight(100000, 'metric', 'en')).toBe('1.00 kg');
  });

  it('applies the kg threshold after rounding (999.96 g)', () => {
    expect(formatWeight(99996, 'metric', 'en')).toBe('1.00 kg');
    expect(formatWeight(99949, 'metric', 'en')).toBe('999.5 g');
  });

  it('formats imperial ounces', () => {
    expect(formatWeight(28917, 'imperial', 'en')).toBe('10.2 oz');
    expect(formatWeight(28917, 'imperial', 'de')).toBe('10,2 oz');
  });

  it('formats imperial pounds and ounces', () => {
    expect(formatWeight(56699, 'imperial', 'en')).toBe('1 lb 4.0 oz');
  });

  it('rolls a remainder that rounds to 16.0 oz into the next pound', () => {
    // 2 lb minus 0.28 g: remainder 15.99 oz rounds to 16.0
    const cg = Math.round(32 * GRAMS_PER_OZ * 100) - 28;
    expect(formatWeight(cg, 'imperial', 'en')).toBe('2 lb 0.0 oz');
  });

  it('renders one pound as 1 lb 0.0 oz and rounds up into it from below', () => {
    expect(formatWeight(45359, 'imperial', 'en')).toBe('1 lb 0.0 oz');
    const cg = Math.round(15.96 * GRAMS_PER_OZ * 100);
    expect(formatWeight(cg, 'imperial', 'en')).toBe('1 lb 0.0 oz');
  });
});

describe('parseUnit', () => {
  it.each([
    ['Ounce', 'oz'],
    ['OZ', 'oz'],
    ['ounces', 'oz'],
    ['g', 'g'],
    ['Grams', 'g'],
    ['kilogram', 'kg'],
    ['KG', 'kg'],
    ['lbs', 'lb'],
    ['Pound', 'lb'],
    ['', 'g'],
    ['  ', 'g'],
  ])('maps %j to %j', (raw, unit) => {
    expect(parseUnit(raw)).toBe(unit);
  });

  it('rejects unknown units', () => {
    expect(parseUnit('stone')).toBeNull();
  });
});
