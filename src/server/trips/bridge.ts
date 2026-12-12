import { createHash, timingSafeEqual } from 'node:crypto';
import type { PluginContext } from 'trek-plugin-sdk';
import { z } from 'zod';
import { Db } from '../db/sql';
import { AppError } from '../http/errors';
import type { OpContext } from '../http/ops';
import type { BridgeAuth, BridgeError, ExportApi } from '../../shared/types';
import { assignableLists, assignList, packView, setPacked, tripOverview } from './tripService';

class BridgeGuardError extends Error {
  constructor(
    readonly code: 'bridge_not_configured' | 'bridge_secret_mismatch',
    message: string,
  ) {
    super(message);
  }
}

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Verifies the shared secret and normalises the caller identity. Throws a `BridgeGuardError`. */
export function guard(ctx: PluginContext, args: unknown): BridgeAuth {
  const configured = ctx.config.bridgeSecret;
  if (typeof configured !== 'string' || configured === '') {
    throw new BridgeGuardError('bridge_not_configured', 'Bridge secret is not configured');
  }
  const a = (typeof args === 'object' && args !== null ? args : {}) as Record<string, unknown>;
  const secret = typeof a.secret === 'string' ? a.secret : '';
  if (!timingSafeEqual(digest(configured), digest(secret))) {
    throw new BridgeGuardError('bridge_secret_mismatch', 'Bridge secret mismatch');
  }
  const userId = z.number().int().positive().safeParse(a.userId);
  if (!userId.success) throw new AppError('bad_request', 'userId must be a positive integer');
  const currency = typeof a.currency === 'string' && /^[A-Z]{3}$/.test(a.currency) ? a.currency : 'EUR';
  return { secret, userId: userId.data, currency };
}

const id = z.number().int().positive();
const text = z.string().min(1);

function define<S extends z.ZodTypeAny, R>(
  schema: S,
  run: (oc: OpContext, args: z.output<S>) => Promise<R>,
): (args: unknown, ctx: PluginContext) => Promise<R | BridgeError> {
  return async (args, ctx) => {
    try {
      const auth = guard(ctx, args);
      const parsed = schema.safeParse(args);
      if (!parsed.success) {
        throw new AppError(
          'bad_request',
          parsed.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; '),
        );
      }
      const oc: OpContext = {
        ctx,
        db: await Db.from(ctx.db),
        actor: { userId: auth.userId, username: '', currency: auth.currency },
        now: Date.now,
      };
      return await run(oc, parsed.data);
    } catch (err) {
      if (err instanceof BridgeGuardError) return { error: err.code, message: err.message };
      if (err instanceof AppError) return { error: err.code === 'conflict' ? 'bad_request' : err.code, message: err.message };
      ctx.log.error(`bridge export failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
      return { error: 'bad_request', message: 'Internal error' };
    }
  };
}

const base = { secret: z.string(), userId: z.number(), currency: z.string().optional() };

export const bridgeExports = {
  tripOverview: define(z.object({ ...base, tripId: id }), (oc, a) => tripOverview(oc, a.tripId)),
  packView: define(z.object({ ...base, tripId: id, memberId: id }), (oc, a) => packView(oc, a.tripId, a.memberId)),
  assignableLists: define(z.object(base), (oc) => assignableLists(oc)),
  assignList: define(z.object({ ...base, tripId: id, listId: text }), (oc, a) =>
    assignList(oc, a.tripId, a.listId),
  ),
  setPacked: define(z.object({ ...base, tripId: id, itemId: text, packed: z.boolean() }), (oc, a) =>
    setPacked(oc, a.tripId, a.itemId, a.packed),
  ),
} satisfies { [K in keyof ExportApi]: (args: unknown, ctx: PluginContext) => Promise<unknown> };
