import Papa from 'papaparse';
import { parseDecimal, toCents } from './money';
import { parseUnit, toCentigrams } from './units';

export interface ImportRow {
  /** 1-based CSV data row number (header excluded). */
  line: number;
  name: string;
  category: string;
  description: string;
  quantity: number;
  weightCg: number;
  url: string;
  priceCents: number | null;
  worn: boolean;
}

export interface ImportError {
  line: number;
  message: string;
}

const REQUIRED = ['item name', 'category', 'desc', 'qty', 'weight', 'unit', 'url', 'price', 'worn', 'consumable'];
const MAX_NAME = 200;
const MAX_CATEGORY = 200;
const MAX_DESCRIPTION = 10_000;
const MAX_URL = 2000;
const MAX_QUANTITY = 1000;
const LIMIT_1E9 = 1e9;

const isHttpUrl = (value: string): boolean => {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

export function parseLighterPack(csv: string): { rows: ImportRow[]; errors: ImportError[] } {
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => header.trim().toLowerCase(),
  });
  const structural = parsed.errors.find((e) => e.type === 'Quotes' || e.type === 'Delimiter');
  if (structural) {
    return { rows: [], errors: [{ line: 0, message: `Malformed CSV: ${structural.message}` }] };
  }
  const missing = REQUIRED.filter((h) => !parsed.meta.fields?.includes(h));
  if (missing.length > 0) {
    return { rows: [], errors: [{ line: 0, message: `Missing columns: ${missing.join(', ')}` }] };
  }

  const rows: ImportRow[] = [];
  const errors: ImportError[] = [];
  const malformed = new Set<number>();
  for (const e of parsed.errors) {
    if (e.type !== 'FieldMismatch' || e.row === undefined) continue;
    malformed.add(e.row);
    errors.push({ line: e.row + 1, message: `Row has the wrong number of fields (${e.code})` });
  }
  parsed.data.forEach((record, index) => {
    const line = index + 1;
    if (malformed.has(index)) return;
    const field = (key: string): string => (record[key] ?? '').trim();
    const fail = (message: string) => errors.push({ line, message });

    const name = field('item name');
    const category = field('category');
    const description = (record.desc ?? '').trim();
    if (name === '') return fail('Item name is empty');
    if (name.length > MAX_NAME) return fail(`Item name is longer than ${MAX_NAME} characters`);
    if (category.length > MAX_CATEGORY) return fail(`Category is longer than ${MAX_CATEGORY} characters`);
    if (description.length > MAX_DESCRIPTION) return fail(`Description is longer than ${MAX_DESCRIPTION} characters`);

    let quantity = 1;
    if (field('qty') !== '') {
      const qty = parseDecimal(field('qty'));
      if (qty === null || !Number.isInteger(qty) || qty > MAX_QUANTITY) return fail(`Invalid quantity "${field('qty')}"`);
      quantity = Math.max(1, qty);
    }

    let weightCg = 0;
    if (field('weight') !== '') {
      const weight = parseDecimal(field('weight'));
      if (weight === null) return fail(`Invalid weight "${field('weight')}"`);
      const unit = parseUnit(field('unit'));
      if (unit === null) return fail(`Unknown unit "${field('unit')}"`);
      weightCg = toCentigrams(weight, unit);
      if (weightCg >= LIMIT_1E9) return fail('Weight is too large');
    } else if (parseUnit(field('unit')) === null) {
      return fail(`Unknown unit "${field('unit')}"`);
    }

    let priceCents: number | null = null;
    if (field('price') !== '') {
      const price = parseDecimal(field('price'));
      if (price === null) return fail(`Invalid price "${field('price')}"`);
      priceCents = toCents(price);
      if (priceCents >= LIMIT_1E9) return fail('Price is too large');
    }

    let url = field('url');
    if (url !== '' && (url.length > MAX_URL || !isHttpUrl(url))) {
      errors.push({ line, message: 'URL dropped: not a valid http(s) URL' });
      url = '';
    }

    const wornRaw = field('worn').toLowerCase();
    rows.push({
      line,
      name,
      category,
      description,
      quantity,
      weightCg,
      url,
      priceCents,
      worn: wornRaw !== '' && wornRaw !== '0' && wornRaw !== 'false',
    });
  });
  return { rows, errors };
}
