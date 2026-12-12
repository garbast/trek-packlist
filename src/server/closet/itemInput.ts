import { z } from 'zod';
import { toCentigrams } from '../../shared/units';

const id = z.string().min(1);

const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    if (value === '') return true;
    try {
      const { protocol } = new URL(value);
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }, 'url must be a valid http(s) URL');

const weight = z
  .object({
    value: z.number().finite().min(0),
    unit: z.enum(['g', 'kg', 'oz', 'lb']),
  })
  .refine((w) => toCentigrams(w.value, w.unit) < 1e9, { path: ['value'], message: 'weight too large' });

const price = z.object({
  amount: z.number().finite().min(0).lt(1e7),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

/** The single source of truth for item field limits; used by the op and by `saveItem`. */
export const saveItemSchema = z.object({
  closetId: id,
  id: id.optional(),
  name: z.string().trim().min(1).max(200),
  manufacturer: z.string().max(200).optional(),
  product: z.string().max(200).optional(),
  categoryId: id.nullable().optional(),
  weight,
  price: price.nullable().optional(),
  url: httpUrl.optional(),
  description: z.string().max(10000).optional(),
});

export type SaveItemInput = z.input<typeof saveItemSchema>;
export type ParsedSaveItem = z.output<typeof saveItemSchema>;
