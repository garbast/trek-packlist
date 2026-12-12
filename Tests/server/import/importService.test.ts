import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { sql } from '../../../src/server/db/sql';
import type { OpContext } from '../../../src/server/http/ops';
import { closetIsEmpty, importIntoCloset, importIntoList } from '../../../src/server/import/importService';
import { ops } from '../../../src/server/ops';
import { parseLighterPack, type ImportRow } from '../../../src/shared/lighterpack';
import { insertCloset, insertGrant, insertList } from '../../Support/fixtures';
import { engines, makeHarness } from '../../Support/harness';

const fixtureRows = parseLighterPack(readFileSync(new URL('../../Fixtures/inventory.csv', import.meta.url), 'utf8')).rows;

const row = (over: Partial<ImportRow> & { name: string }): ImportRow => ({
  line: 1,
  category: '',
  description: '',
  quantity: 1,
  weightCg: 100,
  url: '',
  priceCents: null,
  worn: false,
  ...over,
});

const chunks = <T>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

describe.each(engines())('import ($name)', ({ name }) => {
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
    const tables = {
      items: sql`items`,
      list_entries: sql`list_entries`,
      import_batches: sql`import_batches`,
    };
    const count = async (table: keyof typeof tables, where = sql`1 = 1`) =>
      Number(
        (await h.db.one<{ n: number | string }>(sql`SELECT count(*) AS n FROM ${tables[table]} WHERE ${where}`))!.n,
      );
    return { h, as, count };
  }

  const batch = (rows: ImportRow[], importId = crypto.randomUUID(), batchNo = 0) => ({
    importId,
    batchNo,
    currency: 'EUR',
    rows,
  });

  it('imports the fixture into an empty closet', async () => {
    const { h, as, count } = await setup();
    const oc = as(1);
    expect(await closetIsEmpty(oc)).toBe(true);
    const importId = crypto.randomUUID();
    let created = 0;
    for (const [batchNo, rows] of chunks(fixtureRows, 25).entries()) {
      created += (await importIntoCloset(oc, batch(rows, importId, batchNo))).created;
    }
    expect(created).toBe(60);
    expect(await count('items')).toBe(60);
    expect(await closetIsEmpty(oc)).toBe(false);

    const categories = await h.db.all<{ name: string }>(sql`SELECT name FROM categories`);
    const expected = new Set(fixtureRows.map((r) => r.category).filter(Boolean));
    expect(categories.map((c) => c.name).sort()).toEqual([...expected].sort());
    const backpack = await h.db.one<{ price_cent: number | string; price_currency: string; weight_cg: number | string }>(
      sql`SELECT price_cent, price_currency, weight_cg FROM items WHERE name = 'Backpack'`,
    );
    expect(backpack).toMatchObject({ price_currency: 'EUR' });
    expect(Number(backpack!.price_cent)).toBe(13100);
  });

  it('list import matches existing items and creates missing ones', async () => {
    const { as, count } = await setup();
    const oc = as(1);
    const importId = crypto.randomUUID();
    for (const [batchNo, rows] of chunks(fixtureRows, 25).entries()) {
      await importIntoCloset(oc, batch(rows, importId, batchNo));
    }
    const listId = await insertList(oc.db, 1);
    const [a, b] = fixtureRows;
    const result = await importIntoList(
      oc,
      {
        ...batch([
          row({ name: ` ${a!.name.toUpperCase()} `, category: a!.category.toLowerCase(), quantity: 2 }),
          row({ name: b!.name, category: b!.category }),
          row({ name: 'Brand new thing', category: 'Außen' }),
        ]),
        listId,
      },
    );
    expect(result).toEqual({ created: 1, matched: 2, duplicate: false });
    expect(await count('items')).toBe(61);
    expect(await count('list_entries', sql`list_id = ${listId}`)).toBe(3);
  });

  it('worn row sets worn_quantity to quantity and overwrites an existing entry', async () => {
    const { h, as } = await setup();
    const oc = as(1);
    const listId = await insertList(h.db, 1);
    await importIntoList(oc, { ...batch([row({ name: 'Jacket', quantity: 3, worn: true }), row({ name: 'Tent' })]), listId });
    const entries = () =>
      h.db.all<{ name: string; quantity: number | string; worn_quantity: number | string }>(
        sql`SELECT i.name AS name, e.quantity AS quantity, e.worn_quantity AS worn_quantity
            FROM list_entries e JOIN items i ON i.id = e.item_id ORDER BY i.name`,
      );
    expect((await entries()).map((e) => [e.name, Number(e.quantity), Number(e.worn_quantity)])).toEqual([
      ['Jacket', 3, 3],
      ['Tent', 1, 0],
    ]);
    const second = await importIntoList(oc, { ...batch([row({ name: 'Jacket', quantity: 2 })]), listId });
    expect(second).toMatchObject({ created: 0, matched: 1 });
    expect((await entries()).map((e) => [e.name, Number(e.quantity), Number(e.worn_quantity)])[0]).toEqual(['Jacket', 2, 0]);
  });

  it('reuses one new item for duplicates within a batch and skips archived items', async () => {
    const { h, as, count } = await setup();
    const oc = as(1);
    const closetId = await insertCloset(h.db, 1);
    await h.db.run(
      sql`INSERT INTO items (id, closet_id, name, archived, created_at, updated_at)
          VALUES (${crypto.randomUUID()}, ${closetId}, 'Old', ${name === 'postgres' ? true : 1}, 1, 1)`,
    );
    const listId = await insertList(h.db, 1);
    const result = await importIntoList(oc, {
      ...batch([row({ name: 'Old' }), row({ name: 'Mug', quantity: 1 }), row({ name: 'mug', quantity: 4 })]),
      listId,
    });
    expect(result).toMatchObject({ created: 2, matched: 1 });
    expect(await count('items')).toBe(3);
    expect(await count('list_entries', sql`list_id = ${listId}`)).toBe(2);
  });

  it('matches existing items and categories with non-ASCII letters case-insensitively', async () => {
    const { h, as, count } = await setup();
    const oc = as(1);
    const closetId = await insertCloset(h.db, 1);
    const outside = crypto.randomUUID();
    const oil = crypto.randomUUID();
    await h.db.run(sql`INSERT INTO categories (id, closet_id, name, sort_order) VALUES (${outside}, ${closetId}, 'Außen', 0)`);
    await h.db.run(sql`INSERT INTO categories (id, closet_id, name, sort_order) VALUES (${oil}, ${closetId}, 'Öl', 1)`);
    await h.db.run(
      sql`INSERT INTO items (id, closet_id, category_id, name, created_at, updated_at)
          VALUES (${crypto.randomUUID()}, ${closetId}, ${outside}, 'Überjacke', 1, 1)`,
    );
    const listId = await insertList(h.db, 1);
    const result = await importIntoList(oc, {
      ...batch([row({ name: 'Überjacke', category: 'Außen' }), row({ name: 'Flasche', category: 'öl' })]),
      listId,
    });
    expect(result).toMatchObject({ created: 1, matched: 1 });
    expect(await count('items')).toBe(2);
    const cats = await h.db.all<{ name: string }>(sql`SELECT name FROM categories ORDER BY name`);
    expect(cats.map((c) => c.name)).toEqual(['Außen', 'Öl']);
    const bottle = await h.db.one<{ category_id: string }>(sql`SELECT category_id FROM items WHERE name = 'Flasche'`);
    expect(bottle!.category_id).toBe(oil);
  });

  it('repeated batch is not applied twice', async () => {
    const { as, count } = await setup();
    const oc = as(1);
    const payload = batch([row({ name: 'A' }), row({ name: 'B', category: 'Cat' })]);
    expect(await importIntoCloset(oc, payload)).toEqual({ created: 2, matched: 0, duplicate: false });
    expect(await importIntoCloset(oc, payload)).toEqual({ created: 0, matched: 0, duplicate: true });
    expect(await count('items')).toBe(2);
    expect(await count('import_batches')).toBe(1);
    const other = await importIntoCloset(oc, { ...payload, batchNo: 1 });
    expect(other.duplicate).toBe(false);
    expect(await count('items')).toBe(4);
  });

  it('releases the batch claim when the write fails so a retry succeeds', async () => {
    const { h, as, count } = await setup();
    const oc = as(1);
    const failing: OpContext = {
      ...oc,
      db: new Proxy(oc.db, {
        get(target, prop, receiver) {
          if (prop === 'tx') return () => Promise.reject(new Error('boom'));
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      }),
    };
    const payload = batch([row({ name: 'A' })]);
    await expect(importIntoCloset(failing, payload)).rejects.toThrow('boom');
    expect(await count('import_batches')).toBe(0);
    expect(await importIntoCloset(oc, payload)).toMatchObject({ created: 1, duplicate: false });
    expect(h).toBeDefined();
  });

  it('list grantee imports into the shared list with new items in the grantee own closet', async () => {
    const { h, as, count } = await setup();
    const ownerCloset = await insertCloset(h.db, 1);
    const listId = await insertList(h.db, 1);
    await insertGrant(h.db, 'list', listId, 2);
    const oc = as(2);
    const result = await importIntoList(oc, { ...batch([row({ name: 'Stove' })]), listId });
    expect(result).toMatchObject({ created: 1, matched: 0 });
    const item = await h.db.one<{ closet_id: string }>(sql`SELECT closet_id FROM items WHERE name = 'Stove'`);
    const granteeCloset = await h.db.one<{ id: string }>(sql`SELECT id FROM closets WHERE owner_id = 2`);
    expect(item!.closet_id).toBe(granteeCloset!.id);
    expect(item!.closet_id).not.toBe(ownerCloset);
    expect(await count('list_entries', sql`list_id = ${listId}`)).toBe(1);
    await expect(importIntoList(as(3), { ...batch([row({ name: 'X' })]), listId })).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('rejects more than 25 rows and invalid rows', async () => {
    const { as, count } = await setup();
    const oc = as(1);
    const many = Array.from({ length: 26 }, (_, i) => row({ name: `Item ${i}` }));
    await expect(importIntoCloset(oc, batch(many))).rejects.toMatchObject({ code: 'bad_request' });
    for (const bad of [
      row({ name: '  ' }),
      row({ name: 'x', quantity: 0 }),
      row({ name: 'x', quantity: 1001 }),
      row({ name: 'x', weightCg: 1e9 }),
      row({ name: 'x', priceCents: -1 }),
      row({ name: 'x', url: 'ftp://x' }),
      row({ name: 'x', category: 'c'.repeat(201) }),
    ]) {
      await expect(importIntoCloset(oc, batch([bad]))).rejects.toMatchObject({ code: 'bad_request' });
    }
    await expect(importIntoCloset(oc, { ...batch([row({ name: 'x' })]), currency: 'eur' })).rejects.toMatchObject({
      code: 'bad_request',
    });
    expect(await count('items')).toBe(0);
    expect(await count('import_batches')).toBe(0);
  });

  it('registers the import ops', async () => {
    const { h } = await setup();
    const call = (op: string, input: unknown) =>
      ops
        .find((o) => o.name === op)!
        .run({ user: { id: 1, username: 'u1' }, body: { input } } as never, h.ctx, h.db, Date.now);
    expect(await call('closetIsEmpty', undefined)).toBe(true);
    expect(await call('importIntoCloset', batch([row({ name: 'A' })]))).toMatchObject({ created: 1 });
    expect(await call('closetIsEmpty', undefined)).toBe(false);
  });
});
