import { afterEach, describe, expect, it } from 'vitest';
import { canEditList } from '../../../src/server/access';
import { Db, sql } from '../../../src/server/db/sql';
import type { OpContext } from '../../../src/server/http/ops';
import {
  createShareCode,
  listShares,
  normalizeCode,
  redeemCode,
  leaveShare,
  revokeGrant,
} from '../../../src/server/sharing/sharingService';
import { insertCloset, insertGrant, insertList } from '../../Support/fixtures';
import { engines, makeHarness } from '../../Support/harness';

const OWNER = 1;
const WEEK = 604_800_000;
const T0 = 1_700_000_000_000;

describe('normalizeCode', () => {
  it('uppercases, strips separators and maps look-alikes', () => {
    expect(normalizeCode(' abcde-fgh0o-iL1ab-cdefg ')).toBe('ABCDEFGH00111ABCDEFG');
  });
});

describe.each(engines())('sharing ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup() {
    const h = await makeHarness({ engine: name, actingUserId: OWNER });
    closers.push(h.close);
    let clock = T0;
    const as = (userId: number): OpContext => ({
      ctx: h.ctx,
      db: h.db,
      actor: { userId, username: `user${userId}`, currency: 'EUR' },
      now: () => clock,
    });
    const now = Date.now();
    await h.db.run(
      sql`INSERT INTO users (user_id, username, display_name, updated_at)
          VALUES (1, 'olly', 'Olly', ${now}), (2, 'zed', 'Zed', ${now}), (3, 'amy', NULL, ${now})`,
    );
    const listId = await insertList(h.db, OWNER, 'Alps');
    const closetId = await insertCloset(h.db, OWNER);
    return { db: h.db, ctx: h.ctx, as, listId, closetId, setClock: (t: number) => (clock = t) };
  }

  const count = async (db: Awaited<ReturnType<typeof setup>>['db'], table: 'grants' | 'share_codes') =>
    Number(
      (await db.one<{ n: number | string }>(
        table === 'grants' ? sql`SELECT count(*) AS n FROM grants` : sql`SELECT count(*) AS n FROM share_codes`,
      ))!.n,
    );

  it('code has 20 base32 chars in 4 groups', async () => {
    const { as, listId } = await setup();
    const { code, expiresAt } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/);
    expect(expiresAt).toBe(T0 + WEEK);
  });

  it('only the owner can create a code; unknown resources are forbidden', async () => {
    const { as, listId, closetId } = await setup();
    await expect(createShareCode(as(2), { resourceType: 'list', resourceId: listId })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(createShareCode(as(2), { resourceType: 'closet', resourceId: closetId })).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(createShareCode(as(OWNER), { resourceType: 'list', resourceId: 'nope' })).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('redeems with lowercase, spaces and O/0 confusion', async () => {
    const { as, db, listId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    const loose = code.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o').replaceAll('1', 'l');
    const result = await redeemCode(as(2), { code: loose });
    expect(result).toEqual({ resourceType: 'list', resourceId: listId, name: 'Alps' });
    expect(await canEditList(db, 2, listId)).toBe(true);
  });

  it('redeeming a closet code names the closet owner', async () => {
    const { as, closetId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'closet', resourceId: closetId });
    expect(await redeemCode(as(2), { code })).toEqual({ resourceType: 'closet', resourceId: closetId, name: 'Olly' });
  });

  it('code is single use', async () => {
    const { as, listId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    await redeemCode(as(2), { code });
    await expect(redeemCode(as(3), { code })).rejects.toMatchObject({
      code: 'bad_request',
      message: 'invalid_or_expired_code',
    });
  });

  it('concurrent redemptions grant exactly one user', async () => {
    const { as, db, listId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    const results = await Promise.allSettled([redeemCode(as(2), { code }), redeemCode(as(3), { code })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await count(db, 'grants')).toBe(1);
  });

  it('claims the code and grants access atomically: a failing grant insert leaves the code unused', async () => {
    const { as, ctx, db, listId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    // Same database, but the grant insert inside a transaction points at a missing table and fails.
    const broken = await Db.from({
      ...ctx.db,
      tx: (ops) =>
        ctx.db.tx(ops.map((op) => ({ ...op, sql: op.sql.replace('INSERT INTO grants', 'INSERT INTO grants_missing') }))),
    });
    await expect(redeemCode({ ...as(2), db: broken }, { code })).rejects.toBeDefined();
    expect(await count(db, 'grants')).toBe(0);
    expect(await db.one(sql`SELECT code_hash FROM share_codes WHERE redeemed_at IS NOT NULL`)).toBeNull();
    await expect(redeemCode(as(2), { code })).resolves.toMatchObject({ resourceId: listId });
    expect(await canEditList(db, 2, listId)).toBe(true);
  });

  it('expires after 7 days', async () => {
    const { as, listId, setClock } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    setClock(T0 + WEEK + 1);
    await expect(redeemCode(as(2), { code })).rejects.toMatchObject({ message: 'invalid_or_expired_code' });
  });

  it('is still valid right before expiry', async () => {
    const { as, listId, setClock } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    setClock(T0 + WEEK - 1);
    await expect(redeemCode(as(2), { code })).resolves.toMatchObject({ resourceId: listId });
  });

  it('owner cannot redeem own code and the code is not burned', async () => {
    const { as, listId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    await expect(redeemCode(as(OWNER), { code })).rejects.toMatchObject({ message: 'invalid_or_expired_code' });
    await expect(redeemCode(as(2), { code })).resolves.toMatchObject({ resourceId: listId });
  });

  it('malformed and unknown codes give the same error', async () => {
    const { as } = await setup();
    for (const code of ['', 'short', 'U'.repeat(20), '0'.repeat(20), `${'A'.repeat(19)}!`]) {
      await expect(redeemCode(as(2), { code })).rejects.toMatchObject({
        code: 'bad_request',
        message: 'invalid_or_expired_code',
      });
    }
  });

  it('a second code for an already granted user still succeeds with one grant', async () => {
    const { as, db, listId } = await setup();
    const a = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    const b = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    await redeemCode(as(2), { code: a.code });
    await expect(redeemCode(as(2), { code: b.code })).resolves.toMatchObject({ resourceId: listId });
    expect(await count(db, 'grants')).toBe(1);
  });

  it('stores only the hash', async () => {
    const { as, db, listId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    const rows = await db.all<Record<string, unknown>>(sql`SELECT * FROM share_codes`);
    expect(rows).toHaveLength(1);
    const plain = code.replaceAll('-', '');
    for (const value of Object.values(rows[0]!)) {
      expect(String(value)).not.toContain(plain);
      expect(String(value)).not.toContain(code);
    }
    expect(String(rows[0]!.code_hash)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('revoke removes access', async () => {
    const { as, db, listId } = await setup();
    const { code } = await createShareCode(as(OWNER), { resourceType: 'list', resourceId: listId });
    await redeemCode(as(2), { code });
    const { outgoing } = await listShares(as(OWNER));
    await revokeGrant(as(OWNER), { grantId: outgoing[0]!.grantId });
    expect(await canEditList(db, 2, listId)).toBe(false);
  });

  it('non-owner cannot revoke; unknown grant is forbidden', async () => {
    const { as, db, listId } = await setup();
    const grantId = await insertGrant(db, 'list', listId, 2);
    await expect(revokeGrant(as(2), { grantId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(revokeGrant(as(3), { grantId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(revokeGrant(as(OWNER), { grantId: 'nope' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await canEditList(db, 2, listId)).toBe(true);
  });

  it('a grantee leaves a list or closet share; the other grants stay', async () => {
    const { as, db, listId, closetId } = await setup();
    await insertGrant(db, 'list', listId, 2);
    await insertGrant(db, 'list', listId, 3);
    await insertGrant(db, 'closet', closetId, 2);
    await leaveShare(as(2), { resourceType: 'list', resourceId: listId });
    expect(await canEditList(db, 2, listId)).toBe(false);
    expect(await canEditList(db, 3, listId)).toBe(true);
    await leaveShare(as(2), { resourceType: 'closet', resourceId: closetId });
    expect((await listShares(as(2))).incoming).toEqual([]);
  });

  it('only the grantee can leave a share, and only one that exists', async () => {
    const { as, db, listId } = await setup();
    await insertGrant(db, 'list', listId, 2);
    await expect(leaveShare(as(3), { resourceType: 'list', resourceId: listId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(leaveShare(as(OWNER), { resourceType: 'list', resourceId: listId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(leaveShare(as(2), { resourceType: 'closet', resourceId: listId })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await canEditList(db, 2, listId)).toBe(true);
  });

  it('listShares shows grantee and owner names', async () => {
    const { as, db, listId, closetId } = await setup();
    const zulu = await insertList(db, OWNER, 'Zulu');
    await insertGrant(db, 'list', zulu, 2);
    await insertGrant(db, 'list', listId, 3);
    await insertGrant(db, 'list', listId, 2);
    await insertGrant(db, 'closet', closetId, 2);
    const mine = await listShares(as(OWNER));
    expect(mine.incoming).toEqual([]);
    expect(mine.outgoing.map((o) => [o.resourceType, o.resourceName, o.granteeName])).toEqual([
      ['list', 'Alps', 'amy'],
      ['list', 'Alps', 'Zed'],
      ['closet', 'closet', 'Zed'],
      ['list', 'Zulu', 'Zed'],
    ]);
    const theirs = await listShares(as(2));
    expect(theirs.outgoing).toEqual([]);
    expect(theirs.incoming.map((i) => [i.resourceType, i.resourceName, i.ownerName])).toEqual([
      ['list', 'Alps', 'Olly'],
      ['closet', 'closet', 'Olly'],
      ['list', 'Zulu', 'Olly'],
    ]);
  });
});
