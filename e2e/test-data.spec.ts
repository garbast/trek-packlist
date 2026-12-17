import { expect, test, type APIRequestContext } from '@playwright/test';
import { ADMIN, ANNA, BASE, env, prepareSessions, sessionFile } from './seed';
import { request as apiRequest } from '@playwright/test';

// Test data for trying the page by hand (`make seed`, also part of `make up`): admin and anna
// share their closets with each other, and anna shares a list with admin. Idempotent:
// a second run finds everything in place and changes nothing.

const headers = { origin: BASE };
const ANNA_LIST = 'Wochenende Eifel';

// Fixed import ids: the server takes each batch once, so a rerun cannot add the items twice.
const LIST_IMPORT = '2f6a1c1e-3b0e-4c55-9a51-6a1d0c7e0001';
const CLOSET_IMPORT = '2f6a1c1e-3b0e-4c55-9a51-6a1d0c7e0002';
const ADMIN_CLOSET_IMPORT = '2f6a1c1e-3b0e-4c55-9a51-6a1d0c7e0003';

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

/** Shares the owner's closet with the grantee by code, unless the grantee already sees it. */
async function shareCloset(owner: APIRequestContext, grantee: APIRequestContext): Promise<void> {
  const own = (await op<Closet[]>(owner, 'listClosets', {})).find((c) => c.isOwn);
  if (!own) throw new Error('no own closet');
  if ((await op<Closet[]>(grantee, 'listClosets', {})).some((c) => c.id === own.id)) return;
  const { code } = await op<{ code: string }>(owner, 'createShareCode', { resourceType: 'closet', resourceId: own.id });
  await op(grantee, 'redeemCode', { code });
}

test('test data: no password prompt, closets shared both ways, anna has a list shared with admin', async ({ browser }) => {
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

  type Summary = { id: string; name: string; isOwn: boolean };
  let list = (await op<Summary[]>(anna, 'myLists', {})).find((l) => l.isOwn && l.name === ANNA_LIST);
  if (!list) {
    const { id } = await op<{ id: string }>(anna, 'createList', { name: ANNA_LIST, description: 'Zwei Nächte mit Zelt' });
    list = { id, name: ANNA_LIST, isOwn: true };
  }
  await op(anna, 'importIntoList', { importId: LIST_IMPORT, batchNo: 0, currency: 'EUR', listId: list.id, rows: rows(LIST_ROWS) });
  await op(anna, 'importIntoCloset', { importId: CLOSET_IMPORT, batchNo: 0, currency: 'EUR', rows: rows(CLOSET_ROWS) });

  const sharedWithAdmin = (await op<Summary[]>(admin, 'myLists', {})).some((l) => l.id === list.id);
  if (!sharedWithAdmin) {
    const { code } = await op<{ code: string }>(anna, 'createShareCode', { resourceType: 'list', resourceId: list.id });
    await op(admin, 'redeemCode', { code });
  }

  // A few items so anna sees something in admin's closet even before the smoke suite imports.
  await op(admin, 'importIntoCloset', { importId: ADMIN_CLOSET_IMPORT, batchNo: 0, currency: 'EUR', rows: rows(ADMIN_CLOSET_ROWS) });
  await shareCloset(anna, admin);
  await shareCloset(admin, anna);

  expect((await op<Summary[]>(admin, 'myLists', {})).find((l) => l.id === list.id)).toMatchObject({ isOwn: false });
  expect((await op<Closet[]>(admin, 'listClosets', {})).filter((c) => !c.isOwn).map((c) => c.ownerName)).toContain(ANNA.username);
  expect((await op<Closet[]>(anna, 'listClosets', {})).filter((c) => !c.isOwn).map((c) => c.ownerName)).toContain(ADMIN.name);
  console.log(`admin (${ADMIN.email}) sees "${ANNA_LIST}" and anna's closet under Shares; anna sees admin's closet`);
  await admin.dispose();
  await anna.dispose();
});
