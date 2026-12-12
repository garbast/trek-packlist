import { afterEach, describe, expect, it } from 'vitest';
import {
  assert,
  canAddItemToList,
  canEditCloset,
  canEditList,
  canViewCloset,
  isClosetOwner,
  isListOwner,
} from '../../src/server/access';
import { AppError } from '../../src/server/http/errors';
import { insertCloset, insertGrant, insertItem, insertList } from '../Support/fixtures';
import { engines, makeHarness } from '../Support/harness';

const OWNER = 1;
const WIFE = 2;
const STRANGER = 3;

describe.each(engines())('access rules ($name)', ({ name }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
  });

  async function setup() {
    const h = await makeHarness({ engine: name });
    closers.push(h.close);
    const { db } = h;
    const closet = await insertCloset(db, OWNER);
    const wifeCloset = await insertCloset(db, WIFE);
    const strangerCloset = await insertCloset(db, STRANGER);
    const item = await insertItem(db, closet);
    const wifeItem = await insertItem(db, wifeCloset);
    const strangerItem = await insertItem(db, strangerCloset);
    const archivedItem = await insertItem(db, closet, { archived: true });
    const list = await insertList(db, OWNER);
    return { db, closet, wifeCloset, item, wifeItem, strangerItem, archivedItem, list };
  }

  it('owner sees and edits everything', async () => {
    const s = await setup();
    expect(await canViewCloset(s.db, OWNER, s.closet)).toBe(true);
    expect(await canEditCloset(s.db, OWNER, s.closet)).toBe(true);
    expect(await isClosetOwner(s.db, OWNER, s.closet)).toBe(true);
    expect(await canEditList(s.db, OWNER, s.list)).toBe(true);
    expect(await isListOwner(s.db, OWNER, s.list)).toBe(true);
    expect(await canAddItemToList(s.db, OWNER, s.list, s.item)).toBe(true);
  });

  it('closet grantee edits the closet but is not the owner', async () => {
    const s = await setup();
    await insertGrant(s.db, 'closet', s.closet, WIFE);
    expect(await canViewCloset(s.db, WIFE, s.closet)).toBe(true);
    expect(await canEditCloset(s.db, WIFE, s.closet)).toBe(true);
    expect(await isClosetOwner(s.db, WIFE, s.closet)).toBe(false);
    expect(await canEditList(s.db, WIFE, s.list)).toBe(false);
  });

  it('list grantee views the list owner closet but cannot edit it', async () => {
    const s = await setup();
    await insertGrant(s.db, 'list', s.list, WIFE);
    expect(await canViewCloset(s.db, WIFE, s.closet)).toBe(true);
    expect(await canEditCloset(s.db, WIFE, s.closet)).toBe(false);
    expect(await isClosetOwner(s.db, WIFE, s.closet)).toBe(false);
    expect(await canEditList(s.db, WIFE, s.list)).toBe(true);
    expect(await isListOwner(s.db, WIFE, s.list)).toBe(false);
  });

  it('a list grant opens only the closet of that list owner', async () => {
    const s = await setup();
    const strangerList = await insertList(s.db, STRANGER);
    await insertGrant(s.db, 'list', strangerList, WIFE);
    expect(await canViewCloset(s.db, WIFE, s.closet)).toBe(false);
    expect(await canViewCloset(s.db, OWNER, s.wifeCloset)).toBe(false);
    const strangerCloset = await insertCloset(s.db, 4);
    expect(await canViewCloset(s.db, WIFE, strangerCloset)).toBe(false);
  });

  it('a grant of one resource type does not leak into the other', async () => {
    const s = await setup();
    await insertGrant(s.db, 'closet', s.list, WIFE);
    await insertGrant(s.db, 'list', s.closet, WIFE);
    expect(await canEditList(s.db, WIFE, s.list)).toBe(false);
    expect(await canEditCloset(s.db, WIFE, s.closet)).toBe(false);
    expect(await canViewCloset(s.db, WIFE, s.closet)).toBe(false);
  });

  it('stranger gets false everywhere', async () => {
    const s = await setup();
    expect(await canViewCloset(s.db, STRANGER, s.closet)).toBe(false);
    expect(await canEditCloset(s.db, STRANGER, s.closet)).toBe(false);
    expect(await isClosetOwner(s.db, STRANGER, s.closet)).toBe(false);
    expect(await canEditList(s.db, STRANGER, s.list)).toBe(false);
    expect(await isListOwner(s.db, STRANGER, s.list)).toBe(false);
    expect(await canAddItemToList(s.db, STRANGER, s.list, s.item)).toBe(false);
  });

  it('unknown ids give false instead of throwing', async () => {
    const s = await setup();
    const none = crypto.randomUUID();
    expect(await canViewCloset(s.db, OWNER, none)).toBe(false);
    expect(await canEditCloset(s.db, OWNER, none)).toBe(false);
    expect(await isClosetOwner(s.db, OWNER, none)).toBe(false);
    expect(await canEditList(s.db, OWNER, none)).toBe(false);
    expect(await isListOwner(s.db, OWNER, none)).toBe(false);
    expect(await canAddItemToList(s.db, OWNER, none, s.item)).toBe(false);
    expect(await canAddItemToList(s.db, OWNER, s.list, none)).toBe(false);
  });

  it('list grantee can add own and the owner items, not a stranger item', async () => {
    const s = await setup();
    await insertGrant(s.db, 'list', s.list, WIFE);
    expect(await canAddItemToList(s.db, WIFE, s.list, s.wifeItem)).toBe(true);
    expect(await canAddItemToList(s.db, WIFE, s.list, s.item)).toBe(true);
    expect(await canAddItemToList(s.db, WIFE, s.list, s.strangerItem)).toBe(false);
  });

  it('a list grant on another list does not open that owner closet as item source', async () => {
    const s = await setup();
    const strangerList = await insertList(s.db, STRANGER);
    await insertGrant(s.db, 'list', s.list, WIFE);
    await insertGrant(s.db, 'list', strangerList, WIFE);
    expect(await canAddItemToList(s.db, WIFE, s.list, s.strangerItem)).toBe(false);
    expect(await canAddItemToList(s.db, WIFE, s.list, s.item)).toBe(true);
  });

  it('a closet grant on a foreign closet makes its items addable to an own list', async () => {
    const s = await setup();
    await insertGrant(s.db, 'closet', s.wifeCloset, OWNER);
    expect(await canAddItemToList(s.db, OWNER, s.list, s.wifeItem)).toBe(true);
  });

  it('a pure closet grantee cannot add to the closet owner list', async () => {
    const s = await setup();
    await insertGrant(s.db, 'closet', s.closet, WIFE);
    expect(await canAddItemToList(s.db, WIFE, s.list, s.wifeItem)).toBe(false);
    expect(await canAddItemToList(s.db, WIFE, s.list, s.item)).toBe(false);
  });

  it('cannot add an item from a closet the user cannot view', async () => {
    const s = await setup();
    expect(await canAddItemToList(s.db, OWNER, s.list, s.strangerItem)).toBe(false);
  });

  it('cannot add an archived item', async () => {
    const s = await setup();
    expect(await canAddItemToList(s.db, OWNER, s.list, s.archivedItem)).toBe(false);
  });
});

describe('assert', () => {
  it('passes on true', () => {
    expect(() => assert(true, 'x')).not.toThrow();
  });

  it('throws forbidden on false', () => {
    try {
      assert(false, 'edit list');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).code).toBe('forbidden');
      expect((e as AppError).message).toBe('not allowed: edit list');
    }
  });
});
