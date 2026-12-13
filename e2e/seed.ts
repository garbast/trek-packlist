import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { request as apiRequest, type APIRequestContext, type Browser, type Page } from '@playwright/test';

export const BASE = process.env.TREK_BASE ?? 'https://trek.localhost';
export const ADMIN = { email: 'admin@trek.localhost', name: 'admin' };
/** anna's password comes from ANNA_PASSWORD in the instance .env (TREK asks for a new
 * password on the first login in the browser; keep .env in sync). */
export const ANNA = {
  email: 'anna@trek.localhost',
  username: 'anna',
  get password(): string {
    return env().ANNA_PASSWORD || 'anna-e2e-Passw0rd!';
  },
};
export const TRIP_TITLE = 'Alps 2027';

export function env(): Record<string, string> {
  const raw = readFileSync(join(__dirname, '../dev/test-instance/.env'), 'utf8');
  return Object.fromEntries(raw.split('\n').filter((l) => l.includes('=')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i), l.slice(i + 1)];
  }));
}

const headers = { origin: BASE };

export async function login(request: APIRequestContext, email: string, password: string): Promise<void> {
  const res = await request.post('/api/auth/login', { data: { email, password }, headers });
  if (!res.ok()) throw new Error(`login ${email}: ${res.status()}`);
}

/** Logs in unless the context already carries a valid session (TREK rate-limits
 * logins, so suites reuse saved sessions across runs). */
export async function ensureLogin(request: APIRequestContext, email: string, password: string): Promise<void> {
  const me = await request.get('/api/auth/me', { headers });
  if (me.ok()) return;
  await login(request, email, password);
}

/** Idempotent: anna exists, the trip exists and anna is a member. Returns the trip id. */
export async function seed(request: APIRequestContext): Promise<number> {
  await ensureLogin(request, ADMIN.email, env().ADMIN_PASSWORD);
  const created = await request.post('/api/admin/users', { data: { username: ANNA.username, email: ANNA.email, password: ANNA.password, role: 'user' }, headers });
  if (!created.ok() && created.status() !== 409 && created.status() !== 400) throw new Error(`create anna: ${created.status()}`);

  const trips = await (await request.get('/api/trips', { headers })).json();
  const list: Array<{ id: number; title: string }> = Array.isArray(trips) ? trips : trips.trips ?? [];
  let trip = list.find((t) => t.title === TRIP_TITLE);
  if (!trip) {
    const res = await request.post('/api/trips', { data: { title: TRIP_TITLE, currency: 'EUR' }, headers });
    if (!res.ok()) throw new Error(`create trip: ${res.status()} ${await res.text()}`);
    const body = await res.json();
    trip = body.trip ?? body;
  }
  const member = await request.post(`/api/trips/${trip!.id}/members`, { data: { identifier: ANNA.username }, headers });
  if (!member.ok() && member.status() !== 409 && member.status() !== 400) throw new Error(`add anna: ${member.status()}`);
  return trip!.id;
}

/** Navigates and closes TREK's "update installed" splash, which a fresh browser
 * context shows on its first page load. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  const close = page.getByRole('dialog').getByRole('button', { name: /^(close|schließen)$/i }).first();
  try {
    await close.waitFor({ state: 'visible', timeout: 6000 });
    await close.click();
    await close.waitFor({ state: 'hidden' });
  } catch {
    // no splash
  }
}

export const pluginFrame = (page: Page) => page.frameLocator('iframe').first();

/** Session files live outside Playwright's outputDir, which is wiped per run. */
export const sessionFile = (user: 'admin' | 'anna') => join(__dirname, `../dev/test-instance/.sessions/${user}.json`);

/** One login per user across runs (TREK rate-limits logins); seeds the instance and
 * returns the trip id plus a factory for pages opened as a given user. */
export async function prepareSessions(browser: Browser) {
  const saved = (file: string) => (existsSync(file) ? file : undefined);
  const admin = await apiRequest.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, storageState: saved(sessionFile('admin')) });
  const tripId = await seed(admin);
  await admin.storageState({ path: sessionFile('admin') });
  const anna = await apiRequest.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, storageState: saved(sessionFile('anna')) });
  await ensureLogin(anna, ANNA.email, ANNA.password);
  await anna.storageState({ path: sessionFile('anna') });
  const as = async (user: 'admin' | 'anna'): Promise<Page> => {
    const context = await browser.newContext({ storageState: sessionFile(user), ignoreHTTPSErrors: true, baseURL: BASE, viewport: { width: 1600, height: 900 } });
    return context.newPage();
  };
  return { tripId, as };
}
