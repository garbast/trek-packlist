import { expect, request as apiRequest, test, type FrameLocator, type Page } from '@playwright/test';
import { join } from 'node:path';
import { BASE, env, open, pluginFrame, prepareSessions, sessionFile } from './seed';

test.describe.configure({ mode: 'serial' });

const LIST = `Alps ${Date.now().toString(36)}`;
let tripId = 0;
let shareCode = '';

// The design kit replaces native <select>s with its own dropdown and keeps the
// native element hidden; select on it directly (the kit mirrors the change).
async function pickByLabel(select: ReturnType<FrameLocator['locator']>, text: string) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value ?? '', { force: true });
}
async function pickList(frame: FrameLocator, text: string) {
  // With an existing assignment the picker sits behind "Change list".
  const change = frame.getByRole('button', { name: 'Change list' });
  await expect(change.or(frame.getByRole('button', { name: 'Assign' })).first()).toBeVisible({ timeout: 15_000 });
  if (await change.isVisible()) await change.click();
  await pickByLabel(frame.locator('select').first(), text);
}

async function openTripTab(page: Page) {
  await open(page, `/trips/${tripId}`);
  await page.getByRole('tab', { name: 'Gear' }).or(page.getByRole('button', { name: 'Gear', exact: true })).first().click();
  return pluginFrame(page);
}

/** The host gives a page plugin a fixed-height frame and the design kit locks its
 * body, so the plugin must scroll its own content: a wheel over the frame moves it up. */
async function expectWheelScrolls(page: Page, anchor: ReturnType<FrameLocator['locator']>) {
  const top = async () => anchor.evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  const box = await page.locator('iframe').first().boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.wheel(0, 600);
  await expect.poll(top).toBeLessThan(before - 100);
}

let as: (user: 'admin' | 'anna') => Promise<Page>;

test.beforeAll(async ({ browser }) => {
  ({ tripId, as } = await prepareSessions(browser));
});

test('imports the LighterPack fixture into the closet', async () => {
  const page = await as('admin');
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  await app.getByRole('button', { name: 'My closet' }).click();
  await app.getByRole('button', { name: 'More actions' }).click();
  await app.getByRole('menuitem', { name: 'Import' }).click();
  await app.locator('input[type="file"]').setInputFiles(join(__dirname, '../Tests/Fixtures/inventory.csv'));
  await expect(app.getByText(/60 rows/)).toBeVisible();
  await app.getByRole('button', { name: /^Import$/ }).last().click();
  await expect(app.getByText(/60 created/)).toBeVisible({ timeout: 30_000 });
});

test('the closet page scrolls with the mouse wheel', async () => {
  const page = await as('admin');
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  await app.getByRole('button', { name: 'My closet' }).click();
  await expect(app.getByRole('row').nth(30)).toBeAttached();
  await expectWheelScrolls(page, app.getByRole('heading', { level: 1 }));
});

