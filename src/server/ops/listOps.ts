import { z } from 'zod';
import { defineOp } from '../http/ops';
import { addEntrySchema, createListSchema, entryRef, updateEntrySchema, updateListSchema } from '../lists/listInput';
import {
  addEntry,
  createList,
  deleteList,
  duplicateList,
  listUsage,
  myLists,
  removeEntry,
  updateEntry,
  updateList,
} from '../lists/listService';
import { getListView } from '../view/listView';

export const listOps = [
  defineOp('myLists', z.object({ totals: z.boolean().optional() }).optional(), (input, oc) => myLists(oc, { totals: input?.totals })),
  defineOp('createList', createListSchema, (input, oc) => createList(oc, input)),
  defineOp('updateList', updateListSchema, (input, oc) => updateList(oc, input)),
  defineOp('duplicateList', z.object({ id: z.string().min(1) }), (input, oc) => duplicateList(oc, input)),
  defineOp('addEntry', addEntrySchema, (input, oc) => addEntry(oc, input)),
  defineOp('updateEntry', updateEntrySchema, (input, oc) => updateEntry(oc, input)),
  defineOp('removeEntry', entryRef, (input, oc) => removeEntry(oc, input)),
  defineOp('listUsage', z.object({ listId: z.string().min(1) }), (input, oc) => listUsage(oc, input)),
  defineOp('deleteList', z.object({ listId: z.string().min(1) }), (input, oc) => deleteList(oc, input)),
  defineOp('getListView', z.object({ listId: z.string().min(1) }), (input, oc) => getListView(oc, input)),
];
