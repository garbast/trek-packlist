import { z } from 'zod';
import { defineOp } from '../http/ops';
import { createListSchema, entryRef, updateEntrySchema, updateListSchema } from '../lists/listInput';
import {
  addEntry,
  createList,
  duplicateList,
  myLists,
  removeEntry,
  updateEntry,
  updateList,
} from '../lists/listService';
import { getListView } from '../view/listView';

export const listOps = [
  defineOp('myLists', z.object({}).optional(), (_input, oc) => myLists(oc)),
  defineOp('createList', createListSchema, (input, oc) => createList(oc, input)),
  defineOp('updateList', updateListSchema, (input, oc) => updateList(oc, input)),
  defineOp('duplicateList', z.object({ id: z.string().min(1) }), (input, oc) => duplicateList(oc, input)),
  defineOp('addEntry', entryRef, (input, oc) => addEntry(oc, input)),
  defineOp('updateEntry', updateEntrySchema, (input, oc) => updateEntry(oc, input)),
  defineOp('removeEntry', entryRef, (input, oc) => removeEntry(oc, input)),
  defineOp('getListView', z.object({ listId: z.string().min(1) }), (input, oc) => getListView(oc, input)),
];
