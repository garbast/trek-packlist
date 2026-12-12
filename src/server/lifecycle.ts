import { sql, type Db } from './db/sql';

const ownedClosets = (userId: number) => sql`(SELECT id FROM closets WHERE owner_id = ${userId})`;
const ownedLists = (userId: number) => sql`(SELECT id FROM lists WHERE owner_id = ${userId})`;
const ownedItems = (userId: number) =>
  sql`(SELECT id FROM items WHERE closet_id IN ${ownedClosets(userId)})`;

/**
 * GDPR erasure. Idempotent: every statement is a set-based delete, so a retry (or an unknown
 * user) is a no-op. Rows that later subqueries rely on are deleted last, all in one tx.
 */
export async function deleteUserData(db: Db, userId: number): Promise<void> {
  await db.tx([
    sql`DELETE FROM packed WHERE user_id = ${userId}`,
    sql`DELETE FROM packed WHERE EXISTS (
          SELECT 1 FROM assignments a
          WHERE a.trip_id = packed.trip_id AND a.user_id = packed.user_id
            AND a.list_id IN ${ownedLists(userId)})`,
    sql`DELETE FROM packed WHERE item_id IN ${ownedItems(userId)}`,
    sql`DELETE FROM assignments WHERE user_id = ${userId} OR list_id IN ${ownedLists(userId)}`,
    sql`DELETE FROM list_entries WHERE list_id IN ${ownedLists(userId)} OR item_id IN ${ownedItems(userId)}`,
    sql`DELETE FROM grants
        WHERE grantee_id = ${userId}
           OR (resource_type = 'list' AND resource_id IN ${ownedLists(userId)})
           OR (resource_type = 'closet' AND resource_id IN ${ownedClosets(userId)})`,
    sql`DELETE FROM share_codes
        WHERE created_by = ${userId}
           OR (resource_type = 'list' AND resource_id IN ${ownedLists(userId)})
           OR (resource_type = 'closet' AND resource_id IN ${ownedClosets(userId)})`,
    sql`DELETE FROM items WHERE closet_id IN ${ownedClosets(userId)}`,
    sql`DELETE FROM categories WHERE closet_id IN ${ownedClosets(userId)}`,
    sql`DELETE FROM lists WHERE owner_id = ${userId}`,
    sql`DELETE FROM closets WHERE owner_id = ${userId}`,
    sql`DELETE FROM import_batches WHERE user_id = ${userId}`,
    sql`DELETE FROM users WHERE user_id = ${userId}`,
  ]);
}

type Row = Record<string, unknown>;

const NUMERIC = new Set([
  'owner_id', 'created_at', 'updated_at', 'sort_order', 'weight_cg', 'price_cent', 'quantity',
  'worn_quantity', 'added_at', 'grantee_id', 'trip_id', 'user_id',
]);
const BOOLEAN = new Set(['archived']);

/** Makes driver-specific values (bigint strings, 0/1 booleans) plain JSON. */
function normalize(row: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) out[key] = null;
    else if (BOOLEAN.has(key)) out[key] = value === true || value === 1 || value === '1' || value === 't';
    else if (NUMERIC.has(key)) out[key] = Number(value);
    else out[key] = value;
  }
  return out;
}

export interface UserExport {
  closet: Row | null;
  categories: Row[];
  items: Row[];
  lists: Row[];
  entries: Row[];
  grants: Row[];
  assignments: Row[];
  packed: Row[];
}

export async function exportUserData(db: Db, userId: number): Promise<UserExport> {
  const all = async (f: ReturnType<typeof sql>) => (await db.all<Row>(f)).map(normalize);
  const closet = await all(sql`SELECT * FROM closets WHERE owner_id = ${userId}`);
  return {
    closet: closet[0] ?? null,
    categories: await all(
      sql`SELECT * FROM categories WHERE closet_id IN ${ownedClosets(userId)} ORDER BY sort_order, id`,
    ),
    items: await all(sql`SELECT * FROM items WHERE closet_id IN ${ownedClosets(userId)} ORDER BY id`),
    lists: await all(sql`SELECT * FROM lists WHERE owner_id = ${userId} ORDER BY id`),
    entries: await all(
      sql`SELECT * FROM list_entries WHERE list_id IN ${ownedLists(userId)} ORDER BY list_id, item_id`,
    ),
    grants: await all(
      sql`SELECT * FROM grants
          WHERE grantee_id = ${userId}
             OR (resource_type = 'list' AND resource_id IN ${ownedLists(userId)})
             OR (resource_type = 'closet' AND resource_id IN ${ownedClosets(userId)})
          ORDER BY id`,
    ),
    assignments: await all(sql`SELECT * FROM assignments WHERE user_id = ${userId} ORDER BY trip_id`),
    packed: await all(sql`SELECT * FROM packed WHERE user_id = ${userId} ORDER BY trip_id, item_id`),
  };
}

export async function onTripDeleted(db: Db, tripId: number): Promise<void> {
  await db.tx([
    sql`DELETE FROM packed WHERE trip_id = ${tripId}`,
    sql`DELETE FROM assignments WHERE trip_id = ${tripId}`,
  ]);
}
