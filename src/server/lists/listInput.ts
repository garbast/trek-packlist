import { z } from 'zod';

const id = z.string().min(1);

export const MAX_QUANTITY = 1000;

export const listName = z.string().trim().min(1).max(200);
export const listDescription = z.string().max(2000);

export const createListSchema = z.object({ name: listName, description: listDescription.optional() });

export const updateListSchema = z.object({
  id,
  name: listName.optional(),
  description: listDescription.optional(),
});

export const entryRef = z.object({ listId: id, itemId: id });

/** The single source of truth for entry quantity limits; used by the op and by `updateEntry`. */
export const updateEntrySchema = entryRef
  .extend({
    quantity: z.number().int().min(1).max(MAX_QUANTITY).optional(),
    wornQuantity: z.number().int().min(0).max(MAX_QUANTITY).optional(),
  })
  .refine((e) => e.quantity === undefined || e.wornQuantity === undefined || e.wornQuantity <= e.quantity, {
    path: ['wornQuantity'],
    message: 'wornQuantity must not exceed quantity',
  });

export type CreateListInput = z.input<typeof createListSchema>;
export type UpdateListInput = z.input<typeof updateListSchema>;
export type EntryRef = z.input<typeof entryRef>;
export type UpdateEntryInput = z.input<typeof updateEntrySchema>;
