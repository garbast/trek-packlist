import type { Op } from '../http/ops';
import { closetOps } from './closetOps';
import { importOps } from './importOps';
import { listOps } from './listOps';
import { sharingOps } from './sharingOps';

/** Every op registered here becomes a `POST /<name>` route. */
export const ops: Op[] = [...closetOps, ...importOps, ...listOps, ...sharingOps];
