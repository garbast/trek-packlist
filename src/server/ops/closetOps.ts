import { z } from 'zod';
import {
  deleteCategory,
  deleteItem,
  ensureCloset,
  getCloset,
  getClosetSummary,
  listClosets,
  reorderCategories,
  saveCategory,
  saveItem,
  setArchived,
} from '../closet/closetService';
import { saveItemSchema } from '../closet/itemInput';
import { defineOp } from '../http/ops';

const id = z.string().min(1);
const name = z.string().trim().min(1).max(200);
const flag = z.union([z.boolean(), z.literal(0), z.literal(1)]).transform(Boolean);

export const closetOps = [
  defineOp('ensureCloset', z.object({}).optional(), (_input, oc) => ensureCloset(oc)),
  defineOp('listClosets', z.object({ totals: z.boolean().optional() }).optional(), (input, oc) => listClosets(oc, { totals: input?.totals })),
  defineOp(
    'getCloset',
    z.object({
      closetId: id,
      search: z.string().max(200).optional(),
      includeArchived: flag.optional(),
      // A category id or null (uncategorized) pages one group; absent returns every group's first page.
      categoryId: id.nullable().optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(500).default(200),
    }),
    (input, oc) => getCloset(oc, input),
  ),
  defineOp('getClosetSummary', z.object({ closetId: id }), (input, oc) => getClosetSummary(oc, input)),
  defineOp('saveCategory', z.object({ closetId: id, id: id.optional(), name }), (input, oc) =>
    saveCategory(oc, input),
  ),
  defineOp('reorderCategories', z.object({ closetId: id, orderedIds: z.array(id).max(100) }), (input, oc) =>
    reorderCategories(oc, input),
  ),
  defineOp('deleteCategory', z.object({ id }), (input, oc) => deleteCategory(oc, input)),
  defineOp('saveItem', saveItemSchema, (input, oc) => saveItem(oc, input)),
  defineOp('setArchived', z.object({ id, archived: flag }), (input, oc) => setArchived(oc, input)),
  defineOp('deleteItem', z.object({ id }), (input, oc) => deleteItem(oc, input)),
];
