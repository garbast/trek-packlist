import { z } from 'zod';
import { defineOp } from '../http/ops';
import { closetIsEmpty, importIntoCloset, importIntoList } from '../import/importService';

// Row validation lives in the service so direct callers get the same limits.
const body = z.unknown();

export const importOps = [
  defineOp('importIntoCloset', body, (input, oc) => importIntoCloset(oc, input)),
  defineOp('importIntoList', body, (input, oc) => importIntoList(oc, input)),
  defineOp('closetIsEmpty', z.object({}).optional(), (_input, oc) => closetIsEmpty(oc)),
];
