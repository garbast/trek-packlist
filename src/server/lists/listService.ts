import type { z } from 'zod';
import { displayNames } from '../actor';
import { assert, canAddItemToList, canEditList, isListOwner } from '../access';
import { sql, type SqlFragment } from '../db/sql';
import { withHostRetry } from '../host/retry';
import { AppError } from '../http/errors';
import type { OpContext } from '../http/ops';
import {
  createListSchema,
  addEntrySchema,
  entryRef,
  updateEntrySchema,
  updateListSchema,
  type CreateListInput,
  type AddEntryInput,
  type EntryRef,
  type UpdateEntryInput,
  type UpdateListInput,
} from './listInput';

export interface ListSummary {
  id: string;
  name: string;
  ownerId: number;
  ownerName: string;
  isOwn: boolean;
  entryCount: number;
}

const TX_CHUNK = 99;
const MAX_NAME = 200;
const COPY_SUFFIX = ' (copy)';

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new AppError(
    'bad_request',
    parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; '),
  );
}

const byName = (a: { name: string; id: string }, b: { name: string; id: string }): number =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export async function myLists(oc: OpContext): Promise<ListSummary[]> {
  const { db, actor } = oc;
  const rows = await db.all<{ id: string; name: string; owner_id: number | string; n: number | string }>(
    sql`SELECT l.id AS id, l.name AS name, l.owner_id AS owner_id,
               (SELECT count(*) FROM list_entries e WHERE e.list_id = l.id) AS n
        FROM lists l
        WHERE l.owner_id = ${actor.userId}
           OR EXISTS (SELECT 1 FROM grants g
                      WHERE g.resource_type = 'list' AND g.resource_id = l.id AND g.grantee_id = ${actor.userId})`,
  );
  const names = await displayNames(db, [actor.userId, ...rows.map((r) => Number(r.owner_id))]);
  const lists: ListSummary[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    ownerId: Number(r.owner_id),
    ownerName: names.get(Number(r.owner_id)) ?? '',
    isOwn: Number(r.owner_id) === actor.userId,
    entryCount: Number(r.n),
  }));
  return [...lists.filter((l) => l.isOwn).sort(byName), ...lists.filter((l) => !l.isOwn).sort(byName)];
}

export async function createList(oc: OpContext, input: CreateListInput): Promise<{ id: string }> {
  const { db, actor, now } = oc;
  const data = parse(createListSchema, input);
  const id = crypto.randomUUID();
  await db.run(
    sql`INSERT INTO lists (id, owner_id, name, description, created_at, updated_at)
        VALUES (${id}, ${actor.userId}, ${data.name}, ${data.description ?? ''}, ${now()}, ${now()})`,
  );
  return { id };
}

export async function updateList(oc: OpContext, input: UpdateListInput): Promise<void> {
  const { db, actor, now } = oc;
  const data = parse(updateListSchema, input);
  assert(await canEditList(db, actor.userId, data.id), 'edit list');
  const sets: SqlFragment[] = [sql`updated_at = ${now()}`];
  if (data.name !== undefined) sets.push(sql`name = ${data.name}`);
  if (data.description !== undefined) sets.push(sql`description = ${data.description}`);
  await db.run(sql`UPDATE lists SET ${sql.join(sets)} WHERE id = ${data.id}`);
}

export async function duplicateList(oc: OpContext, input: { id: string }): Promise<{ id: string }> {
  const { db, actor, now } = oc;
  assert(await canEditList(db, actor.userId, input.id), 'edit list');
  const source = await db.one<{ name: string; description: string | null }>(
    sql`SELECT name, description FROM lists WHERE id = ${input.id}`,
  );
  assert(source !== null, 'edit list');
  const entries = await db.all<{ item_id: string; quantity: number | string; worn_quantity: number | string }>(
    sql`SELECT item_id, quantity, worn_quantity FROM list_entries WHERE list_id = ${input.id} ORDER BY item_id`,
  );
  const id = crypto.randomUUID();
  const name = `${source.name}${COPY_SUFFIX}`.slice(0, MAX_NAME);
  const statements: SqlFragment[] = [
    sql`INSERT INTO lists (id, owner_id, name, description, created_at, updated_at)
        VALUES (${id}, ${actor.userId}, ${name}, ${source.description ?? ''}, ${now()}, ${now()})`,
    ...entries.map(
      (e) =>
        sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at)
            VALUES (${id}, ${e.item_id}, ${Number(e.quantity)}, ${Number(e.worn_quantity)}, ${now()})`,
    ),
  ];
  // The list row goes first, so a later failure leaves a partial list rather than orphaned entries.
  for (let i = 0; i < statements.length; i += TX_CHUNK) {
    await db.tx(statements.slice(i, i + TX_CHUNK));
  }
  return { id };
}

export async function addEntry(oc: OpContext, input: AddEntryInput): Promise<void> {
  const { db, actor, now } = oc;
  const { listId, itemId, quantity = 1 } = parse(addEntrySchema, input);
  assert(await canAddItemToList(db, actor.userId, listId, itemId), 'add item to list');
  await db.run(
    sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at)
        VALUES (${listId}, ${itemId}, ${quantity}, 0, ${now()})
        ON CONFLICT (list_id, item_id) DO NOTHING`,
  );
}