test('the closet page puts back, title and the sections menu above the content on a phone', async () => {
  const page = await as('admin');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  await app.getByRole('button', { name: 'Menu' }).click();
  await app.getByRole('menuitem', { name: 'My closet' }).click();
  const card = app.getByRole('region').first();
  await card.waitFor();
  const head = await app.locator('.gc-phone-head').boundingBox();
  const content = await card.boundingBox();
  expect(content!.y).toBeGreaterThanOrEqual(head!.y + head!.height);
  expect(content!.width).toBeGreaterThan(300);
  await expect(app.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await expect(app.getByRole('button', { name: '+ item' })).toBeVisible();
});

test('the compact layout docks sheets at the bottom and keeps actions in the menu', async () => {
  const page = await as('admin');
  // Between the phone width and 900px: the frame is compact, though the window is wider than a phone.
  await page.setViewportSize({ width: 700, height: 900 });
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  await app.getByRole('button', { name: 'Menu' }).click();
  await app.getByRole('menuitem', { name: 'My lists' }).click();
  await app.getByRole('button', { name: /^Actions for/ }).first().click();
  const sheet = app.getByRole('dialog');
  await expect(sheet.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  const frame = await page.locator('iframe').first().boundingBox();
  // The sheet slides in from below; once it lands, its bottom is the frame's (a centred dialog is far off).
  const gap = async () => {
    const panel = await sheet.boundingBox();
    return Math.abs(panel!.y + panel!.height - (frame!.y + frame!.height));
  };
  await expect.poll(gap).toBeLessThan(1);
  await page.keyboard.press('Escape');

  // Shares: the header row keeps the "+" alone, Redeem code waits in the menu above the sections.
  await app.getByRole('button', { name: 'Menu' }).click();
  await app.getByRole('menuitem', { name: 'Shares' }).click();
  await expect(app.locator('.gc-phone-slot button')).toHaveCount(1);
  await app.getByRole('button', { name: 'Menu' }).click();
  await expect(app.getByRole('menuitem').first()).toHaveText('Redeem code');
});

test('builds a list and sees totals', async () => {
  const page = await as('admin');
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  await app.getByRole('button', { name: '+ list' }).click();
  await app.getByPlaceholder('New list name').fill(LIST);
  await app.getByRole('button', { name: 'Create list' }).click();
  await app.getByRole('button', { name: '+ from closet' }).click();
  const boxes = app.getByRole('checkbox', { name: /^In target list:/ });
  await expect(boxes.first()).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await boxes.nth(i).click();
    await expect(boxes.nth(i)).toBeChecked();
  }
  await app.getByRole('button', { name: 'My lists' }).click();
  await app.getByRole('article', { name: LIST }).getByRole('button', { name: 'Edit' }).click();
  // The docked bar repeats the pack weight; the totals are what this checks.
  await expect(app.getByTestId('list-totals').getByText(/Pack weight/i)).toBeVisible();
  await expect(app.getByText(/^Total/i).first()).toBeVisible();
});

test('assigns the list in the trip and ticks an item', async () => {
  const page = await as('admin');
  const tab = await openTripTab(page);
  await pickList(tab, LIST);
  await tab.getByRole('button', { name: 'Assign' }).click();
  // Wait for the new list: the previously assigned one (possibly from an earlier run,
  // also with 5 entries) stays in the pack view until it loads.
  await expect(tab.getByRole('heading', { name: LIST, exact: true })).toBeVisible({ timeout: 15_000 });
  const boxes = tab.getByRole('checkbox');
  await expect(boxes).toHaveCount(5);
  // Packed state belongs to the item per trip and person, so items reused from an
  // earlier run may already be ticked: tick an open one and expect one more.
  const already = await tab.getByRole('checkbox', { checked: true }).count();
  const open = tab.getByRole('checkbox', { checked: false }).first();
  await open.click();
  await expect(tab.getByRole('checkbox', { checked: true })).toHaveCount(already + 1);
  await expect(tab.getByRole('progressbar', { name: `${already + 1} of 5 packed` }).first()).toBeVisible({ timeout: 15_000 });
});

test('edits wait offline and are sent when back online', async () => {
  test.setTimeout(180_000);
  const page = await as('admin');
  const waiting = (frame: FrameLocator) => frame.getByRole('status').filter({ hasText: /Offline – 1 changes waiting/ });
  // Back online the queue flushes on the online event, at the latest with the 30 s probe.
  const settled = (frame: FrameLocator) => expect(frame.getByText(/changes waiting|Saving…/)).toHaveCount(0, { timeout: 45_000 });

  // Trip checklist: toggle a tick without a connection (runs on a kept instance may
  // already have every item ticked, so this flips the first one either way).
  let tab = await openTripTab(page);
  await expect(tab.getByRole('checkbox')).toHaveCount(5, { timeout: 15_000 });
  const box = tab.getByRole('checkbox').first();
  const wasTicked = await box.isChecked();
  await page.context().setOffline(true);
  await box.click();
  await expect(box).toBeChecked({ checked: !wasTicked });
  await expect(waiting(tab)).toBeVisible();
  await page.context().setOffline(false);
  await settled(tab);
  tab = await openTripTab(page);
  // Entries are sorted by name, then id, so the first box is the same entry again.
  await expect(tab.getByRole('checkbox').first()).toBeChecked({ checked: !wasTicked, timeout: 15_000 });

  // List view: change a worn count (the recomputed weights are covered by the unit tests;
  // a light item does not move the rounded pack weight).
  await open(page, '/plugins/trek-packlist');
  let app = pluginFrame(page);
  await app.getByRole('button', { name: 'My lists' }).click();
  await app.getByRole('article', { name: LIST }).getByRole('button', { name: 'Edit' }).click();
  const worn = app.getByRole('spinbutton', { name: /^Worn:/ }).first();
  await expect(worn).toBeVisible();
  const next = (await worn.inputValue()) === '0' ? '1' : '0';
  await page.context().setOffline(true);
  await worn.fill(next);
  await worn.blur();
  await expect(waiting(app)).toBeVisible();
  await expect(worn).toHaveValue(next);
  await page.context().setOffline(false);
  await settled(app);
  await open(page, '/plugins/trek-packlist');
  app = pluginFrame(page);
  await app.getByRole('button', { name: 'My lists' }).click();
  await app.getByRole('article', { name: LIST }).getByRole('button', { name: 'Edit' }).click();
  // Sorted by name, then id: the first worn field is the same entry again.
  await expect(app.getByRole('spinbutton', { name: /^Worn:/ }).first()).toHaveValue(next);

  // My closet: archive an item; it leaves the default view and stays archived. Several
  // items may share its name (fixture imported on every run), so this counts them.
  await app.getByRole('button', { name: 'My closet' }).click();
  const archive = app.getByRole('button', { name: 'Archive' }).first();
  await expect(archive).toBeVisible();
  const name = (await archive.locator('xpath=ancestor::tr').locator('td').nth(0).textContent())?.trim() ?? '';
  expect(name).not.toBe('');
  const cells = app.getByRole('cell', { name, exact: true });
  const shown = await cells.count();
  await page.context().setOffline(true);
  await archive.click();
  await expect(waiting(app)).toBeVisible();
  await expect(cells).toHaveCount(shown - 1);
  await page.context().setOffline(false);
  await settled(app);
  await open(page, '/plugins/trek-packlist');
  app = pluginFrame(page);
  await app.getByRole('button', { name: 'My closet' }).click();
  await app.getByRole('button', { name: 'More actions' }).click();
  await app.getByRole('menuitemcheckbox', { name: 'Show archived' }).click();
  // Cards page at 20 items; the search keeps the item's namesakes on the first page.
  await app.getByLabel('Search items').fill(name);
  // An archived row names the item as "<name> (archived)".
  const archived = app.getByRole('row').filter({ has: app.getByRole('cell', { name: `${name} (archived)`, exact: true }) }).getByRole('button', { name: 'Unarchive' });
  await expect(archived.first()).toBeVisible();
  // Tidy up: bring every archived item of that name back.
  while ((await archived.count()) > 0) {
    const before = await archived.count();
    await archived.first().click();
    await expect(archived).toHaveCount(before - 1);
  }
});

test('the trip tab scrolls with the mouse wheel', async () => {
  const page = await as('admin');
  await page.setViewportSize({ width: 1600, height: 420 });
  const tab = await openTripTab(page);
  await expect(tab.getByRole('checkbox')).toHaveCount(5, { timeout: 15_000 });
  await expectWheelScrolls(page, tab.getByRole('button', { name: 'Refresh' }));
});

test('shares the list with anna by code', async () => {
  let page = await as('admin');
  await open(page, '/plugins/trek-packlist');
  let app = pluginFrame(page);
  await app.getByRole('button', { name: 'Shares' }).click();
  await app.getByRole('button', { name: '+ code' }).click();
  await pickByLabel(app.getByLabel('Resource to share'), LIST);
  await app.getByRole('button', { name: 'Create code' }).click();
  shareCode = await app.getByLabel('Share code', { exact: true }).inputValue();
  expect(shareCode).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);

  page = await as('anna');
  await open(page, '/plugins/trek-packlist');
  app = pluginFrame(page);
  await app.getByRole('button', { name: 'Shares' }).click();
  await app.getByRole('button', { name: 'Redeem code' }).click();
  await app.getByLabel('Code to redeem', { exact: true }).fill(shareCode.toLowerCase().replace(/-/g, ' '));
  await app.getByRole('button', { name: 'Redeem', exact: true }).click();
  await expect(app.getByText(LIST).first()).toBeVisible();
});

