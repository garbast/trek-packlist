import { afterEach, describe, expect, it } from 'vitest';
import type { PluginRequest } from 'trek-plugin-sdk';
import { actorFrom, displayNames, rememberUser } from '../../src/server/actor';
import { sql } from '../../src/server/db/sql';
import { AppError } from '../../src/server/http/errors';
import { engines, makeHarness } from '../Support/harness';

const req = (user: PluginRequest['user']): PluginRequest =>
  ({ method: 'POST', path: '/x', query: {}, body: null, headers: {}, user }) as PluginRequest;

describe('actorFrom', () => {
  it('builds the actor from the request user', () => {
    expect(actorFrom(req({ id: 7, username: 'ann', isAdmin: false }), { currency: 'USD' })).toEqual({
      userId: 7,
      username: 'ann',
      currency: 'USD',
    });
  });

  it('defaults an invalid currency to EUR', () => {
    const r = req({ id: 7, username: 'ann', isAdmin: false });
    for (const currency of ['usd', 'EURO', '', undefined]) {
      expect(actorFrom(r, { currency }).currency).toBe('EUR');
    }
  });

  it('rejects a missing user with forbidden', () => {
    expect(() => actorFrom(req(null), {})).toThrow(AppError);
  });
});

describe.each(engines())('$name engine', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  it('rememberUser keeps display_name when called with null', async () => {
    const h = await makeHarness({ engine: name });
    closers.push(h.close);
    await rememberUser(h.db, { id: 1, username: 'ann', display_name: 'Ann A.' });
    await rememberUser(h.db, { id: 1, username: 'ann2', display_name: null });
    await rememberUser(h.db, { id: 1, username: 'ann3' });
    const row = await h.db.one<{ username: string; display_name: string }>(
      sql`SELECT username, display_name FROM users WHERE user_id = ${1}`,
    );
    expect(row).toEqual({ username: 'ann3', display_name: 'Ann A.' });
    expect(await h.db.all(sql`SELECT user_id FROM users`)).toHaveLength(1);
  });

  it('displayNames falls back to username and then #id', async () => {
    const h = await makeHarness({ engine: name });
    closers.push(h.close);
    await rememberUser(h.db, { id: 1, username: 'ann', display_name: 'Ann A.' });
    await rememberUser(h.db, { id: 2, username: 'bob' });
    const names = await displayNames(h.db, [1, 2, 3]);
    expect([...names]).toEqual([
      [1, 'Ann A.'],
      [2, 'bob'],
      [3, '#3'],
    ]);
    expect((await displayNames(h.db, [])).size).toBe(0);
  });
});
