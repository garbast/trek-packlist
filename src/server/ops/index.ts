import type { Op } from '../http/ops';
import { closetOps } from './closetOps';

/** Every op registered here becomes a `POST /<name>` route. */
export const ops: Op[] = [...closetOps];
