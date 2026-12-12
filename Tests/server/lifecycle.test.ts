import { afterEach, describe, expect, it } from 'vitest';
import def from '../../src/server/index';
import type { UserExport } from '../../src/server/lifecycle';
import { sql, type SqlFragment } from '../../src/server/db/sql';
import { insertCloset, insertGrant, insertItem, insertList } from '../Support/fixtures';
import { engines, makeHarness } from '../Support/harness';

const U = 1;
const V = 2;

type Table = 'closets' | 'categories' | 'items' | 'lists' | 'users' | 'import_batches' | 'grants' | 'share_codes' | 'assignments' | 'packed';

describe.each(engines())('lifecycle ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup() {
    const h = await makeHarness({ engine: name, grants: ['db:own', 'hook:user-data', 'events:subscribe'] });
    closers.push(h.close);
    const { db } = h;
    const now = Date.now();
    const uCloset = await insertCloset(db, U);
    const vCloset = await insertCloset(db, V);
    const uItem = await insertItem(db, uCloset, { name: 'Tent' });
    const vItem = await insertItem(db, vCloset, { name: 'Stove' });
    const uList = await insertList(db, U, 'U list');
    const vList = await insertList(db, V, 'V list');
    await db.run(sql`INSERT INTO categories (id, closet_id, name, sort_order) VALUES
      (${crypto.randomUUID()}, ${uCloset}, 'Shelter', 0), (${crypto.randomUUID()}, ${vCloset}, 'Cook', 0)`);
    await db.run(sql`INSERT INTO users (user_id, username, display_name, updated_at) VALUES
      (${U}, 'u', 'U', ${now}), (${V}, 'v', 'V', ${now})`);
    await db.run(sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at) VALUES
      (${uList}, ${uItem}, 1, 0, ${now}), (${vList}, ${uItem}, 1, 0, ${now}), (${vList}, ${vItem}, 1, 0, ${now})`);
    await insertGrant(db, 'list', uList, V);
    await insertGrant(db, 'list', vList, U);
    await insertGrant(db, 'closet', uCloset, V);
    const code = (hash: string, type: string, rid: string, by: number) =>
      db.run(sql`INSERT INTO share_codes (code_hash, resource_type, resource_id, created_by, expires_at)
                 VALUES (${hash}, ${type}, ${rid}, ${by}, ${now + 1000})`);
    await code('c-u', 'list', vList, U);
    await code('c-on-ulist', 'list', uList, V);
    await code('c-v', 'list', vList, V);
    await db.run(sql`INSERT INTO assignments (trip_id, user_id, list_id) VALUES
      (10, ${U}, ${vList}), (10, ${V}, ${uList}), (11, ${V}, ${vList}), (20, ${V}, ${vList})`);
    await db.run(sql`INSERT INTO packed (trip_id, user_id, item_id) VALUES
      (10, ${U}, ${vItem}), (10, ${V}, ${vItem}), (11, ${V}, ${vItem}), (11, ${V}, ${uItem}), (20, ${V}, ${vItem})`);
    await db.run(sql`INSERT INTO import_batches (import_id, batch_no, user_id, created_at) VALUES
      ('i1', 0, ${U}, ${now}), ('i2', 0, ${V}, ${now})`);
    const from: Record<Table, SqlFragment> = {
      closets: sql`closets`,
      categories: sql`categories`,
      items: sql`items`,
      lists: sql`lists`,
      users: sql`users`,
      import_batches: sql`import_batches`,
      grants: sql`grants`,
      share_codes: sql`share_codes`,
      assignments: sql`assignments`,
      packed: sql`packed`,
    };
    const count = async (table: Table, where: SqlFragment = sql`1 = 1`) =>
      Number((await db.one<{ n: number | string }>(sql`SELECT count(*) AS n FROM ${from[table]} WHERE ${where}`))!.n);
    return { h, db, count, uCloset, vCloset, uItem, vItem, uList, vList };
  }

  it('erases everything of the user and their items from other lists', async () => {
    const { h, db, count, vList, vItem } = await setup();
    await def.deleteUserData!({ userId: U }, h.ctx);
    expect(await count('closets', sql`owner_id = ${U}`)).toBe(0);
    expect(await count('categories')).toBe(1);
    expect(await count('items')).toBe(1);
    expect(await count('lists', sql`owner_id = ${U}`)).toBe(0);
    expect(await count('users', sql`user_id = ${U}`)).toBe(0);
    expect(await count('import_batches', sql`user_id = ${U}`)).toBe(0);
    const entries = await db.all<{ list_id: string; item_id: string }>(sql`SELECT list_id, item_id FROM list_entries`);
    expect(entries).toEqual([{ list_id: vList, item_id: vItem }]);
    expect(await count('grants')).toBe(0);
    expect(await count('share_codes')).toBe(1);
    expect(await count('assignments', sql`user_id = ${U}`)).toBe(0);
    expect(await count('assignments')).toBe(2);
    expect(await count('packed', sql`user_id = ${U}`)).toBe(0);
  });

  it('removes packed rows of other users that depend on the erased data', async () => {
    const { h, db } = await setup();
    await def.deleteUserData!({ userId: U }, h.ctx);
    const rows = await db.all<{ trip_id: number | string }>(sql`SELECT trip_id FROM packed ORDER BY trip_id`);
    // trip 10 (V assigned to U's list) and V's packed U item are gone
    expect(rows.map((r) => Number(r.trip_id))).toEqual([11, 20]);
  });

  it('running deleteUserData twice does not throw', async () => {
    const { h } = await setup();
    await def.deleteUserData!({ userId: U }, h.ctx);
    await expect(def.deleteUserData!({ userId: U }, h.ctx)).resolves.toBeUndefined();
    await expect(def.deleteUserData!({ userId: 999 }, h.ctx)).resolves.toBeUndefined();
  });

  it("keeps other users' data", async () => {
    const { h, count } = await setup();
    await def.deleteUserData!({ userId: U }, h.ctx);
    expect(await count('closets', sql`owner_id = ${V}`)).toBe(1);
    expect(await count('lists', sql`owner_id = ${V}`)).toBe(1);
    expect(await count('users', sql`user_id = ${V}`)).toBe(1);
    expect(await count('import_batches', sql`user_id = ${V}`)).toBe(1);
    expect(await count('assignments', sql`user_id = ${V} AND trip_id = 11`)).toBe(1);
  });

  it("export contains the user's items and lists", async () => {
    const { h, uCloset, uItem, uList } = await setup();
    const out = (await def.exportUserData!({ userId: U }, h.ctx)) as UserExport;
    expect(Object.keys(out).sort()).toEqual(
      ['assignments', 'categories', 'closet', 'entries', 'grants', 'items', 'lists', 'packed'],
    );
    expect(out.closet?.id).toBe(uCloset);
    expect(out.closet?.owner_id).toBe(U);
    expect(out.items.map((i) => i.id)).toEqual([uItem]);
    expect(out.items[0]?.archived).toBe(false);
    expect(typeof out.items[0]?.weight_cg).toBe('number');
    expect(out.categories).toHaveLength(1);
    expect(out.lists.map((l) => l.id)).toEqual([uList]);
    expect(out.entries).toHaveLength(1);
    expect(out.grants).toHaveLength(3);
    expect(out.assignments).toHaveLength(1);
    expect(out.assignments[0]?.trip_id).toBe(10);
    expect(out.packed).toHaveLength(1);
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
  });

  it('export of an unknown user is empty', async () => {
    const { h } = await setup();
    const out = (await def.exportUserData!({ userId: 999 }, h.ctx)) as Record<string, unknown>;
    expect(out.closet).toBeNull();
    expect(out.items).toEqual([]);
  });

  it('trip:deleted removes assignments and packed rows of that trip only', async () => {
    const { h, count } = await setup();
    const sub = def.events!.find((e) => e.on === 'trip:deleted')!;
    await sub.handler({ event: 'trip:deleted', tripId: 10 }, h.ctx);
    expect(await count('assignments', sql`trip_id = 10`)).toBe(0);
    expect(await count('packed', sql`trip_id = 10`)).toBe(0);
    expect(await count('assignments')).toBe(2);
    expect(await count('packed')).toBe(3);
    await sub.handler({ event: 'trip:deleted', tripId: 10 }, h.ctx);
  });
});