test('revocation shows list no longer available', async () => {
  let page = await as('anna');
  let tab = await openTripTab(page);
  await pickList(tab, LIST);
  await tab.getByRole('button', { name: 'Assign' }).click();
  await expect(tab.getByRole('checkbox').first()).toBeVisible();

  page = await as('admin');
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  await app.getByRole('button', { name: 'Shares' }).click();
  // Only share rows carry a Revoke button (the design kit's dropdown also renders list items).
  const row = app.getByRole('listitem').filter({ hasText: LIST }).filter({ has: app.getByRole('button', { name: /^Revoke/ }) });
  await row.getByRole('button', { name: 'Revoke' }).click();
  // trek.confirm renders a host dialog outside the plugin frame.
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(row).toHaveCount(0);

  page = await as('anna');
  tab = await openTripTab(page);
  await expect(tab.getByText('list no longer available').first()).toBeVisible();
  // The member gets the picker again; anna has no lists of her own here, so it shows the empty hint.
  await expect(tab.locator('select').or(tab.getByText(/You have no lists yet/)).first()).toBeAttached();
});

test('wrong secret shows the setup notice', async () => {
  const headers = { origin: BASE };
  const request = await apiRequest.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, storageState: sessionFile('admin') });
  const put = (value: string) => request.put('/api/admin/plugins/trek-packlist-trip/config', { data: { bridgeSecret: value }, headers });
  expect((await put('definitely-not-the-secret')).ok()).toBe(true);
  try {
    const page = await as('admin');
    const tab = await openTripTab(page);
    await expect(tab.getByText(/same bridge secret/)).toBeVisible({ timeout: 15_000 });
  } finally {
    expect((await put(env().BRIDGE_SECRET)).ok()).toBe(true);
  }
});