export async function updateEntry(oc: OpContext, input: UpdateEntryInput): Promise<void> {
  const { db, actor } = oc;
  const data = parse(updateEntrySchema, input);
  assert(await canEditList(db, actor.userId, data.listId), 'edit list');
  const current = await db.one<{ quantity: number | string; worn_quantity: number | string }>(
    sql`SELECT quantity, worn_quantity FROM list_entries WHERE list_id = ${data.listId} AND item_id = ${data.itemId}`,
  );
  if (!current) throw new AppError('not_found', 'Entry not found');
  const quantity = data.quantity ?? Number(current.quantity);
  if (data.wornQuantity !== undefined && data.wornQuantity > quantity) {
    throw new AppError('bad_request', 'wornQuantity must not exceed quantity');
  }
  const worn = Math.min(data.wornQuantity ?? Number(current.worn_quantity), quantity);
  await db.run(
    sql`UPDATE list_entries SET quantity = ${quantity}, worn_quantity = ${worn}
        WHERE list_id = ${data.listId} AND item_id = ${data.itemId}`,
  );
}

export async function removeEntry(oc: OpContext, input: EntryRef): Promise<void> {
  const { db, actor } = oc;
  const { listId, itemId } = parse(entryRef, input);
  assert(await canEditList(db, actor.userId, listId), 'edit list');
  await db.run(sql`DELETE FROM list_entries WHERE list_id = ${listId} AND item_id = ${itemId}`);
}

export interface ListUsage {
  visibleTrips: Array<{ tripId: number; title: string; members: string[] }>;
  otherTripCount: number;
}

export async function listUsage(oc: OpContext, input: { listId: string }): Promise<ListUsage> {
  const { db, ctx, actor } = oc;
  const { listId } = input;
  assert(await isListOwner(db, actor.userId, listId), 'delete list');
  const rows = await db.all<{ trip_id: number | string; user_id: number | string }>(
    sql`SELECT trip_id, user_id FROM assignments WHERE list_id = ${listId}`,
  );
  const usersByTrip = new Map<number, number[]>();
  for (const r of rows) {
    const tripId = Number(r.trip_id);
    usersByTrip.set(tripId, [...(usersByTrip.get(tripId) ?? []), Number(r.user_id)]);
  }
  const names = await displayNames(db, rows.map((r) => Number(r.user_id)));
  const visibleTrips: ListUsage['visibleTrips'] = [];
  let otherTripCount = 0;
  for (const [tripId, userIds] of [...usersByTrip].sort((a, b) => a[0] - b[0])) {
    try {
      const trip = (await withHostRetry(() => ctx.trips.getById(tripId, actor.userId))) as { title?: unknown; name?: unknown } | null;
      if (!trip) throw new Error('no trip');
      const label = [trip.title, trip.name].find((v): v is string => typeof v === 'string' && v !== '');
      visibleTrips.push({
        tripId,
        title: label ?? `#${tripId}`,
        members: userIds.map((u) => names.get(u) ?? `#${u}`).sort((a, b) => a.localeCompare(b)),
      });
    } catch {
      // Whatever the reason, the owner must not learn anything about this trip beyond its existence.
      otherTripCount += 1;
    }
  }
  return { visibleTrips, otherTripCount };
}

export async function deleteList(oc: OpContext, input: { listId: string }): Promise<void> {
  const { db, actor } = oc;
  const { listId } = input;
  assert(await isListOwner(db, actor.userId, listId), 'delete list');
  await db.tx([
    sql`DELETE FROM packed WHERE EXISTS (
          SELECT 1 FROM assignments a
          WHERE a.list_id = ${listId} AND a.trip_id = packed.trip_id AND a.user_id = packed.user_id)`,
    sql`DELETE FROM assignments WHERE list_id = ${listId}`,
    sql`DELETE FROM list_entries WHERE list_id = ${listId}`,
    sql`DELETE FROM grants WHERE resource_type = 'list' AND resource_id = ${listId}`,
    sql`DELETE FROM share_codes WHERE resource_type = 'list' AND resource_id = ${listId}`,
    sql`DELETE FROM lists WHERE id = ${listId}`,
  ]);
}
