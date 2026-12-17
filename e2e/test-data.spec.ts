import { expect, test, type APIRequestContext } from '@playwright/test';
import { ADMIN, ANNA, BASE, env, prepareSessions, sessionFile } from './seed';
import { request as apiRequest } from '@playwright/test';

// Test data for trying the page by hand (`make seed`, also part of `make up`): admin and anna
// share their closets with each other, and each shares a list with the other. Idempotent:
// a second run finds everything in place and changes nothing.

const headers = { origin: BASE };
const ANNA_LIST = 'Wochenende Eifel';
const ADMIN_LIST = 'Hüttentour Allgäu';

// Fixed import ids: the server takes each batch once, so a rerun cannot add the items twice.
const LIST_IMPORT = '2f6a1c1e-3b0e-4c55-9a51-6a1d0c7e0001';
const CLOSET_IMPORT = '2f6a1c1e-3b0e-4c55-9a51-6a1d0c7e0002';
const ADMIN_CLOSET_IMPORT = '2f6a1c1e-3b0e-4c55-9a51-6a1d0c7e0003';
const ADMIN_LIST_IMPORT = '2f6a1c1e-3b0e-4c55-9a51-6a1d0c7e0004';

type Row = [name: string, category: string, grams: number, euroCents: number | null, quantity: number, worn: boolean];

const LIST_ROWS: Row[] = [
  ['Zelt', 'Schlafen', 1100, 34900, 1, false],
  ['Schlafsack', 'Schlafen', 780, 27900, 1, false],
  ['Isomatte', 'Schlafen', 430, 15900, 1, false],
  ['Gaskocher', 'Kochen', 85, 4500, 1, false],
  ['Topf', 'Kochen', 160, 3200, 1, false],
  ['Regenjacke', 'Kleidung', 310, 19900, 1, true],
  ['Wandersocken', 'Kleidung', 60, 1500, 2, false],
];
const CLOSET_ROWS: Row[] = [
  ['Stirnlampe', 'Elektronik', 75, 3900, 1, false],
  ['Powerbank', 'Elektronik', 190, 2900, 1, false],
  ['Erste-Hilfe-Set', 'Sonstiges', 120, null, 1, false],
];

const ADMIN_CLOSET_ROWS: Row[] = [
  ['Trinkblase', 'Wasser', 150, 3500, 1, false],
  ['Wasserfilter', 'Wasser', 85, 4900, 1, false],
  ['Sonnenhut', 'Kleidung', 90, 2900, 1, false],
];

const ADMIN_LIST_ROWS: Row[] = [
  ['Tagesrucksack 30 l', 'Tragen', 950, 12900, 1, false],
  ['Hüttenschlafsack', 'Schlafen', 220, 3900, 1, false],
  ['Trekkingstöcke', 'Tragen', 480, 8900, 1, true],
  ['Fleecejacke', 'Kleidung', 340, 7900, 1, false],
  ['Wanderschuhe', 'Kleidung', 1250, 18900, 1, true],
  ['Müsliriegel', 'Verpflegung', 40, 150, 6, false],
];

const rows = (list: Row[]) =>
  list.map(([name, category, grams, priceCents, quantity, worn], line) => ({
    line,
    name,
    category,
    description: '',
    quantity,
    weightCg: grams * 100,
    url: '',
    priceCents,
    worn,
  }));

async function op<T>(request: APIRequestContext, name: string, input: unknown): Promise<T> {
  const res = await request.post(`/api/plugins/trek-packlist/${name}`, { data: { input }, headers });
  if (!res.ok()) throw new Error(`${name}: ${res.status()} ${await res.text()}`);
  const body = (await res.json()) as { data?: T };
  return (body?.data ?? body) as T;
}

/** TREK makes a new account set its password on the first login; setting the same one clears that. */
async function clearPasswordChange(request: APIRequestContext, password: string): Promise<void> {
  const me = (await (await request.get('/api/auth/me', { headers })).json()) as { user?: { must_change_password?: boolean } };
  if (!me.user?.must_change_password) return;
  const res = await request.put('/api/auth/me/password', { data: { current_password: password, new_password: password }, headers });
  if (!res.ok()) throw new Error(`password change: ${res.status()} ${await res.text()}`);
}

