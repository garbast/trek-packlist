import { afterEach, describe, expect, it } from 'vitest';
import { createMockHost } from 'trek-plugin-sdk/testing';
import { rememberUser } from '../../../src/server/actor';
import { sql } from '../../../src/server/db/sql';
import { AppError } from '../../../src/server/http/errors';
import type { OpContext } from '../../../src/server/http/ops';
import { RateTable } from '../../../src/server/money/rates';
import { myLists } from '../../../src/server/lists/listService';
import { buildListView, getListView } from '../../../src/server/view/listView';
import { insertCloset, insertGrant, insertList } from '../../Support/fixtures';
import { engines, makeHarness } from '../../Support/harness';

const OWNER = 1;
const OTHER = 2;

const actor = (userId: number) => ({ userId, username: `user${userId}`, currency: 'EUR' });

describe.each(engines())('list view ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup() {
    const h = await makeHarness({ engine: name });
    closers.push(h.close);
    const db = h.db;
    const rateHost = createMockHost({ grants: ['rates:read'], ratesResult: { USD: 1.1 } });
    const rates = await RateTable.load(rateHost.ctx, 'EUR');
    const closets = new Map<number, string>();
    const closetOf = async (u: number) => {
      if (!closets.has(u)) closets.set(u, await insertCloset(db, u));
      return closets.get(u)!;
    };
    const category = async (user: number, catName: string, order: number) => {
      const id = crypto.randomUUID();
      await db.run(
        sql`INSERT INTO categories (id, closet_id, name, sort_order)
            VALUES (${id}, ${await closetOf(user)}, ${catName}, ${order})`,
      );
      return id;
    };
    const item = async (
      user: number,
      o: { name: string; cg?: number; cat?: string | null; price?: [number, string]; archived?: boolean },
    ) => {
      const id = crypto.randomUUID();
      const archived = db.dialect === 'postgres' ? (o.archived ?? false) : o.archived ? 1 : 0;
      await db.run(
        sql`INSERT INTO items (id, closet_id, category_id, name, weight_cg, price_cent, price_currency, archived, created_at, updated_at)
            VALUES (${id}, ${await closetOf(user)}, ${o.cat ?? null}, ${o.name}, ${o.cg ?? 0},
                    ${o.price?.[0] ?? null}, ${o.price?.[1] ?? null}, ${archived}, 1, 1)`,
      );
      return id;
    };
    const listId = await insertList(db, OWNER, 'Alps');
    const put = (itemId: string, quantity = 1, worn = 0) =>
      db.run(
        sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at)
            VALUES (${listId}, ${itemId}, ${quantity}, ${worn}, 1)`,
      );
    const oc = (u: number): OpContext => ({ ctx: h.ctx, db, actor: actor(u), now: () => 1 });
    const view = (viewerId = OWNER) => buildListView(oc(viewerId), listId, { userId: viewerId, currency: 'EUR' }, rates);
    // The harness context with the rates of the host above, for code that loads its own RateTable.
    const ocWithRates = (u: number): OpContext => ({ ...oc(u), ctx: { ...h.ctx, rates: rateHost.ctx.rates } });
    return { db, category, item, put, listId, oc, ocWithRates, view };
  }

  it('groups by category name across closets', async () => {
    const s = await setup();
    const mine = await s.category(OWNER, 'Innen', 0);
    const theirs = await s.category(OTHER, 'Innen', 0);
    await s.put(await s.item(OWNER, { name: 'A', cat: mine }));
    await s.put(await s.item(OTHER, { name: 'B', cat: theirs }));
    const v = await s.view();
    expect(v.groups.map((g) => [g.name, g.entries.map((e) => e.name)])).toEqual([['Innen', ['A', 'B']]]);
  });

  it('orders groups by owner sort order, unknown alphabetically, uncategorized last', async () => {
    const s = await setup();
    const second = await s.category(OWNER, 'Second', 1);
    const first = await s.category(OWNER, 'First', 0);
    const zed = await s.category(OTHER, 'Zed', 0);
    const alpha = await s.category(OTHER, 'Alpha', 1);
    await s.put(await s.item(OWNER, { name: 'n0' }));
    await s.put(await s.item(OWNER, { name: 'n1', cat: second }));
    await s.put(await s.item(OWNER, { name: 'n2', cat: first }));
    await s.put(await s.item(OTHER, { name: 'n3', cat: zed }));
    await s.put(await s.item(OTHER, { name: 'n4', cat: alpha }));
    const v = await s.view();
    expect(v.groups.map((g) => g.name)).toEqual(['First', 'Second', 'Alpha', 'Zed', null]);
  });

  it('computes total, worn and pack weight', async () => {
    const s = await setup();
    await s.put(await s.item(OWNER, { name: 'Tent', cg: 120000 }));
    await s.put(await s.item(OWNER, { name: 'Socks', cg: 5000 }), 3, 1);
    const v = await s.view();
    expect(v.totals).toMatchObject({ weightCg: 135000, wornCg: 5000, packCg: 130000 });
    expect(v.groups[0]!.entries.find((e) => e.name === 'Tent')!.lineWeightCg).toBe(120000);
    expect(v.groups[0]!.weightCg).toBe(135000);
    expect(v).toMatchObject({ canEdit: true, isOwner: true, name: 'Alps' });
  });

  it('marks foreign items with owner and itemEditable false for the list owner', async () => {
    const s = await setup();
    await rememberUser(s.db, { id: OTHER, username: 'wife', display_name: 'Wife' }, 1);
    await s.put(await s.item(OWNER, { name: 'Own' }));
    await s.put(await s.item(OTHER, { name: 'Foreign' }));
    const entries = (await s.view()).groups[0]!.entries;
    expect(entries.find((e) => e.name === 'Own')).toMatchObject({ owner: null, itemEditable: true });
    expect(entries.find((e) => e.name === 'Foreign')).toMatchObject({
      owner: { userId: OTHER, name: 'Wife' },
      itemEditable: false,
    });
  });

  it('shows archived entries flagged archived', async () => {
    const s = await setup();
    await s.put(await s.item(OWNER, { name: 'Old', archived: true }));
    expect((await s.view()).groups[0]!.entries[0]).toMatchObject({ name: 'Old', archived: true });
  });

  it('price totals split per currency when a rate is missing', async () => {
    const s = await setup();
    await s.put(await s.item(OWNER, { name: 'A', price: [1000, 'EUR'] }), 2);
    await s.put(await s.item(OWNER, { name: 'B', price: [550, 'CHF'] }));
    await s.put(await s.item(OWNER, { name: 'C' }));
    const v = await s.view();
    expect(v.totals.price).toEqual({
      converted: null,
      perCurrency: [
        { cents: 550, currency: 'CHF' },
        { cents: 2000, currency: 'EUR' },
      ],
    });
    const entries = v.groups[0]!.entries;
    expect(entries.find((e) => e.name === 'A')!.price).toEqual({
      original: { cents: 1000, currency: 'EUR' },
      converted: { cents: 1000, currency: 'EUR' },
    });
    expect(entries.find((e) => e.name === 'B')!.price!.converted).toBeNull();
    expect(entries.find((e) => e.name === 'C')!.price).toBeNull();
  });

  it('getListView checks edit access and hides existence', async () => {
    const s = await setup();
    const code = async (p: Promise<unknown>) => ((await p.catch((e: unknown) => e)) as AppError).code;
    expect(await code(getListView(s.oc(OTHER), { listId: s.listId }))).toBe('forbidden');
    expect(await code(getListView(s.oc(OWNER), { listId: 'nope' }))).toBe('forbidden');
    await insertGrant(s.db, 'list', s.listId, OTHER);
    const v = await getListView(s.oc(OTHER), { listId: s.listId });
    expect(v).toMatchObject({ isOwner: false, canEdit: true, ownerId: OWNER });
  });

  it("exposes the list owner's closet id, or null when the owner has none", async () => {
    const s = await setup();
    expect((await s.view()).ownerClosetId).toBeNull();
    await s.item(OWNER, { name: 'Tent' });
    const ownerCloset = (await s.db.one<{ id: string }>(sql`SELECT id FROM closets WHERE owner_id = ${OWNER}`))!.id;
    expect((await s.view(OWNER)).ownerClosetId).toBe(ownerCloset);
    await insertGrant(s.db, 'list', s.listId, OTHER);
    expect((await s.view(OTHER)).ownerClosetId).toBe(ownerCloset);
  });
  it('gives myLists the same totals as the list view, only when asked', async () => {
    const s = await setup();
    await s.put(await s.item(OWNER, { name: 'Tent', cg: 120000, price: [10000, 'EUR'] }), 2, 1);
    await s.put(await s.item(OWNER, { name: 'Jacket', cg: 45000, price: [11000, 'USD'] }));
    await s.put(await s.item(OWNER, { name: 'Stake', cg: 1000 }), 4);
    const empty = await insertList(s.db, OWNER, 'Empty');

    const lists = await myLists(s.ocWithRates(OWNER), { totals: true });
    const view = await s.view();
    expect(lists.find((l) => l.id === s.listId)!.totals).toEqual({
      weightCg: view.totals.weightCg,
      packCg: view.totals.packCg,
      itemCount: 7,
      price: view.totals.price,
    });
    expect(view.totals.price.converted).toEqual({ cents: 30000, currency: 'EUR' });
    expect(lists.find((l) => l.id === empty)!.totals).toEqual({
      weightCg: 0,
      packCg: 0,
      itemCount: 0,
      price: { converted: { cents: 0, currency: 'EUR' }, perCurrency: [] },
    });
    expect((await myLists(s.ocWithRates(OWNER)))[0]!.totals).toBeUndefined();
  });
});
