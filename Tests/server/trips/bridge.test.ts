import { createMockHost } from 'trek-plugin-sdk/testing';
import type { PluginContext } from 'trek-plugin-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import plugin from '../../../src/server';
import { sql, type Db } from '../../../src/server/db/sql';
import type { BridgeError, ExportApi } from '../../../src/shared/types';
import manifest from '../../../trek-plugin.json';
import { insertCloset, insertGrant, insertItem, insertList } from '../../Support/fixtures';
import { engines, makeHarness } from '../../Support/harness';

const TRIP = 10;
const SECRET = 's3cret';
const GRANTS = ['db:own', 'db:read:trips', 'db:read:users', 'rates:read'];
const USERS = {
  1: { id: 1, username: 'olly', display_name: 'Olly' },
  2: { id: 2, username: 'zed', display_name: 'Zed' },
  3: { id: 3, username: 'eve', display_name: 'Eve' },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = any;
type AnyExport = (a: unknown, c: PluginContext) => Promise<Res>;
const fns = plugin.exports as unknown as Record<keyof ExportApi, AnyExport>;

describe('manifest', () => {
  it('wires exactly the provided exports', () => {
    expect(Object.keys(plugin.exports ?? {}).sort()).toEqual([...manifest.capabilities.provides].sort());
  });
});

describe.each(engines())('bridge exports ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup(config: Record<string, unknown> = { bridgeSecret: SECRET }) {
    const trips: Record<number, { members: number[]; data: unknown }> = {
      [TRIP]: { members: [1, 2], data: { id: TRIP, user_id: 1 } },
    };
    const opts = { grants: GRANTS, config, trips, users: USERS };
    const h = await makeHarness({ ...opts, engine: name, actingUserId: 1 });
    closers.push(h.close);
    // Same db, different acting user: the host binds the caller for each invocation.
    const ctxAs = (userId: number): PluginContext => ({
      ...createMockHost({ ...opts, actingUserId: userId }).ctx,
      db: h.ctx.db,
    });
    const call = (fn: keyof ExportApi, userId: number, extra: object = {}, secret = SECRET): Promise<Res> =>
      fns[fn]({ secret, userId, currency: 'EUR', ...extra }, ctxAs(userId));
    const db: Db = h.db;
    const closetId = await insertCloset(db, 1);
    const items = [await insertItem(db, closetId), await insertItem(db, closetId), await insertItem(db, closetId)];
    const listId = await insertList(db, 1, 'Alps');
    for (const id of items) {
      await db.run(
        sql`INSERT INTO list_entries (list_id, item_id, quantity, worn_quantity, added_at) VALUES (${listId}, ${id}, 1, 0, ${Date.now()})`,
      );
    }
    return { db, trips, call, listId, items, ctxAs };
  }

  it('refuses all exports without configured secret', async () => {
    const { call } = await setup({});
    for (const fn of ['tripOverview', 'packView', 'assignableLists', 'assignList', 'setPacked'] as const) {
      expect(await call(fn, 1, { tripId: TRIP, memberId: 1, listId: 'x', itemId: 'y', packed: true })).toMatchObject({
        error: 'bridge_not_configured',
      });
    }
    expect(await call('tripOverview', 1, { tripId: TRIP }, '')).toMatchObject({ error: 'bridge_not_configured' });
  });

  it('refuses a wrong secret', async () => {
    const { call } = await setup();
    const r = (await call('tripOverview', 1, { tripId: TRIP }, 'nope')) as BridgeError;
    expect(r.error).toBe('bridge_secret_mismatch');
    expect(await call('assignableLists', 1, {}, 's3cre')).toMatchObject({ error: 'bridge_secret_mismatch' });
  });

  it('rejects malformed arguments', async () => {
    const { call } = await setup();
    expect(await call('tripOverview', 1, { tripId: -1 })).toMatchObject({ error: 'bad_request' });
    expect(await call('tripOverview', 0, { tripId: TRIP })).toMatchObject({ error: 'bad_request' });
    expect(await call('setPacked', 1, { tripId: TRIP, itemId: '', packed: true })).toMatchObject({ error: 'bad_request' });
    expect(await call('setPacked', 1, { tripId: TRIP, itemId: 'a', packed: 'yes' })).toMatchObject({ error: 'bad_request' });
  });

  it('tripOverview lists owner and members with progress', async () => {
    const { call, listId, items } = await setup();
    expect(await call('assignList', 1, { tripId: TRIP, listId })).toEqual({ ok: true });
    expect(await call('setPacked', 1, { tripId: TRIP, itemId: items[0], packed: true })).toEqual({ ok: true });
    const r = await call('tripOverview', 2, { tripId: TRIP });
    expect(r.members).toEqual([
      {
        userId: 1,
        name: 'Olly',
        assignment: { listId, listName: 'Alps', available: true },
        progress: { packed: 1, total: 3 },
      },
      { userId: 2, name: 'Zed', assignment: null, progress: null },
    ]);
  });

  it('stranger gets forbidden', async () => {
    const { call } = await setup();
    expect(await call('tripOverview', 3, { tripId: TRIP })).toMatchObject({ error: 'forbidden' });
    expect(await call('packView', 3, { tripId: TRIP, memberId: 1 })).toMatchObject({ error: 'forbidden' });
    expect(await call('assignList', 3, { tripId: TRIP, listId: 'x' })).toMatchObject({ error: 'forbidden' });
    expect(await call('setPacked', 3, { tripId: TRIP, itemId: 'x', packed: true })).toMatchObject({ error: 'forbidden' });
  });

  it('refuses a caller id that is not a trip member even when the host user is a member', async () => {
    const { ctxAs, listId, items } = await setup();
    const asOutsider = (fn: keyof ExportApi, extra: object) =>
      fns[fn]({ secret: SECRET, userId: 3, currency: 'EUR', ...extra }, ctxAs(1));
    expect(await asOutsider('tripOverview', { tripId: TRIP })).toMatchObject({ error: 'forbidden' });
    expect(await asOutsider('packView', { tripId: TRIP, memberId: 1 })).toMatchObject({ error: 'forbidden' });
    expect(await asOutsider('assignList', { tripId: TRIP, listId })).toMatchObject({ error: 'forbidden' });
    expect(await asOutsider('setPacked', { tripId: TRIP, itemId: items[0], packed: true })).toMatchObject({
      error: 'forbidden',
    });
  });

  it('falls back to EUR for a non-string currency', async () => {
    const { call, listId } = await setup();
    await call('assignList', 1, { tripId: TRIP, listId });
    const r = await call('packView', 1, { tripId: TRIP, memberId: 1, currency: 123 });
    expect(r.state).toBe('ok');
    expect(r.list.totals.price.converted.currency).toBe('EUR');
  });

  it('assignment becomes unavailable after revoking the list grant', async () => {
    const { call, db, listId, items } = await setup();
    const grantId = await insertGrant(db, 'list', listId, 2);
    expect(await call('assignList', 2, { tripId: TRIP, listId })).toEqual({ ok: true });
    expect((await call('tripOverview', 1, { tripId: TRIP })).members[1]).toMatchObject({
      assignment: { listId, available: true },
      progress: { packed: 0, total: 3 },
    });
    await db.run(sql`DELETE FROM grants WHERE id = ${grantId}`);
    expect((await call('tripOverview', 1, { tripId: TRIP })).members[1]).toMatchObject({
      assignment: { listId, listName: 'Alps', available: false },
      progress: null,
    });
    const view = await call('packView', 1, { tripId: TRIP, memberId: 2 });
    expect(view).toMatchObject({ state: 'unavailable', list: null, packedItemIds: [], canTick: false, canChange: false });
    expect(await call('setPacked', 2, { tripId: TRIP, itemId: items[0], packed: true })).toMatchObject({ error: 'forbidden' });
  });

  it('progress ignores deleted items', async () => {
    const { call, db, listId, items } = await setup();
    await call('assignList', 1, { tripId: TRIP, listId });
    await call('setPacked', 1, { tripId: TRIP, itemId: items[0], packed: true });
    await db.run(sql`DELETE FROM list_entries WHERE list_id = ${listId} AND item_id = ${items[0]}`);
    expect((await call('tripOverview', 1, { tripId: TRIP })).members[0].progress).toEqual({ packed: 0, total: 2 });
    expect((await call('packView', 1, { tripId: TRIP, memberId: 1 })).packedItemIds).toEqual([]);
  });

  it('packView returns the list for the caller and the member packed ids', async () => {
    const { call, listId, items } = await setup();
    await call('assignList', 1, { tripId: TRIP, listId });
    await call('setPacked', 1, { tripId: TRIP, itemId: items[1], packed: true });
    const own = await call('packView', 1, { tripId: TRIP, memberId: 1 });
    expect(own).toMatchObject({ memberId: 1, memberName: 'Olly', state: 'ok', canTick: true, canChange: true, packedItemIds: [items[1]] });
    expect(own.list.id).toBe(listId);
    const none = await call('packView', 1, { tripId: TRIP, memberId: 2 });
    expect(none).toMatchObject({ state: 'none', list: null, packedItemIds: [], canTick: false, canChange: false });
    expect(await call('packView', 1, { tripId: TRIP, memberId: 3 })).toMatchObject({ error: 'not_found' });
  });

  it('only the member can tick', async () => {
    const { call, listId, items } = await setup();
    await call('assignList', 1, { tripId: TRIP, listId });
    expect(await call('setPacked', 2, { tripId: TRIP, itemId: items[0], packed: true })).toMatchObject({ error: 'forbidden' });
    expect(await call('packView', 1, { tripId: TRIP, memberId: 1 })).toMatchObject({ packedItemIds: [] });
  });

  it('cannot tick an item that is not in the list', async () => {
    const { call, db, listId } = await setup();
    await call('assignList', 1, { tripId: TRIP, listId });
    const stray = await insertItem(db, await insertCloset(db, 2));
    expect(await call('setPacked', 1, { tripId: TRIP, itemId: stray, packed: true })).toMatchObject({ error: 'bad_request' });
  });

  it('setPacked is idempotent and unticks', async () => {
    const { call, listId, items } = await setup();
    await call('assignList', 1, { tripId: TRIP, listId });
    await call('setPacked', 1, { tripId: TRIP, itemId: items[0], packed: true });
    expect(await call('setPacked', 1, { tripId: TRIP, itemId: items[0], packed: true })).toEqual({ ok: true });
    expect((await call('tripOverview', 1, { tripId: TRIP })).members[0].progress.packed).toBe(1);
    await call('setPacked', 1, { tripId: TRIP, itemId: items[0], packed: false });
    expect((await call('tripOverview', 1, { tripId: TRIP })).members[0].progress.packed).toBe(0);
  });

  it('setPacked without assignment is rejected', async () => {
    const { call, items } = await setup();
    expect(await call('setPacked', 1, { tripId: TRIP, itemId: items[0], packed: true })).toMatchObject({ error: 'forbidden' });
  });

  it('assignList needs edit access to the list and keeps packed rows when switching', async () => {
    const { call, db, listId, items } = await setup();
    expect(await call('assignList', 2, { tripId: TRIP, listId })).toMatchObject({ error: 'forbidden' });
    await call('assignList', 1, { tripId: TRIP, listId });
    await call('setPacked', 1, { tripId: TRIP, itemId: items[0], packed: true });
    const other = await insertList(db, 1, 'Other');
    expect(await call('assignList', 1, { tripId: TRIP, listId: other })).toEqual({ ok: true });
    expect(await call('assignList', 1, { tripId: TRIP, listId })).toEqual({ ok: true });
    expect((await call('tripOverview', 1, { tripId: TRIP })).members[0].progress).toEqual({ packed: 1, total: 3 });
  });

  it('assignableLists returns own and granted lists with owner names', async () => {
    const { call, db, listId } = await setup();
    await db.run(
      sql`INSERT INTO users (user_id, username, display_name, updated_at) VALUES (1, 'olly', 'Olly', ${Date.now()})`,
    );
    const mine = await insertList(db, 2, 'Zed list');
    await insertGrant(db, 'list', listId, 2);
    const r = await call('assignableLists', 2, {});
    expect(r).toEqual([
      { id: mine, name: 'Zed list', ownerName: '#2' },
      { id: listId, name: 'Alps', ownerName: 'Olly' },
    ]);
  });

  it('members removed from the trip disappear from the overview', async () => {
    const { call, trips } = await setup();
    expect((await call('tripOverview', 1, { tripId: TRIP })).members).toHaveLength(2);
    trips[TRIP]!.members = [1];
    const r = await call('tripOverview', 1, { tripId: TRIP });
    expect(r.members.map((m: { userId: number }) => m.userId)).toEqual([1]);
    expect(await call('packView', 1, { tripId: TRIP, memberId: 2 })).toMatchObject({ error: 'not_found' });
  });

  it('never throws out of an export', async () => {
    const { ctxAs } = await setup();
    const broken = { ...ctxAs(1), db: undefined } as unknown as PluginContext;
    const r = await fns.tripOverview({ secret: SECRET, userId: 1, currency: 'EUR', tripId: TRIP }, broken);
    expect(r).toEqual({ error: 'bad_request', message: 'Internal error' });
  });
});

describe('generateBridgeSecret', () => {
  it('returns a 43-char base64url value', async () => {
    const r = await plugin.actions!.generateBridgeSecret!(createMockHost({ actingUserId: 1 }).ctx);
    expect(r).toMatchObject({ ok: true });
    const message = (r as { message: string }).message;
    expect(message.length).toBeLessThanOrEqual(200);
    expect(message).toMatch(/^Bridge secret: [A-Za-z0-9_-]{43} — paste it into both plugins\.$/);
  });
});