type Closet = { id: string; ownerName: string; isOwn: boolean };
type Summary = { id: string; name: string; isOwn: boolean };

/** The owner's list with its items, shared with the grantee by code unless the grantee already sees it. */
async function seedList(
  owner: APIRequestContext,
  grantee: APIRequestContext,
  { name, description, importId, items }: { name: string; description: string; importId: string; items: Row[] },
): Promise<string> {
  let list = (await op<Summary[]>(owner, 'myLists', {})).find((l) => l.isOwn && l.name === name);
  if (!list) {
    const { id } = await op<{ id: string }>(owner, 'createList', { name, description });
    list = { id, name, isOwn: true };
  }
  await op(owner, 'importIntoList', { importId, batchNo: 0, currency: 'EUR', listId: list.id, rows: rows(items) });
  const { id } = list;
  if (!(await op<Summary[]>(grantee, 'myLists', {})).some((l) => l.id === id)) {
    const { code } = await op<{ code: string }>(owner, 'createShareCode', { resourceType: 'list', resourceId: id });
    await op(grantee, 'redeemCode', { code });
  }
  return id;
}

/** Shares the owner's closet with the grantee by code, unless the grantee already sees it. */
async function shareCloset(owner: APIRequestContext, grantee: APIRequestContext): Promise<void> {
  const own = (await op<Closet[]>(owner, 'listClosets', {})).find((c) => c.isOwn);
  if (!own) throw new Error('no own closet');
  if ((await op<Closet[]>(grantee, 'listClosets', {})).some((c) => c.id === own.id)) return;
  const { code } = await op<{ code: string }>(owner, 'createShareCode', { resourceType: 'closet', resourceId: own.id });
  await op(grantee, 'redeemCode', { code });
}

test('test data: no password prompt, closets and lists shared both ways', async ({ browser }) => {
  // Logs both users in once (or reuses their sessions) and creates anna and the trip.
  await prepareSessions(browser);
  const context = async (user: 'admin' | 'anna') =>
    apiRequest.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, storageState: sessionFile(user) });
  const admin = await context('admin');
  const anna = await context('anna');

  // The password change renews the session cookie; the e2e suites reuse the saved one.
  await clearPasswordChange(admin, env().ADMIN_PASSWORD);
  await admin.storageState({ path: sessionFile('admin') });
  await clearPasswordChange(anna, ANNA.password);
  await anna.storageState({ path: sessionFile('anna') });

  const annaList = await seedList(anna, admin, { name: ANNA_LIST, description: 'Zwei Nächte mit Zelt', importId: LIST_IMPORT, items: LIST_ROWS });
  await op(anna, 'importIntoCloset', { importId: CLOSET_IMPORT, batchNo: 0, currency: 'EUR', rows: rows(CLOSET_ROWS) });
  const adminList = await seedList(admin, anna, {
    name: ADMIN_LIST,
    description: 'Drei Tage von Hütte zu Hütte',
    importId: ADMIN_LIST_IMPORT,
    items: ADMIN_LIST_ROWS,
  });

  // A few items so anna sees something in admin's closet even before the smoke suite imports.
  await op(admin, 'importIntoCloset', { importId: ADMIN_CLOSET_IMPORT, batchNo: 0, currency: 'EUR', rows: rows(ADMIN_CLOSET_ROWS) });
  await shareCloset(anna, admin);
  await shareCloset(admin, anna);

  expect((await op<Summary[]>(admin, 'myLists', {})).find((l) => l.id === annaList)).toMatchObject({ isOwn: false });
  expect((await op<Summary[]>(anna, 'myLists', {})).find((l) => l.id === adminList)).toMatchObject({ isOwn: false });
  expect((await op<Closet[]>(admin, 'listClosets', {})).filter((c) => !c.isOwn).map((c) => c.ownerName)).toContain(ANNA.username);
  expect((await op<Closet[]>(anna, 'listClosets', {})).filter((c) => !c.isOwn).map((c) => c.ownerName)).toContain(ADMIN.name);
  console.log(`admin (${ADMIN.email}) and anna share their closets and the lists "${ADMIN_LIST}" and "${ANNA_LIST}"`);
  await admin.dispose();
  await anna.dispose();
});
