import { createHash, randomInt } from 'node:crypto';
import { assert, isClosetOwner, isListOwner } from '../access';
import { displayNames } from '../actor';
import { sql } from '../db/sql';
import { AppError } from '../http/errors';
import type { OpContext } from '../http/ops';

export type ResourceType = 'list' | 'closet';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 20;
const CODE_TTL_MS = 604_800_000;
const INVALID_CODE = 'invalid_or_expired_code';

const hashCode = (normalized: string): string => createHash('sha256').update(normalized).digest('hex');

export function normalizeCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[\s-]+/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

function generateCode(): string {
  let plain = '';
  for (let i = 0; i < CODE_LENGTH; i++) plain += ALPHABET[randomInt(ALPHABET.length)];
  return plain;
}

const display = (plain: string): string => plain.match(/.{5}/g)!.join('-');

async function assertOwner(oc: OpContext, resourceType: ResourceType, resourceId: string): Promise<void> {
  const { db, actor } = oc;
  const owner =
    resourceType === 'list'
      ? await isListOwner(db, actor.userId, resourceId)
      : await isClosetOwner(db, actor.userId, resourceId);
  assert(owner, `share ${resourceType}`);
}

export async function createShareCode(
  oc: OpContext,
  input: { resourceType: ResourceType; resourceId: string },
): Promise<{ code: string; expiresAt: number }> {
  const { db, actor, now } = oc;
  await assertOwner(oc, input.resourceType, input.resourceId);
  const plain = generateCode();
  const expiresAt = now() + CODE_TTL_MS;
  await db.run(
    sql`INSERT INTO share_codes (code_hash, resource_type, resource_id, created_by, expires_at)
        VALUES (${hashCode(plain)}, ${input.resourceType}, ${input.resourceId}, ${actor.userId}, ${expiresAt})`,
  );
  return { code: display(plain), expiresAt };
}

interface ResourceInfo {
  ownerId: number;
  name: string;
}

async function resourceInfo(oc: OpContext, type: ResourceType, id: string): Promise<ResourceInfo | null> {
  const { db } = oc;
  if (type === 'list') {
    const row = await db.one<{ owner_id: number | string; name: string }>(
      sql`SELECT owner_id, name FROM lists WHERE id = ${id}`,
    );
    return row && { ownerId: Number(row.owner_id), name: row.name };
  }
  const row = await db.one<{ owner_id: number | string }>(sql`SELECT owner_id FROM closets WHERE id = ${id}`);
  if (!row) return null;
  const ownerId = Number(row.owner_id);
  return { ownerId, name: (await displayNames(db, [ownerId])).get(ownerId) ?? '' };
}

export async function redeemCode(
  oc: OpContext,
  input: { code: string },
): Promise<{ resourceType: ResourceType; resourceId: string; name: string }> {
  const { db, actor, now } = oc;
  const invalid = () => new AppError('bad_request', INVALID_CODE);

  const normalized = normalizeCode(input.code);
  if (normalized.length !== CODE_LENGTH || [...normalized].some((c) => !ALPHABET.includes(c))) throw invalid();
  const codeHash = hashCode(normalized);

  const at = now();
  const row = await db.one<{ resource_type: ResourceType; resource_id: string }>(
    sql`SELECT resource_type, resource_id FROM share_codes
        WHERE code_hash = ${codeHash} AND redeemed_at IS NULL AND expires_at > ${at}`,
  );
  if (!row) throw invalid();
  const info = await resourceInfo(oc, row.resource_type, row.resource_id);
  // Checked before claiming so an owner trying their own code does not burn it.
  if (!info || info.ownerId === actor.userId) throw invalid();

  // Claim and grant in one transaction. The grant is tied to this redemption's claim token, so of
  // two concurrent redemptions exactly one wins, even when both run in the same millisecond.
  const claimId = crypto.randomUUID();
  await db.tx([
    sql`UPDATE share_codes SET redeemed_at = ${at}, claim_id = ${claimId}
        WHERE code_hash = ${codeHash} AND redeemed_at IS NULL AND expires_at > ${at}`,
    sql`INSERT INTO grants (id, resource_type, resource_id, grantee_id, created_at)
        SELECT ${crypto.randomUUID()}, resource_type, resource_id, ${actor.userId}, ${at}
        FROM share_codes WHERE code_hash = ${codeHash} AND claim_id = ${claimId}
        ON CONFLICT (resource_type, resource_id, grantee_id) DO NOTHING`,
  ]);
  const claimed = await db.one<{ code_hash: string }>(
    sql`SELECT code_hash FROM share_codes WHERE code_hash = ${codeHash} AND claim_id = ${claimId}`,
  );
  if (!claimed) throw invalid();

  return { resourceType: row.resource_type, resourceId: row.resource_id, name: info.name };
}

