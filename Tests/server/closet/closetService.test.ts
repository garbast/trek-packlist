import { afterEach, describe, expect, it } from 'vitest';
import { rememberUser } from '../../../src/server/actor';
import { sql } from '../../../src/server/db/sql';
import {
  deleteCategory,
  deleteItem,
  ensureCloset,
  getCloset,
  getClosetSummary,
  listClosets,
  reorderCategories,
  saveCategory,
  saveItem,
  setArchived,
} from '../../../src/server/closet/closetService';
import { AppError } from '../../../src/server/http/errors';
import type { OpContext } from '../../../src/server/http/ops';
import { insertGrant, insertItem, insertList } from '../../Support/fixtures';
import { engines, makeHarness } from '../../Support/harness';

const OWNER = 1;
const WIFE = 2;
const STRANGER = 3;

const grams = (value: number) => ({ value, unit: 'g' as const });

type ClosetPage = Awaited<ReturnType<typeof getCloset>>;
const itemsOf = (page: ClosetPage) => page.groups.flatMap((g) => g.items);
const totalOf = (page: ClosetPage) => page.groups.reduce((n, g) => n + g.total, 0);

describe.each(engines())('closet service ($name)', ({ name }) => {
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
    const owner = as(OWNER);
    const { id: closetId } = await ensureCloset(owner);
    return { db: h.db, as, owner, closetId };
  }

  const rejects = async (p: Promise<unknown>, code: string) => {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(code);
  };

  it('creates the closet on first use only once', async () => {
    const { db, owner, closetId } = await setup();
    const again = await ensureCloset(owner);
    expect(again.id).toBe(closetId);
    const rows = await db.all(sql`SELECT id FROM closets WHERE owner_id = ${OWNER}`);
    expect(rows).toHaveLength(1);
  });

  it('lists own closet first, then shared ones', async () => {
    const { db, as, owner, closetId } = await setup();
    await rememberUser(db, { id: WIFE, username: 'user2' });
    const wifeCloset = await ensureCloset(as(WIFE));
    await insertGrant(db, 'closet', wifeCloset.id, OWNER);
    const list = await listClosets(owner);
    expect(list.map((c) => c.id)).toEqual([closetId, wifeCloset.id]);
    expect(list[0]).toMatchObject({ isOwn: true, canEdit: true, ownerId: OWNER });
    expect(list[1]).toMatchObject({ isOwn: false, canEdit: true, ownerId: WIFE, ownerName: 'user2' });
  });

  it('sums count, weight and value of the items that are not archived, only when asked', async () => {
    const { db, as, owner, closetId } = await setup();
    await rememberUser(db, { id: WIFE, username: 'user2' });
    const wifeCloset = await ensureCloset(as(WIFE));
    await insertGrant(db, 'closet', wifeCloset.id, OWNER);
    await saveItem(owner, { closetId, name: 'Tent', weight: grams(1200), price: { amount: 300, currency: 'EUR' } });
    await saveItem(owner, { closetId, name: 'Mat', weight: grams(400), price: null });
    const old = await saveItem(owner, { closetId, name: 'Old tent', weight: grams(2000), price: { amount: 99, currency: 'EUR' } });
    await setArchived(owner, { id: old.id, archived: true });

    const [mine, wife] = await listClosets(owner, { totals: true });
    expect(mine!.totals).toEqual({
      itemCount: 2,
      weightCg: 160000,
      price: { converted: { cents: 30000, currency: 'EUR' }, perCurrency: [{ cents: 30000, currency: 'EUR' }] },
    });
    expect(wife!.totals).toEqual({ itemCount: 0, weightCg: 0, price: { converted: { cents: 0, currency: 'EUR' }, perCurrency: [] } });
    expect((await listClosets(owner))[0]!.totals).toBeUndefined();
  });

  it('saves an item with weight in oz as centigrams', async () => {
    const { owner, closetId } = await setup();
    const item = await saveItem(owner, {
      closetId,
      name: '  Tent ',
      weight: { value: 10.2, unit: 'oz' },
      price: { amount: 131.9, currency: 'EUR' },
    });
    expect(item.weightCg).toBe(28917);
    expect(item.name).toBe('Tent');
    expect(item.price).toEqual({ cents: 13190, currency: 'EUR' });
    expect(item.archived).toBe(false);
    const updated = await saveItem(owner, { closetId, id: item.id, name: 'Tent 2', weight: grams(5), price: null });
    expect(updated).toMatchObject({ id: item.id, name: 'Tent 2', weightCg: 500, price: null });
  });

  it('rejects a javascript: url', async () => {
    const { owner, closetId } = await setup();
    await rejects(saveItem(owner, { closetId, name: 'X', weight: grams(1), url: 'javascript:alert(1)' }), 'bad_request');
    const ok = await saveItem(owner, { closetId, name: 'X', weight: grams(1), url: 'https://example.com/x' });
    expect(ok.url).toBe('https://example.com/x');
  });

  it('rejects a category of another closet', async () => {
    const { as, owner, closetId } = await setup();
    const other = await ensureCloset(as(WIFE));
    const cat = await saveCategory(as(WIFE), { closetId: other.id, name: 'Foreign' });
    await rejects(saveItem(owner, { closetId, name: 'X', weight: grams(1), categoryId: cat.id }), 'bad_request');
  });

  it('closet grantee can edit and archive but not delete', async () => {
    const { db, as, owner, closetId } = await setup();
    await insertGrant(db, 'closet', closetId, WIFE);
    const wife = as(WIFE);
    const item = await saveItem(wife, { closetId, name: 'Stove', weight: grams(80) });
    await setArchived(wife, { id: item.id, archived: true });
    const view = await getCloset(owner, { closetId, includeArchived: true });
    expect(itemsOf(view)[0]).toMatchObject({ id: item.id, archived: true });
    await rejects(deleteItem(wife, { id: item.id }), 'forbidden');
    await deleteItem(owner, { id: item.id });
  });

  it('stranger gets forbidden on getCloset and edits', async () => {
    const { as, closetId } = await setup();
    const stranger = as(STRANGER);
    await rejects(getCloset(stranger, { closetId }), 'forbidden');
    await rejects(getCloset(stranger, { closetId: 'missing' }), 'forbidden');
    await rejects(saveCategory(stranger, { closetId, name: 'x' }), 'forbidden');
    await rejects(saveItem(stranger, { closetId, name: 'x', weight: grams(1) }), 'forbidden');
  });

  it('deleting a category moves items to uncategorized', async () => {
    const { owner, closetId } = await setup();
    const cat = await saveCategory(owner, { closetId, name: 'Shelter' });
    const item = await saveItem(owner, { closetId, name: 'Tent', weight: grams(1000), categoryId: cat.id });
    expect(item.categoryId).toBe(cat.id);
    await deleteCategory(owner, { id: cat.id });
    const view = await getCloset(owner, { closetId });
    expect(view.categories).toEqual([]);
    expect(itemsOf(view)[0]?.categoryId).toBeNull();
  });

  it('categories: unique names, appended order, reorder', async () => {
    const { owner, closetId } = await setup();
    const a = await saveCategory(owner, { closetId, name: 'A' });
    const b = await saveCategory(owner, { closetId, name: 'B' });
    expect(b.sortOrder).toBeGreaterThan(a.sortOrder);
    await rejects(saveCategory(owner, { closetId, name: 'A' }), 'conflict');
    const renamed = await saveCategory(owner, { closetId, id: a.id, name: 'A2' });
    expect(renamed).toMatchObject({ id: a.id, name: 'A2', sortOrder: a.sortOrder });
    await reorderCategories(owner, { closetId, orderedIds: [b.id, a.id] });
    expect((await getCloset(owner, { closetId })).categories.map((c) => c.id)).toEqual([b.id, a.id]);
    await rejects(reorderCategories(owner, { closetId, orderedIds: [b.id] }), 'bad_request');
    await rejects(reorderCategories(owner, { closetId, orderedIds: [b.id, 'nope'] }), 'bad_request');
  });

  it('deleteItem removes entries and packed rows', async () => {
    const { db, owner, closetId } = await setup();
    const item = await saveItem(owner, { closetId, name: 'Tent', weight: grams(1) });
    const keep = await insertItem(db, closetId, { name: 'Keep' });
    const list = await insertList(db, OWNER);
    const now = Date.now();
    for (const id of [item.id, keep]) {
      await db.run(
        sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at) VALUES (${list}, ${id}, 1, 0, ${now})`,
      );
      await db.run(sql`INSERT INTO packed (trip_id, user_id, item_id) VALUES (1, ${OWNER}, ${id})`);
    }
    await deleteItem(owner, { id: item.id });
    expect(await db.all(sql`SELECT 1 FROM items WHERE id = ${item.id}`)).toHaveLength(0);
    expect(await db.all(sql`SELECT 1 FROM list_entries WHERE item_id = ${item.id}`)).toHaveLength(0);
    expect(await db.all(sql`SELECT 1 FROM packed WHERE item_id = ${item.id}`)).toHaveLength(0);
    expect(await db.all(sql`SELECT 1 FROM list_entries WHERE item_id = ${keep}`)).toHaveLength(1);
    expect(await db.all(sql`SELECT 1 FROM packed WHERE item_id = ${keep}`)).toHaveLength(1);
  });

  it('search finds by manufacturer case-insensitively and escapes wildcards', async () => {
    const { owner, closetId } = await setup();
    await saveItem(owner, { closetId, name: 'Tent', manufacturer: 'Hilleberg', weight: grams(1) });
    await saveItem(owner, { closetId, name: 'Pad', product: 'NeoAir', weight: grams(1) });
    await saveItem(owner, { closetId, name: '100% Wool', weight: grams(1) });
    const hit = await getCloset(owner, { closetId, search: 'HILLE' });
    expect(itemsOf(hit).map((i) => i.name)).toEqual(['Tent']);
    expect(totalOf(hit)).toBe(1);
    expect(itemsOf(await getCloset(owner, { closetId, search: 'neoair' })).map((i) => i.name)).toEqual(['Pad']);
    expect(itemsOf(await getCloset(owner, { closetId, search: '%' })).map((i) => i.name)).toEqual(['100% Wool']);
    expect(totalOf(await getCloset(owner, { closetId, search: '_' }))).toBe(0);
  });

  it('returns the first page of every category with its total, in category order, uncategorized last', async () => {
    const { owner, closetId } = await setup();
    const shelter = await saveCategory(owner, { closetId, name: 'Shelter' });
    const clothing = await saveCategory(owner, { closetId, name: 'Clothing' });
    await saveCategory(owner, { closetId, name: 'Empty' });
    for (const n of ['b', 'C', 'a']) await saveItem(owner, { closetId, categoryId: clothing.id, name: n, weight: grams(1) });
    await saveItem(owner, { closetId, categoryId: shelter.id, name: 'Tent', weight: grams(1) });
    await saveItem(owner, { closetId, name: 'Loose', weight: grams(1) });
    const page = await getCloset(owner, { closetId, limit: 2 });
    expect(page.groups.map((g) => [g.categoryId, g.total, g.offset, g.items.map((i) => i.name)])).toEqual([
      [shelter.id, 1, 0, ['Tent']],
      [clothing.id, 3, 0, ['a', 'b']],
      [null, 1, 0, ['Loose']],
    ]);
  });

  it('pages within one category, or within the uncategorized items', async () => {
    const { owner, closetId } = await setup();
    const clothing = await saveCategory(owner, { closetId, name: 'Clothing' });
    for (const n of ['b', 'C', 'a']) await saveItem(owner, { closetId, categoryId: clothing.id, name: n, weight: grams(1) });
    for (const n of ['y', 'x']) await saveItem(owner, { closetId, name: n, weight: grams(1) });
    const page = await getCloset(owner, { closetId, categoryId: clothing.id, limit: 2, offset: 1 });
    expect(page.groups.map((g) => [g.categoryId, g.total, g.offset, g.items.map((i) => i.name)])).toEqual([
      [clothing.id, 3, 1, ['b', 'C']],
    ]);
    const loose = await getCloset(owner, { closetId, categoryId: null, limit: 1, offset: 1 });
    expect(loose.groups.map((g) => [g.categoryId, g.total, g.items.map((i) => i.name)])).toEqual([[null, 2, ['y']]]);
  });

  it('applies search and the archive filter to every category', async () => {
    const { owner, closetId } = await setup();
    const clothing = await saveCategory(owner, { closetId, name: 'Clothing' });
    await saveItem(owner, { closetId, categoryId: clothing.id, name: 'Wool shirt', weight: grams(1) });
    await saveItem(owner, { closetId, categoryId: clothing.id, name: 'Cap', weight: grams(1) });
    await saveItem(owner, { closetId, name: 'Wool socks', weight: grams(1) });
    const hit = await getCloset(owner, { closetId, search: 'wool' });
    expect(hit.groups.map((g) => [g.categoryId, g.total])).toEqual([
      [clothing.id, 1],
      [null, 1],
    ]);
  });

  it('archived items are hidden unless includeArchived', async () => {
    const { owner, closetId } = await setup();
    const item = await saveItem(owner, { closetId, name: 'Old', weight: grams(1) });
    await saveItem(owner, { closetId, name: 'New', weight: grams(1) });
    await setArchived(owner, { id: item.id, archived: true });
    const hidden = await getCloset(owner, { closetId });
    expect(itemsOf(hidden).map((i) => i.name)).toEqual(['New']);
    expect(totalOf(hidden)).toBe(1);
    const all = await getCloset(owner, { closetId, includeArchived: true });
    expect(itemsOf(all).map((i) => i.name)).toEqual(['New', 'Old']);
    expect(totalOf(all)).toBe(2);
  });

  it('inLists only shows lists the viewer can edit', async () => {
    const { db, as, owner, closetId } = await setup();
    await insertGrant(db, 'closet', closetId, WIFE);
    const item = await saveItem(owner, { closetId, name: 'Tent', weight: grams(1) });
    const mine = await insertList(db, OWNER, 'Zeta');
    const shared = await insertList(db, OWNER, 'Alpha');
    const hidden = await insertList(db, OWNER, 'Hidden');
    await insertGrant(db, 'list', shared, WIFE);
    for (const l of [mine, shared, hidden]) {
      await db.run(
        sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at) VALUES (${l}, ${item.id}, 1, 0, 1)`,
      );
    }
    const own = await getCloset(owner, { closetId });
    expect(itemsOf(own)[0]?.inLists.map((l) => l.name)).toEqual(['Alpha', 'Hidden', 'Zeta']);
    const wife = await getCloset(as(WIFE), { closetId });
    expect(itemsOf(wife)[0]?.inLists).toEqual([{ id: shared, name: 'Alpha', quantity: 1 }]);
  });

  it('inLists carries the entry quantity', async () => {
    const { db, owner, closetId } = await setup();
    const item = await saveItem(owner, { closetId, name: 'T-shirt', weight: grams(150) });
    const list = await insertList(db, OWNER, 'Alps');
    await db.run(
      sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at) VALUES (${list}, ${item.id}, 3, 1, 1)`,
    );
    const own = await getCloset(owner, { closetId });
    expect(itemsOf(own)[0]?.inLists).toEqual([{ id: list, name: 'Alps', quantity: 3 }]);
  });

  it('enforces price and weight boundaries in the service', async () => {
    const { owner, closetId } = await setup();
    const ok = await saveItem(owner, {
      closetId,
      name: 'Max',
      weight: grams(1),
      price: { amount: 9_999_999.99, currency: 'EUR' },
    });
    expect(ok.price).toEqual({ cents: 999_999_999, currency: 'EUR' });
    await rejects(saveItem(owner, { closetId, name: 'x', weight: grams(1), price: { amount: 1e7, currency: 'EUR' } }), 'bad_request');
    await rejects(saveItem(owner, { closetId, name: 'x', weight: grams(1), price: { amount: 1, currency: 'eur' } }), 'bad_request');
    await rejects(saveItem(owner, { closetId, name: 'x', weight: { value: 1e7, unit: 'kg' } }), 'bad_request');
    await rejects(saveItem(owner, { closetId, name: 'x'.repeat(201), weight: grams(1) }), 'bad_request');
  });

  it('getCloset ensures the own closet for a brand-new user', async () => {
    const { db, as } = await setup();
    const fresh = as(42);
    await rejects(getCloset(fresh, { closetId: 'unknown' }), 'forbidden');
    expect(await db.all(sql`SELECT id FROM closets WHERE owner_id = 42`)).toHaveLength(1);
    const { id } = await ensureCloset(fresh);
    expect(totalOf(await getCloset(fresh, { closetId: id }))).toBe(0);
    const other = as(43);
    const closets = await listClosets(other);
    expect(itemsOf(await getCloset(other, { closetId: closets[0]!.id }))).toEqual([]);
  });
  it('getClosetSummary works for every closet the viewer can view', async () => {
    const { db, as, owner, closetId } = await setup();
    await rememberUser(db, { id: OWNER, username: 'owner' });
    expect(await getClosetSummary(owner, { closetId })).toEqual({
      id: closetId,
      ownerId: OWNER,
      ownerName: 'owner',
      isOwn: true,
      canEdit: true,
    });

    const listId = await insertList(db, OWNER, 'Alps');
    await insertGrant(db, 'list', listId, WIFE);
    expect(await getClosetSummary(as(WIFE), { closetId })).toEqual({
      id: closetId,
      ownerId: OWNER,
      ownerName: 'owner',
      isOwn: false,
      canEdit: false,
    });

    await insertGrant(db, 'closet', closetId, STRANGER + 1);
    expect(await getClosetSummary(as(STRANGER + 1), { closetId })).toMatchObject({ isOwn: false, canEdit: true });

    await rejects(getClosetSummary(as(STRANGER), { closetId }), 'forbidden');
    await rejects(getClosetSummary(as(STRANGER), { closetId: 'missing' }), 'forbidden');
  });
});
