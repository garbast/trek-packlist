import { z } from 'zod';
import {
  deleteCategory,
  deleteItem,
  ensureCloset,
  getCloset,
  listClosets,
  reorderCategories,
  saveCategory,
  saveItem,
  setArchived,
} from '../closet/closetService';
import { defineOp } from '../http/ops';

const id = z.string().min(1);
const name = z.string().trim().min(1).max(200);
const flag = z.union([z.boolean(), z.literal(0), z.literal(1)]).transform(Boolean);

const weight = z.object({
  value: z.number().finite().min(0),
  unit: z.enum(['g', 'kg', 'oz', 'lb']),
});
const price = z.object({
  amount: z.number().finite().min(0).lt(1e9),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

const toGrams = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 } as const;

export const closetOps = [
  defineOp('ensureCloset', z.object({}).optional(), (_input, oc) => ensureCloset(oc)),
  defineOp('listClosets', z.object({}).optional(), (_input, oc) => listClosets(oc)),
  defineOp(
    'getCloset',
    z.object({
      closetId: id,
      search: z.string().max(200).optional(),
      includeArchived: flag.optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(500).default(200),
    }),
    (input, oc) => getCloset(oc, input),
  ),
  defineOp('saveCategory', z.object({ closetId: id, id: id.optional(), name }), (input, oc) =>
    saveCategory(oc, input),
  ),
  defineOp('reorderCategories', z.object({ closetId: id, orderedIds: z.array(id).max(100) }), (input, oc) =>
    reorderCategories(oc, input),
  ),
  defineOp('deleteCategory', z.object({ id }), (input, oc) => deleteCategory(oc, input)),
  defineOp(
    'saveItem',
    z
      .object({
        closetId: id,
        id: id.optional(),
        name,
        manufacturer: z.string().max(200).optional(),
        product: z.string().max(200).optional(),
        categoryId: id.nullable().optional(),
        weight,
        price: price.nullable().optional(),
        url: z.string().max(2000).optional(),
        description: z.string().max(10000).optional(),
      })
      .refine((v) => v.weight.value * toGrams[v.weight.unit] < 1e7, {
        path: ['weight', 'value'],
        message: 'weight too large',
      }),
    (input, oc) => saveItem(oc, input),
  ),
  defineOp('setArchived', z.object({ id, archived: flag }), (input, oc) => setArchived(oc, input)),
  defineOp('deleteItem', z.object({ id }), (input, oc) => deleteItem(oc, input)),
];
