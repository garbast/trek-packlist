const DECIMAL = /^(?:\d+[.,]?\d*|[.,]\d+)$/;

/**
 * Parses a non-negative decimal typed with `,` or `.` as the single decimal
 * separator ("12,5" and "12.5" are both 12.5). Signs, thousands separators
 * (two or more separators) and any other characters yield null.
 */
export function parseDecimal(input: string): number | null {
  const trimmed = input.trim();
  if (!DECIMAL.test(trimmed)) return null;
  const value = Number(trimmed.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

export function formatMoney(cents: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}
