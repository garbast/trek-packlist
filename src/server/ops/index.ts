import type { Op } from '../http/ops';

/** Every op registered here becomes a `POST /<name>` route. */
export const ops: Op[] = [];