export interface OutgoingShare {
  grantId: string;
  resourceType: ResourceType;
  resourceId: string;
  resourceName: string;
  granteeName: string;
}

export interface IncomingShare {
  resourceType: ResourceType;
  resourceId: string;
  resourceName: string;
  ownerName: string;
}

interface GrantRow {
  id: string;
  resource_type: ResourceType;
  resource_id: string;
  grantee_id: number | string;
  resource_name: string | null;
  owner_id: number | string;
}

const byName = (a: string, b: string) => a.localeCompare(b);

export async function listShares(oc: OpContext): Promise<{ outgoing: OutgoingShare[]; incoming: IncomingShare[] }> {
  const { db, actor } = oc;
  const listGrants = (side: 'owner' | 'grantee') =>
    db.all<GrantRow>(
      sql`SELECT g.id AS id, g.resource_type AS resource_type, g.resource_id AS resource_id,
                 g.grantee_id AS grantee_id, l.name AS resource_name, l.owner_id AS owner_id
          FROM grants g JOIN lists l ON l.id = g.resource_id
          WHERE g.resource_type = 'list'
            AND ${side === 'owner' ? sql`l.owner_id = ${actor.userId}` : sql`g.grantee_id = ${actor.userId}`}`,
    );
  const closetGrants = (side: 'owner' | 'grantee') =>
    db.all<GrantRow>(
      sql`SELECT g.id AS id, g.resource_type AS resource_type, g.resource_id AS resource_id,
                 g.grantee_id AS grantee_id, NULL AS resource_name, c.owner_id AS owner_id
          FROM grants g JOIN closets c ON c.id = g.resource_id
          WHERE g.resource_type = 'closet'
            AND ${side === 'owner' ? sql`c.owner_id = ${actor.userId}` : sql`g.grantee_id = ${actor.userId}`}`,
    );
  const outRows = [...(await listGrants('owner')), ...(await closetGrants('owner'))];
  const inRows = [...(await listGrants('grantee')), ...(await closetGrants('grantee'))];
  const names = await displayNames(db, [
    ...outRows.map((r) => Number(r.grantee_id)),
    ...inRows.map((r) => Number(r.owner_id)),
  ]);
  const nameOf = (id: number | string) => names.get(Number(id)) ?? '';

  const outgoing = outRows
    .map((r) => ({
      grantId: r.id,
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      resourceName: r.resource_name ?? 'closet',
      granteeName: nameOf(r.grantee_id),
    }))
    .sort((a, b) => byName(a.resourceName, b.resourceName) || byName(a.granteeName, b.granteeName));
  const incoming = inRows
    .map((r) => ({
      resourceType: r.resource_type,
      resourceId: r.resource_id,
      resourceName: r.resource_name ?? 'closet',
      ownerName: nameOf(r.owner_id),
    }))
    .sort((a, b) => byName(a.resourceName, b.resourceName) || byName(a.ownerName, b.ownerName));
  return { outgoing, incoming };
}

/** The grantee drops a share they were given; only the owner can share it again. */
export async function leaveShare(oc: OpContext, input: { resourceType: ResourceType; resourceId: string }): Promise<void> {
  const { db, actor } = oc;
  const grant = await db.one<{ id: string }>(
    sql`SELECT id FROM grants
        WHERE resource_type = ${input.resourceType} AND resource_id = ${input.resourceId} AND grantee_id = ${actor.userId}`,
  );
  assert(grant !== null, 'leave share');
  await db.run(sql`DELETE FROM grants WHERE id = ${grant.id}`);
}

export async function revokeGrant(oc: OpContext, input: { grantId: string }): Promise<void> {
  const { db } = oc;
  const grant = await db.one<{ resource_type: ResourceType; resource_id: string }>(
    sql`SELECT resource_type, resource_id FROM grants WHERE id = ${input.grantId}`,
  );
  assert(grant !== null, 'revoke grant');
  await assertOwner(oc, grant.resource_type, grant.resource_id);
  await db.run(sql`DELETE FROM grants WHERE id = ${input.grantId}`);
}
