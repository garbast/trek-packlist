import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '../../../src/server/db/migrations';
import { sql } from '../../../src/server/db/sql';
import { engines, makeHarness } from '../../Support/harness';

describe.each(engines())('schema on $name', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  async function harness() {
    const h = await makeHarness({ engine: name });
    closers.push(h.close);
    return h;
  }

  it('creates all tables', async () => {
    const { db } = await harness();
    const inserts = [
      sql`INSERT INTO users (user_id, username, display_name, updated_at) VALUES (${1}, ${'a'}, ${null}, ${10})`,
      sql`INSERT INTO closets (id, owner_id, created_at) VALUES (${'c1'}, ${1}, ${10})`,
      sql`INSERT INTO categories (id, closet_id, name, sort_order) VALUES (${'k1'}, ${'c1'}, ${'Shelter'}, ${0})`,
      sql`INSERT INTO items (id, closet_id, category_id, name, created_at, updated_at) VALUES (${'i1'}, ${'c1'}, ${null}, ${'Tent'}, ${10}, ${10})`,
      sql`INSERT INTO lists (id, owner_id, name, created_at, updated_at) VALUES (${'l1'}, ${1}, ${'Trip'}, ${10}, ${10})`,
      sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at) VALUES (${'l1'}, ${'i1'}, ${1}, ${0}, ${10})`,
      sql`INSERT INTO grants (id, resource_type, resource_id, grantee_id, created_at) VALUES (${'g1'}, ${'list'}, ${'l1'}, ${2}, ${10})`,
      sql`INSERT INTO share_codes (code_hash, resource_type, resource_id, created_by, expires_at) VALUES (${'h'}, ${'list'}, ${'l1'}, ${1}, ${20})`,
      sql`INSERT INTO assignments (trip_id, user_id, list_id) VALUES (${5}, ${1}, ${'l1'})`,
      sql`INSERT INTO packed (trip_id, user_id, item_id) VALUES (${5}, ${1}, ${'i1'})`,
      sql`INSERT INTO import_batches (import_id, batch_no, user_id, created_at) VALUES (${'imp'}, ${1}, ${1}, ${10})`,
    ];
    for (const insert of inserts) await db.run(insert);

    const selects = {
      users: sql`SELECT * FROM users`,
      closets: sql`SELECT * FROM closets`,
      categories: sql`SELECT * FROM categories`,
      items: sql`SELECT * FROM items`,
      lists: sql`SELECT * FROM lists`,
      list_entries: sql`SELECT * FROM list_entries`,
      grants: sql`SELECT * FROM grants`,
      share_codes: sql`SELECT * FROM share_codes`,
      assignments: sql`SELECT * FROM assignments`,
      packed: sql`SELECT * FROM packed`,
      import_batches: sql`SELECT * FROM import_batches`,
    };
    for (const [table, select] of Object.entries(selects)) {
      expect(await db.all(select), table).toHaveLength(1);
    }
  });

  it('applies column defaults and returns typed values', async () => {
    const { db } = await harness();
    await db.run(
      sql`INSERT INTO items (id, closet_id, name, created_at, updated_at) VALUES (${'i1'}, ${'c1'}, ${'Tent'}, ${1_700_000_000_000}, ${1})`,
    );
    const item = await db.one<{ weight_cg: number; archived: boolean | number; created_at: number }>(
      sql`SELECT weight_cg, archived, created_at FROM items WHERE id = ${'i1'}`,
    );
    expect(item?.weight_cg).toBe(0);
    expect(Boolean(item?.archived)).toBe(false);
    expect(item?.created_at).toBe(1_700_000_000_000);
  });

  it('adds the share_codes claim_id column', async () => {
    const { db } = await harness();
    await db.run(
      sql`INSERT INTO share_codes (code_hash, resource_type, resource_id, created_by, expires_at, claim_id)
          VALUES (${'h'}, ${'list'}, ${'l1'}, ${1}, ${20}, ${'nonce'})`,
    );
    expect(await db.one(sql`SELECT claim_id FROM share_codes`)).toEqual({ claim_id: 'nonce' });
  });

  it('is idempotent', async () => {
    const { db } = await harness();
    await expect(migrate(db)).resolves.toBeUndefined();
    await expect(migrate(db)).resolves.toBeUndefined();
  });
});
