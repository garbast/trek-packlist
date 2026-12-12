import { sql, type Db, type SqlFragment } from './db/sql';
import { AppError } from './http/errors';

const exists = async (db: Db, f: SqlFragment): Promise<boolean> =>
  (await db.one<{ one: number }>(f)) !== null;

/** Closet `c` is visible to `userId`: owner, closet grant, or a grant on any list of the closet owner. */
const closetVisible = (userId: number) => sql`(
  c.owner_id = ${userId}
  OR EXISTS (SELECT 1 FROM grants g
             WHERE g.resource_type = 'closet' AND g.resource_id = c.id AND g.grantee_id = ${userId})
  OR EXISTS (SELECT 1 FROM grants g JOIN lists l ON l.id = g.resource_id
             WHERE g.resource_type = 'list' AND g.grantee_id = ${userId} AND l.owner_id = c.owner_id)
)`;

const closetEditable = (userId: number) => sql`(
  c.owner_id = ${userId}
  OR EXISTS (SELECT 1 FROM grants g
             WHERE g.resource_type = 'closet' AND g.resource_id = c.id AND g.grantee_id = ${userId})
)`;

export const listEditable = (userId: number) => sql`(
  l.owner_id = ${userId}
  OR EXISTS (SELECT 1 FROM grants g
             WHERE g.resource_type = 'list' AND g.resource_id = l.id AND g.grantee_id = ${userId})
)`;

export const canViewCloset = (db: Db, userId: number, closetId: string): Promise<boolean> =>
  exists(db, sql`SELECT 1 AS one FROM closets c WHERE c.id = ${closetId} AND ${closetVisible(userId)}`);

export const canEditCloset = (db: Db, userId: number, closetId: string): Promise<boolean> =>
  exists(db, sql`SELECT 1 AS one FROM closets c WHERE c.id = ${closetId} AND ${closetEditable(userId)}`);

export const isClosetOwner = (db: Db, userId: number, closetId: string): Promise<boolean> =>
  exists(db, sql`SELECT 1 AS one FROM closets c WHERE c.id = ${closetId} AND c.owner_id = ${userId}`);

export const canEditList = (db: Db, userId: number, listId: string): Promise<boolean> =>
  exists(db, sql`SELECT 1 AS one FROM lists l WHERE l.id = ${listId} AND ${listEditable(userId)}`);

export const isListOwner = (db: Db, userId: number, listId: string): Promise<boolean> =>
  exists(db, sql`SELECT 1 AS one FROM lists l WHERE l.id = ${listId} AND l.owner_id = ${userId}`);

export async function canAddItemToList(
  db: Db,
  userId: number,
  listId: string,
  itemId: string,
): Promise<boolean> {
  const row = await db.one<{ archived: boolean | number }>(
    sql`SELECT i.archived AS archived
        FROM items i
        JOIN closets c ON c.id = i.closet_id
        JOIN lists l ON l.id = ${listId}
        WHERE i.id = ${itemId} AND ${listEditable(userId)}
          AND (c.owner_id = l.owner_id OR ${closetEditable(userId)})`,
  );
  return row !== null && !Boolean(row.archived);
}

export function assert(cond: boolean, what: string): asserts cond {
  if (!cond) throw new AppError('forbidden', `not allowed: ${what}`);
}
