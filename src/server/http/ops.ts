import type { PluginContext, PluginRequest, PluginResponse, PluginRoute } from 'trek-plugin-sdk';
import { z } from 'zod';
import { actorFrom, rememberUser, type Actor } from '../actor';
import { Db } from '../db/sql';
import { AppError, STATUS } from './errors';

export interface OpContext {
  ctx: PluginContext;
  db: Db;
  actor: Actor;
  now: () => number;
}

export interface Op {
  name: string;
  run(req: PluginRequest, ctx: PluginContext, db: Db, now: () => number): Promise<unknown>;
}

export function defineOp<S extends z.ZodTypeAny, R>(
  name: string,
  input: S,
  run: (input: z.infer<S>, oc: OpContext) => Promise<R>,
): Op {
  return {
    name,
    async run(req, ctx, db, now) {
      const body = (req.body ?? {}) as { currency?: string; input?: unknown };
      const actor = actorFrom(req, typeof body === 'object' ? body : {});
      const parsed = input.safeParse(body.input);
      if (!parsed.success) {
        const message = parsed.error.issues
          .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
          .join('; ');
        throw new AppError('bad_request', message);
      }
      await rememberUser(db, { id: actor.userId, username: actor.username }, now());
      return run(parsed.data, { ctx, db, actor, now });
    },
  };
}

const json = (status: number, payload: unknown): PluginResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(payload),
});

export function toRoutes(
  ops: Op[],
  getDb: (ctx: PluginContext) => Promise<Db> = (ctx) => Db.from(ctx.db),
  now: () => number = Date.now,
): PluginRoute[] {
  return ops.map((op) => ({
    method: 'POST',
    path: `/${op.name}`,
    auth: true,
    async handler(req, ctx) {
      try {
        const data = await op.run(req, ctx, await getDb(ctx), now);
        return json(200, { data });
      } catch (err) {
        if (err instanceof AppError) return json(STATUS[err.code], { error: err.code, message: err.message });
        ctx.log.error(`op ${op.name} failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
        return json(500, { error: 'internal', message: 'Internal error' });
      }
    },
  }));
}
