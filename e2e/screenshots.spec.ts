import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { join } from 'node:path';
import { BASE, open, pluginFrame, prepareSessions } from './seed';

// Store screenshots (1600x900, light theme). Run on a freshly reset instance after
// the smoke suite has imported the fixture once: deletes the smoke suite's lists, builds
// a representative list from the fixture, assigns it in "Alps 2027" and ticks a few items.
const TRIP_REPO = process.env.TRIP_REPO ?? join(__dirname, '../../TREK-packlist-trip');
const LIST = 'Hut tour';
const ITEMS = ['Rucksack', 'Trekking Poles', 'Poncho', 'Windstopper', 'Longsleeve', 'Brotdose', 'Wanderstiefel', 'Buff', 'Taschenmesser', 'Handytasche'];
const WORN = 'Wanderstiefel';
const TICKED = ['Rucksack', 'Poncho', 'Buff', 'Taschenmesser'];

async function addItem(app: FrameLocator, name: string) {
  await app.getByLabel('Search items').fill(name);
  const box = app.getByRole('checkbox', { name: `In target list: ${name}`, exact: true }).first();
  await expect(box).toBeVisible();
  if (!(await box.isChecked())) {
    await box.click();
    await expect(box).toBeChecked();
  }
}

test('captures the store screenshots', async ({ browser }) => {
  test.setTimeout(180_000);
  const { tripId, as } = await prepareSessions(browser);
  const page = await as('admin');
  // The shots are in the light theme; new TREK accounts start in dark mode. The
  // admin's own choice is restored at the end.
  const settings = await (await page.request.get('/api/settings')).json();
  const theme = settings?.settings?.dark_mode ?? 'auto';
  const setTheme = (value: unknown) =>
    page.request.put('/api/settings', { data: { key: 'dark_mode', value }, headers: { origin: BASE } });
  await setTheme('light');
  try {
    await capture(page, tripId);
  } finally {
    await setTheme(theme);
  }
});

/** The smoke suite leaves lists named "Alps <base36 time>"; the store shot leaves them out. */
async function dropSmokeLists(page: Page) {
  const op = async (name: string, input: unknown) => {
    const res = await page.request.post(`/api/plugins/trek-packlist/${name}`, { data: { input }, headers: { origin: BASE } });
    expect(res.ok(), `${name}: ${res.status()}`).toBe(true);
    return ((await res.json()) as { data: unknown }).data;
  };
  const lists = (await op('myLists', {})) as { id: string; name: string; isOwn: boolean }[];
  for (const list of lists) if (list.isOwn && /^Alps [0-9a-z]+$/.test(list.name)) await op('deleteList', { listId: list.id });
}

async function capture(page: Page, tripId: number) {
  await dropSmokeLists(page);
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  const existing = app.getByRole('article', { name: LIST });
  if ((await existing.count()) === 0) {
    await app.getByRole('button', { name: '+ list' }).click();
    await app.getByPlaceholder('New list name').fill(LIST);
    await app.getByRole('button', { name: 'Create list' }).click();
  } else {
    await existing.first().getByRole('button', { name: 'Edit' }).click();
  }
  await app.getByRole('button', { name: '+ from closet' }).click();
  for (const name of ITEMS) await addItem(app, name);

  await app.getByRole('button', { name: 'My lists' }).click();
  await app.getByRole('article', { name: LIST }).first().getByRole('button', { name: 'Edit' }).click();
  const wornRow = app.getByRole('row').filter({ hasText: WORN }).first();
  const worn = wornRow.getByRole('spinbutton', { name: /^Worn:/ });
  await expect(worn).toBeVisible();
  if ((await worn.inputValue()) === '0') {
    await worn.fill('1');
    await worn.blur();
    await expect(worn).toHaveValue('1');
  }
  // The docked bar repeats the pack weight; the totals are what this waits for.
  await expect(app.getByTestId('list-totals').getByText(/Pack weight/i)).toBeVisible();
  // The store shot shows My lists: every list a card with its weights, item count and value.
  await app.getByRole('button', { name: 'My lists' }).click();
  await expect(app.getByRole('article', { name: LIST }).first().getByText('Pack')).toBeVisible();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(__dirname, '../docs/screenshot.png') });

  await open(page, `/trips/${tripId}`);
  await page.getByRole('button', { name: 'Gear', exact: true }).first().click();
  const tab = pluginFrame(page);
  const change = tab.getByRole('button', { name: 'Change list' });
  await expect(change.or(tab.getByRole('button', { name: 'Assign' })).first()).toBeVisible({ timeout: 15_000 });
  // Assign only when the trip does not show this list yet, so the picker stays closed in the shot.
  const assigned = (await change.isVisible()) && (await tab.getByText(LIST, { exact: false }).first().isVisible());
  if (!assigned) {
    if (await change.isVisible()) await change.click();
    const select = tab.locator('select').first();
    const value = await select.locator('option', { hasText: LIST }).first().getAttribute('value');
    await select.selectOption(value ?? '', { force: true });
    await tab.getByRole('button', { name: 'Assign' }).click();
  }
  for (const name of TICKED) {
    const box = tab.getByRole('checkbox', { name: new RegExp(name) }).first();
    await expect(box).toBeVisible();
    if (!(await box.isChecked())) await box.click();
    await expect(box).toBeChecked();
  }
  await expect(tab.getByRole('progressbar', { name: `${TICKED.length} of ${ITEMS.length} packed` }).first()).toBeVisible({ timeout: 15_000 });
  // Ticking scrolled the tab; it scrolls in its own .trek-scroll container, not the window.
  await tab.locator('.trek-scroll').evaluate((el) => el.scrollTo(0, 0));
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(TRIP_REPO, 'docs/screenshot.png') });
}
