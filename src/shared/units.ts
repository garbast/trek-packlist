export { parseDecimal } from './money';

export type WeightUnit = 'g' | 'kg' | 'oz' | 'lb';

export const GRAMS_PER_OZ = 28.349523125;
export const GRAMS_PER_LB = 453.59237;

const GRAMS_PER_UNIT: Record<WeightUnit, number> = {
  g: 1,
  kg: 1000,
  oz: GRAMS_PER_OZ,
  lb: GRAMS_PER_LB,
};

export function toCentigrams(value: number, unit: WeightUnit): number {
  return Math.round(value * GRAMS_PER_UNIT[unit] * 100);
}

export function fromCentigrams(cg: number, unit: WeightUnit): number {
  return cg / 100 / GRAMS_PER_UNIT[unit];
}

const UNIT_ALIASES: Record<string, WeightUnit> = {
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
};

/** Empty input defaults to grams; unknown units yield null. */
export function parseUnit(raw: string): WeightUnit | null {
  const key = raw.trim().toLowerCase();
  if (key === '') return 'g';
  return Object.hasOwn(UNIT_ALIASES, key) ? (UNIT_ALIASES[key] ?? null) : null;
}

function numberFormat(locale: string, fractionDigits: { min: number; max: number }, grouping: boolean) {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: fractionDigits.min,
    maximumFractionDigits: fractionDigits.max,
    useGrouping: grouping,
  });
}

/**
 * Unit thresholds are checked on the value rounded to the displayed precision,
 * so 999.96 g renders as "1.00 kg" and 15.96 oz as "1 lb 0.0 oz".
 */
export function formatWeight(cg: number, system: 'metric' | 'imperial', locale: string): string {
  if (system === 'metric') {
    const gramTenths = Math.round(cg / 10);
    if (gramTenths < 10_000) {
      return `${numberFormat(locale, { min: 0, max: 1 }, false).format(gramTenths / 10)} g`;
    }
    return `${numberFormat(locale, { min: 2, max: 2 }, true).format(cg / 100_000)} kg`;
  }

  const ounceTenths = Math.round((cg / 100 / GRAMS_PER_OZ) * 10);
  const oz = numberFormat(locale, { min: 1, max: 1 }, false);
  if (ounceTenths < 160) {
    return `${oz.format(ounceTenths / 10)} oz`;
  }
  const pounds = Math.floor(ounceTenths / 160);
  const remainder = (ounceTenths - pounds * 160) / 10;
  return `${numberFormat(locale, { min: 0, max: 0 }, true).format(pounds)} lb ${oz.format(remainder)} oz`;
}

/** Upper bound (exclusive) for a stored weight, in centigrams. */
export const MAX_CG = 1e9;
