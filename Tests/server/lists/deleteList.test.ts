import { afterEach, describe, expect, it } from 'vitest';
import { sql } from '../../../src/server/db/sql';
import { AppError } from '../../../src/server/http/errors';
import type { OpContext } from '../../../src/server/http/ops';
import { deleteList, listUsage } from '../../../src/server/lists/listService';
import { insertCloset, insertGrant, insertItem, insertList } from '../../Support/fixtures';
import { engines, makeHarness } from '../../Support/harness';

const OWNER = 1;
const GRANTEE = 2;

describe.each(engines())('list deletion ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup() {
    const h = await makeHarness({
      engine: name,
      grants: ['db:own', 'db:read:trips', 'db:read:users'],
      actingUserId: OWNER,
      trips: {
        10: { members: [OWNER, GRANTEE], data: { id: 10, title: 'Alps', user_id: 1 } },
        20: { members: [], data: { id: 20, title: 'Secret', user_id: 2 } },
        30: { members: [], data: { id: 30, title: 'Secret 2', user_id: 2 } },
      },
    });
    closers.push(h.close);
    const as = (userId: number): OpContext => ({
      ctx: h.ctx,
      db: h.db,
      actor: { userId, username: `user${userId}`, currency: 'EUR' },
      now: () => 1_700_000_000_000,
    });
    const closetId = await insertCloset(h.db, OWNER);
    const itemId = await insertItem(h.db, closetId, { name: 'Tent' });
    const listId = await insertList(h.db, OWNER, 'Alps');
    const otherListId = await insertList(h.db, OWNER, 'Other');
    const now = Date.now();
    await h.db.run(
      sql`INSERT INTO users (user_id, username, display_name, updated_at) VALUES (2, 'zed', 'Zed', ${now}), (3, 'amy', NULL, ${now})`,
    );
    await h.db.run(sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at)
                       VALUES (${listId}, ${itemId}, 1, 0, ${now}), (${otherListId}, ${itemId}, 1, 0, ${now})`);
    const assign = (trip: number, user: number, list: string) =>
      h.db.run(sql`INSERT INTO assignments (trip_id, user_id, list_id) VALUES (${trip}, ${user}, ${list})`);
    const pack = (trip: number, user: number) =>
      h.db.run(sql`INSERT INTO packed (trip_id, user_id, item_id) VALUES (${trip}, ${user}, ${itemId})`);
    return { db: h.db, as, listId, otherListId, assign, pack };
  }

  const num = async (db: Awaited<ReturnType<typeof setup>>['db'], f: ReturnType<typeof sql>) =>
    Number((await db.one<{ n: number | string }>(f))!.n);

  it('names trips the owner can see and counts the others', async () => {
    const { as, listId, assign } = await setup();
    await assign(10, 3, listId);
    await assign(10, 2, listId);
    await assign(20, 2, listId);
    await assign(30, 3, listId);
    await assign(99, 3, listId); // unknown trip: the host refuses as well
    const usage = await listUsage(as(OWNER), { listId });
    expect(usage.visibleTrips).toEqual([{ tripId: 10, title: 'Alps', members: ['amy', 'Zed'] }]);
    expect(usage.otherTripCount).toBe(3);
  });

  it('deleteList removes assignments and packed rows', async () => {
    const { as, db, listId, otherListId, assign, pack } = await setup();
    await assign(10, 2, listId);
    await pack(10, 2);
    await assign(10, 3, otherListId); // same trip, other list: untouched
    await pack(10, 3);
    await pack(77, 2); // same user, trip without an assignment to this list: untouched
    await insertGrant(db, 'list', listId, 2);
    await insertGrant(db, 'list', otherListId, 2);
    const t = Date.now();
    await db.run(sql`INSERT INTO share_codes (code_hash, resource_type, resource_id, created_by, expires_at, redeemed_at)
      VALUES ('a', 'list', ${listId}, 1, ${t}, NULL), ('b', 'list', ${listId}, 1, ${t}, ${t}), ('c', 'list', ${otherListId}, 1, ${t}, NULL)`);

    await deleteList(as(OWNER), { listId });

    expect(await db.one(sql`SELECT 1 AS one FROM lists WHERE id = ${listId}`)).toBeNull();
    expect(await db.one(sql`SELECT 1 AS one FROM lists WHERE id = ${otherListId}`)).not.toBeNull();
    expect(await num(db, sql`SELECT count(*) AS n FROM assignments`)).toBe(1);
    expect(await num(db, sql`SELECT count(*) AS n FROM packed`)).toBe(2);
    expect(await num(db, sql`SELECT count(*) AS n FROM grants`)).toBe(1);
    expect(await num(db, sql`SELECT count(*) AS n FROM share_codes`)).toBe(1);
    expect(await num(db, sql`SELECT count(*) AS n FROM list_entries`)).toBe(1);
  });

  it('grantee cannot delete or inspect usage', async () => {
    const { as, db, listId } = await setup();
    await insertGrant(db, 'list', listId, GRANTEE);
    for (const p of [deleteList(as(GRANTEE), { listId }), listUsage(as(GRANTEE), { listId })]) {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe('forbidden');
    }
    expect(await db.one(sql`SELECT 1 AS one FROM lists WHERE id = ${listId}`)).not.toBeNull();
  });
});
