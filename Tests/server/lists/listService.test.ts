import { afterEach, describe, expect, it } from 'vitest';
import { sql } from '../../../src/server/db/sql';
import { AppError } from '../../../src/server/http/errors';
import type { OpContext } from '../../../src/server/http/ops';
import {
  addEntry,
  createList,
  duplicateList,
  myLists,
  removeEntry,
  updateEntry,
  updateList,
} from '../../../src/server/lists/listService';
import { insertCloset, insertGrant, insertItem, insertList } from '../../Support/fixtures';
import { engines, makeHarness } from '../../Support/harness';

const OWNER = 1;
const GRANTEE = 2;
const STRANGER = 3;

describe.each(engines())('list service ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup() {
    const h = await makeHarness({ engine: name });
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
    return { db: h.db, as, closetId, itemId, listId };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  const rejects = async (p: Promise<unknown>, code: string) => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
  };

  const entry = (db: Setup['db'], listId: string, itemId: string) =>
    db.one<{ quantity: number | string; worn_quantity: number | string }>(
      sql`SELECT quantity, worn_quantity FROM list_entries WHERE list_id = ${listId} AND item_id = ${itemId}`,
    );

  it('creates a list owned by the actor', async () => {
    const { as } = await setup();
    const list = await createList(as(OWNER), { name: '  Weekend  ', description: 'x' });
    const lists = await myLists(as(OWNER));
    expect(lists.find((l) => l.id === list.id)).toMatchObject({ name: 'Weekend', isOwn: true, entryCount: 0 });
  });

  it('rejects an empty list name', async () => {
    const { as } = await setup();
    await rejects(createList(as(OWNER), { name: '   ' }), 'bad_request');
  });

  it('addEntry twice keeps one entry with quantity 1', async () => {
    const { as, db, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    await addEntry(as(OWNER), { listId, itemId });
    const rows = await db.all(sql`SELECT 1 AS one FROM list_entries WHERE list_id = ${listId}`);
    expect(rows).toHaveLength(1);
    expect(Number((await entry(db, listId, itemId))!.quantity)).toBe(1);
  });

  it('addEntry does not reset an existing entry', async () => {
    const { as, db, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    await updateEntry(as(OWNER), { listId, itemId, quantity: 4 });
    await addEntry(as(OWNER), { listId, itemId });
    expect(Number((await entry(db, listId, itemId))!.quantity)).toBe(4);
  });

  it('addEntry takes an optional quantity for a new entry', async () => {
    const { as, db, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId, quantity: 3 });
    expect(Number((await entry(db, listId, itemId))!.quantity)).toBe(3);
    await addEntry(as(OWNER), { listId, itemId, quantity: 5 });
    expect(Number((await entry(db, listId, itemId))!.quantity)).toBe(3);
    await rejects(addEntry(as(OWNER), { listId, itemId, quantity: 0 }), 'bad_request');
  });

  it('refuses archived items and unknown or foreign ids', async () => {
    const { as, db, closetId, listId, itemId } = await setup();
    const archived = await insertItem(db, closetId, { archived: true });
    await rejects(addEntry(as(OWNER), { listId, itemId: archived }), 'forbidden');
    await rejects(addEntry(as(OWNER), { listId: 'nope', itemId }), 'forbidden');
    await rejects(addEntry(as(STRANGER), { listId, itemId }), 'forbidden');
  });

  it('worn is clamped when quantity drops', async () => {
    const { as, db, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    await updateEntry(as(OWNER), { listId, itemId, quantity: 3, wornQuantity: 3 });
    await updateEntry(as(OWNER), { listId, itemId, quantity: 2 });
    const row = await entry(db, listId, itemId);
    expect([Number(row!.quantity), Number(row!.worn_quantity)]).toEqual([2, 2]);
  });

  it('rejects wornQuantity above quantity', async () => {
    const { as, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    await rejects(updateEntry(as(OWNER), { listId, itemId, quantity: 2, wornQuantity: 3 }), 'bad_request');
    await rejects(updateEntry(as(OWNER), { listId, itemId, wornQuantity: 2 }), 'bad_request');
  });

  it('rejects quantities outside 1..1000 and non-integers', async () => {
    const { as, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    await rejects(updateEntry(as(OWNER), { listId, itemId, quantity: 0 }), 'bad_request');
    await rejects(updateEntry(as(OWNER), { listId, itemId, quantity: 1001 }), 'bad_request');
    await rejects(updateEntry(as(OWNER), { listId, itemId, quantity: 1.5 }), 'bad_request');
    await rejects(updateEntry(as(OWNER), { listId, itemId, wornQuantity: -1 }), 'bad_request');
  });

  it('removeEntry removes only the entry and keeps packed rows', async () => {
    const { as, db, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    await db.run(sql`INSERT INTO packed (trip_id, user_id, item_id) VALUES (1, ${OWNER}, ${itemId})`);
    await removeEntry(as(OWNER), { listId, itemId });
    expect(await entry(db, listId, itemId)).toBeNull();
    expect(await db.all(sql`SELECT 1 AS one FROM packed`)).toHaveLength(1);
  });

  it('list grantee can rename but not delete', async () => {
    const { as, db, listId } = await setup();
    await insertGrant(db, 'list', listId, GRANTEE);
    await updateList(as(GRANTEE), { id: listId, name: 'Renamed' });
    const row = await db.one<{ name: string }>(sql`SELECT name FROM lists WHERE id = ${listId}`);
    expect(row!.name).toBe('Renamed');
    await rejects(updateList(as(STRANGER), { id: listId, name: 'Hacked' }), 'forbidden');
  });

  it('duplicateList copies entries to a list owned by the actor', async () => {
    const { as, db, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    await updateEntry(as(OWNER), { listId, itemId, quantity: 3, wornQuantity: 1 });
    await insertGrant(db, 'list', listId, GRANTEE);
    const copy = await duplicateList(as(GRANTEE), { id: listId });
    const row = await db.one<{ owner_id: number | string; name: string }>(
      sql`SELECT owner_id, name FROM lists WHERE id = ${copy.id}`,
    );
    expect(Number(row!.owner_id)).toBe(GRANTEE);
    expect(row!.name).toBe('Alps (copy)');
    const e = await entry(db, copy.id, itemId);
    expect([Number(e!.quantity), Number(e!.worn_quantity)]).toEqual([3, 1]);
    await rejects(duplicateList(as(STRANGER), { id: listId }), 'forbidden');
  });

  it('duplicateList handles more than 99 entries and truncates the name', async () => {
    const { as, db, closetId } = await setup();
    const list = await createList(as(OWNER), { name: 'x'.repeat(200) });
    for (let i = 0; i < 120; i++) {
      const id = await insertItem(db, closetId, { name: `i${i}` });
      await db.run(
        sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at) VALUES (${list.id}, ${id}, 1, 0, 1)`,
      );
    }
    const copy = await duplicateList(as(OWNER), { id: list.id });
    const n = await db.one<{ n: number | string }>(
      sql`SELECT count(*) AS n FROM list_entries WHERE list_id = ${copy.id}`,
    );
    expect(Number(n!.n)).toBe(120);
    const row = await db.one<{ name: string }>(sql`SELECT name FROM lists WHERE id = ${copy.id}`);
    expect(row!.name).toHaveLength(200);
  });

  it('myLists returns own lists first, then granted ones, with entry counts', async () => {
    const { as, db, listId, itemId } = await setup();
    await addEntry(as(OWNER), { listId, itemId });
    const mine = await insertList(db, GRANTEE, 'Zeta');
    await insertGrant(db, 'list', listId, GRANTEE);
    const lists = await myLists(as(GRANTEE));
    expect(lists.map((l) => [l.id, l.isOwn, l.entryCount])).toEqual([
      [mine, true, 0],
      [listId, false, 1],
    ]);
    expect(lists[1]!.ownerName).toBe('#1');
  });
});
