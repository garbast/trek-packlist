import { sql, type Db } from '../../src/server/db/sql';

const bool = (db: Db, value: boolean): boolean | number =>
  db.dialect === 'postgres' ? value : value ? 1 : 0;

export async function insertCloset(db: Db, ownerId: number): Promise<string> {
  const id = crypto.randomUUID();
  await db.run(sql`INSERT INTO closets (id, owner_id, created_at) VALUES (${id}, ${ownerId}, ${Date.now()})`);
  return id;
}

export async function insertItem(
  db: Db,
  closetId: string,
  opts: { name?: string; archived?: boolean } = {},
): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await db.run(
    sql`INSERT INTO items (id, closet_id, name, archived, created_at, updated_at)
        VALUES (${id}, ${closetId}, ${opts.name ?? 'Item'}, ${bool(db, opts.archived ?? false)}, ${now}, ${now})`,
  );
  return id;
}

export async function insertList(db: Db, ownerId: number, name = 'List'): Promise<string> {
  const id = crypto.randomUUID();
  const now = Date.now();
  await db.run(
    sql`INSERT INTO lists (id, owner_id, name, created_at, updated_at) VALUES (${id}, ${ownerId}, ${name}, ${now}, ${now})`,
  );
  return id;
}

export async function insertGrant(
  db: Db,
  resourceType: 'list' | 'closet',
  resourceId: string,
  granteeId: number,
): Promise<string> {
  const id = crypto.randomUUID();
  await db.run(
    sql`INSERT INTO grants (id, resource_type, resource_id, grantee_id, created_at)
        VALUES (${id}, ${resourceType}, ${resourceId}, ${granteeId}, ${Date.now()})`,
  );
  return id;
}
