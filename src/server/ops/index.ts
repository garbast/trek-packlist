import type { Op } from '../http/ops';
import { closetOps } from './closetOps';
import { listOps } from './listOps';

/** Every op registered here becomes a `POST /<name>` route. */
export const ops: Op[] = [...closetOps, ...listOps];
