import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { PluginDefinition, PluginRequest } from 'trek-plugin-sdk';
import { sql } from '../../../src/server/db/sql';
import { AppError } from '../../../src/server/http/errors';
import { defineOp, toRoutes } from '../../../src/server/http/ops';
import { engines, makeHarness } from '../../Support/harness';

describe.each(engines())('$name engine', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup() {
    const ops = [
      defineOp('fail', z.object({ code: z.string() }), async ({ code }) => {
        throw new AppError(code as 'forbidden', `msg ${code}`);
      }),
      defineOp('echo', z.object({ n: z.number() }), async ({ n }, oc) => ({ n, actor: oc.actor, now: oc.now() })),
      defineOp('boom', z.object({}), async () => {
        throw new Error('secret db detail');
      }),
    ];
    const h = await makeHarness({ engine: name });
    closers.push(h.close);
    const def = { routes: toRoutes(ops, async () => h.db) } as PluginDefinition;
    const call = async (
      path: string,
      body: unknown,
      user: PluginRequest['user'] = { id: 5, username: 'eve', isAdmin: false },
    ) => {
      const res = await h.host.run(def).route({ method: 'POST', path }, { body, user });
      const raw = res.body as string;
      return { status: res.status, headers: res.headers, json: JSON.parse(raw), raw };
    };
    return { h, call };
  }

  it('maps AppError codes to statuses', async () => {
    const { call } = await setup();
    const expected = { forbidden: 403, not_found: 404, bad_request: 400, conflict: 409 };
    for (const [code, status] of Object.entries(expected)) {
      const r = await call('/fail', { input: { code } });
      expect(r.status).toBe(status);
      expect(r.json).toEqual({ error: code, message: `msg ${code}` });
      expect(r.headers?.['content-type']).toBe('application/json');
    }
  });

  it('returns data on success, passes the actor and remembers the user', async () => {
    const { call, h } = await setup();
    const r = await call('/echo', { currency: 'CHF', input: { n: 3 } });
    expect(r.status).toBe(200);
    expect(r.json.data.n).toBe(3);
    expect(r.json.data.actor).toEqual({ userId: 5, username: 'eve', currency: 'CHF' });
    expect(typeof r.json.data.now).toBe('number');
    const row = await h.db.one<{ username: string }>(sql`SELECT username FROM users WHERE user_id = ${5}`);
    expect(row?.username).toBe('eve');
  });

  it('defaults an invalid currency to EUR', async () => {
    const { call } = await setup();
    const r = await call('/echo', { currency: 'chf', input: { n: 1 } });
    expect(r.json.data.actor.currency).toBe('EUR');
  });

  it('rejects invalid input with 400 and zod issues in message', async () => {
    const { call } = await setup();
    const r = await call('/echo', { input: { n: 'x' } });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('bad_request');
    expect(r.json.message).toMatch(/^n: .+/);
    expect(r.json.message).not.toMatch(/\n/);
    expect(r.json.message).not.toMatch(/\bat \S+/);
    const missing = await call('/echo', null);
    expect(missing.status).toBe(400);
  });

  it('remembers the actor even when input validation fails', async () => {
    const { call, h } = await setup();
    const r = await call('/echo', { input: { n: 'x' } });
    expect(r.status).toBe(400);
    const row = await h.db.one<{ username: string }>(sql`SELECT username FROM users WHERE user_id = ${5}`);
    expect(row?.username).toBe('eve');
  });

  it('returns 500 without leaking the message', async () => {
    const { call, h } = await setup();
    const spy = vi.spyOn(h.ctx.log, 'error');
    const r = await call('/boom', { input: {} });
    expect(r.status).toBe(500);
    expect(r.raw).toBe(JSON.stringify({ error: 'internal', message: 'Internal error' }));
    expect(spy).toHaveBeenCalled();
  });

  it('returns 403 when the request has no user', async () => {
    const { call } = await setup();
    const r = await call('/echo', { input: { n: 1 } }, null);
    expect(r.status).toBe(403);
    expect(r.json.error).toBe('forbidden');
  });

  it('registers one authenticated POST route per op', () => {
    const routes = toRoutes([defineOp('a', z.object({}), async () => 1)], async () => {
      throw new Error('unused');
    });
    expect(routes.map((r) => [r.method, r.path, r.auth])).toEqual([['POST', '/a', true]]);
  });
});
