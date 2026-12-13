import { expect, test, type FrameLocator } from '@playwright/test';
import { join } from 'node:path';
import { open, pluginFrame, prepareSessions } from './seed';

// Store screenshots (1600x900, light theme). Run on a freshly reset instance after
// the smoke suite has imported the fixture once: builds a representative list from
// the fixture, assigns it in "Alps 2027" and ticks a few items.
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

  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  const existing = app.getByRole('listitem').filter({ hasText: LIST });
  if ((await existing.count()) === 0) {
    await app.getByPlaceholder('New list name').fill(LIST);
    await app.getByRole('button', { name: 'Create list' }).click();
  } else {
    await existing.first().getByRole('button', { name: 'Open' }).click();
  }
  await app.getByRole('button', { name: '+ from closet' }).click();
  for (const name of ITEMS) await addItem(app, name);

  await app.getByRole('button', { name: 'My lists' }).click();
  await app.getByRole('listitem').filter({ hasText: LIST }).first().getByRole('button', { name: 'Open' }).click();
  const wornRow = app.getByRole('row').filter({ hasText: WORN });
  await expect(wornRow.getByRole('button', { name: /^Worn: \d+$/ })).toBeVisible();
  if ((await wornRow.getByRole('button', { name: 'Worn: 0' }).count()) > 0) {
    await wornRow.getByRole('button', { name: 'Worn: one more' }).click();
    await expect(wornRow.getByRole('button', { name: 'Worn: 1' })).toBeVisible();
  }
  await expect(app.getByText(/Pack weight/i)).toBeVisible();
  // Start the shot at the first group: the rename/description fields above it say little.
  await app.getByRole('heading', { level: 3 }).first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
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
  await tab.locator('body').evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(TRIP_REPO, 'docs/screenshot.png') });
});
