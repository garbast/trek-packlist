import { afterEach, describe, expect, it } from 'vitest';
import { sql } from '../../../src/server/db/sql';
import type { OpContext } from '../../../src/server/http/ops';
import { assertTripMember, tripMembers } from '../../../src/server/trips/tripService';
import { engines, makeHarness } from '../../Support/harness';

describe.each(engines())('tripMembers ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup(actingUserId: number) {
    const h = await makeHarness({
      engine: name,
      grants: ['db:own', 'db:read:trips', 'db:read:users'],
      actingUserId,
      trips: { 10: { members: [1, 2, 3], data: { id: 10, user_id: 1 } } },
      users: {
        1: { id: 1, username: 'olly', display_name: 'Olly' },
        2: { id: 2, username: 'zed', display_name: null },
        3: { id: 3, username: 'amy', display_name: 'Amy' },
      },
    });
    closers.push(h.close);
    const oc: OpContext = {
      ctx: h.ctx,
      db: h.db,
      actor: { userId: actingUserId, username: '', currency: 'EUR' },
      now: () => 1_700_000_000_000,
    };
    return { h, oc };
  }

  it('puts the owner first, lists each member once and orders the rest by name', async () => {
    const { oc } = await setup(2);
    expect(await tripMembers(oc, 10)).toEqual([
      { userId: 1, name: 'Olly' },
      { userId: 3, name: 'Amy' },
      { userId: 2, name: 'zed' },
    ]);
  });

  it('caches member names', async () => {
    const { h, oc } = await setup(1);
    await tripMembers(oc, 10);
    const row = await h.db.one<{ display_name: string }>(sql`SELECT display_name FROM users WHERE user_id = 3`);
    expect(row?.display_name).toBe('Amy');
  });

  it('refuses non-members and unknown trips', async () => {
    const { oc } = await setup(9);
    await expect(tripMembers(oc, 10)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(assertTripMember(oc, 99, 9)).rejects.toMatchObject({ code: 'forbidden' });
  });

  // Fast ticking makes the host refuse plugin reads for its per-plugin rate limit; that
  // is a transient host condition, never a membership verdict.
  const rateLimited = () => new Error('HOST_ERROR: rate limit exceeded');

  it('retries trip reads the host refused for its rate limit', async () => {
    const { h, oc } = await setup(2);
    let refusals = 1;
    const trips = {
      ...h.ctx.trips,
      getById: async (id: number) => {
        if (refusals-- > 0) throw rateLimited();
        return h.ctx.trips.getById(id);
      },
      members: (id: number) => h.ctx.trips.members(id),
    } as typeof h.ctx.trips;
    const members = await tripMembers({ ...oc, ctx: { ...h.ctx, trips } }, 10);
    expect(members.map((m) => m.userId)).toEqual([1, 3, 2]);
  });

  it('does not report a persisting host rate limit as forbidden', async () => {
    const { h, oc } = await setup(2);
    const trips = {
      ...h.ctx.trips,
      getById: async () => {
        throw rateLimited();
      },
      members: (id: number) => h.ctx.trips.members(id),
    } as typeof h.ctx.trips;
    const failure = await tripMembers({ ...oc, ctx: { ...h.ctx, trips } }, 10).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as { code?: string }).code).not.toBe('forbidden');
  }, 10_000);
});
