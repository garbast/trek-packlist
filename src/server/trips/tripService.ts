import { assert, canEditList } from '../access';
import { displayNames, rememberUser } from '../actor';
import { sql } from '../db/sql';
import { withHostRetry, isRateLimited } from '../host/retry';
import { AppError } from '../http/errors';
import type { OpContext } from '../http/ops';
import { myLists } from '../lists/listService';
import { RateTable } from '../money/rates';
import { buildListView } from '../view/listView';
import type { MemberOverview, PackViewResult } from '../../shared/types';

export interface TripMember {
  userId: number;
  name: string;
}

/**
 * Owner first, then the other members ordered by name. The host binds the real user to
 * these reads, so a non-member (or a missing trip) is refused here.
 */
export async function tripMembers(oc: OpContext, tripId: number): Promise<TripMember[]> {
  const { ctx, db, now } = oc;
  let ownerId: number;
  let rows: Awaited<ReturnType<typeof ctx.trips.members>>;
  try {
    const trip = await withHostRetry(() => ctx.trips.getById(tripId));
    if (!trip || typeof trip.user_id !== 'number') throw new Error('trip without owner');
    ownerId = trip.user_id;
    rows = await withHostRetry(() => ctx.trips.members(tripId));
  } catch (err) {
    // A persisting rate limit is a host condition, not a membership verdict.
    if (isRateLimited(err)) throw err;
    throw new AppError('forbidden', 'not allowed: access trip');
  }
  for (const m of rows) {
    await rememberUser(db, { id: m.id, username: m.username ?? '', display_name: m.display_name ?? null }, now());
  }
  try {
    const owner = await withHostRetry(() => ctx.users.getById(ownerId));
    if (owner) {
      await rememberUser(db, { id: owner.id, username: owner.username ?? '', display_name: owner.display_name ?? null }, now());
    }
  } catch {
    // The owner's name stays whatever the cache holds.
  }
  const others = rows.filter((m) => m.id !== ownerId).map((m) => m.id);
  const names = await displayNames(db, [ownerId, ...others]);
  const members = others
    .map((userId) => ({ userId, name: names.get(userId) ?? `#${userId}` }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.userId - b.userId);
  return [{ userId: ownerId, name: names.get(ownerId) ?? `#${ownerId}` }, ...members];
}

export async function assertTripMember(oc: OpContext, tripId: number, userId: number): Promise<TripMember[]> {
  const members = await tripMembers(oc, tripId);
  assert(members.some((m) => m.userId === userId), 'access trip');
  return members;
}

interface Assignment {
  listId: string;
  listName: string;
}

const assignmentsOf = async (oc: OpContext, tripId: number): Promise<Map<number, Assignment>> => {
  const rows = await oc.db.all<{ user_id: number | string; list_id: string; name: string }>(
    sql`SELECT a.user_id AS user_id, a.list_id AS list_id, l.name AS name
        FROM assignments a JOIN lists l ON l.id = a.list_id
        WHERE a.trip_id = ${tripId}`,
  );
  return new Map(rows.map((r) => [Number(r.user_id), { listId: r.list_id, listName: r.name }]));
};

const packedItemIds = async (oc: OpContext, tripId: number, userId: number, listId: string): Promise<string[]> =>
  (
    await oc.db.all<{ item_id: string }>(
      sql`SELECT p.item_id AS item_id
          FROM packed p JOIN list_entries e ON e.item_id = p.item_id AND e.list_id = ${listId}
          WHERE p.trip_id = ${tripId} AND p.user_id = ${userId}
          ORDER BY p.item_id`,
    )
  ).map((r) => r.item_id);

export async function tripOverview(oc: OpContext, tripId: number): Promise<{ members: MemberOverview[] }> {
  const members = await assertTripMember(oc, tripId, oc.actor.userId);
  const assignments = await assignmentsOf(oc, tripId);
  const out: MemberOverview[] = [];
  for (const m of members) {
    const a = assignments.get(m.userId);
    if (!a) {
      out.push({ userId: m.userId, name: m.name, assignment: null, progress: null });
      continue;
    }
    const available = await canEditList(oc.db, m.userId, a.listId);
    let progress: MemberOverview['progress'] = null;
    if (available) {
      const total = await oc.db.one<{ n: number | string }>(
        sql`SELECT count(*) AS n FROM list_entries WHERE list_id = ${a.listId}`,
      );
      progress = {
        packed: (await packedItemIds(oc, tripId, m.userId, a.listId)).length,
        total: Number(total?.n ?? 0),
      };
    }
    out.push({ userId: m.userId, name: m.name, assignment: { ...a, available }, progress });
  }
  return { members: out };
}

export async function packView(oc: OpContext, tripId: number, memberId: number): Promise<PackViewResult> {
  const viewer = oc.actor.userId;
  const members = await assertTripMember(oc, tripId, viewer);
  const member = members.find((m) => m.userId === memberId);
  if (!member) throw new AppError('not_found', 'Trip member not found');
  const base = { memberId, memberName: member.name, canChange: memberId === viewer };
  const assignment = (await assignmentsOf(oc, tripId)).get(memberId);
  if (!assignment) {
    return { ...base, canTick: false, state: 'none', list: null, packedItemIds: [] };
  }
  if (!(await canEditList(oc.db, memberId, assignment.listId))) {
    return { ...base, canTick: false, state: 'unavailable', list: null, packedItemIds: [] };
  }
  const rates = await RateTable.load(oc.ctx, oc.actor.currency);
  const list = await buildListView(oc, assignment.listId, { userId: viewer, currency: oc.actor.currency }, rates);
  return {
    ...base,
    canTick: memberId === viewer,
    state: 'ok',
    list,
    packedItemIds: await packedItemIds(oc, tripId, memberId, assignment.listId),
  };
}

export async function assignList(oc: OpContext, tripId: number, listId: string): Promise<{ ok: true }> {
  const { db, actor } = oc;
  await assertTripMember(oc, tripId, actor.userId);
  assert(await canEditList(db, actor.userId, listId), 'use list');
  await db.run(
    sql`INSERT INTO assignments (trip_id, user_id, list_id) VALUES (${tripId}, ${actor.userId}, ${listId})
        ON CONFLICT (trip_id, user_id) DO UPDATE SET list_id = excluded.list_id`,
  );
  return { ok: true };
}

export async function setPacked(
  oc: OpContext,
  tripId: number,
  itemId: string,
  packed: boolean,
): Promise<{ ok: true }> {
  const { db, actor } = oc;
  await assertTripMember(oc, tripId, actor.userId);
  const assignment = (await assignmentsOf(oc, tripId)).get(actor.userId);
  assert(assignment !== undefined, 'pack without an assigned list');
  assert(await canEditList(db, actor.userId, assignment.listId), 'use assigned list');
  const entry = await db.one<{ one: number }>(
    sql`SELECT 1 AS one FROM list_entries WHERE list_id = ${assignment.listId} AND item_id = ${itemId}`,
  );
  if (entry === null) throw new AppError('bad_request', 'Item is not in the assigned list');
  await db.run(
    packed
      ? sql`INSERT INTO packed (trip_id, user_id, item_id) VALUES (${tripId}, ${actor.userId}, ${itemId})
            ON CONFLICT (trip_id, user_id, item_id) DO NOTHING`
      : sql`DELETE FROM packed WHERE trip_id = ${tripId} AND user_id = ${actor.userId} AND item_id = ${itemId}`,
  );
  return { ok: true };
}

export async function assignableLists(
  oc: OpContext,
): Promise<Array<{ id: string; name: string; ownerName: string }>> {
  return (await myLists(oc)).map((l) => ({ id: l.id, name: l.name, ownerName: l.ownerName }));
}
