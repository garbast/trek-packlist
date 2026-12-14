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
  await app.getByRole('button', { name: /^Import/ }).click();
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

test('the closet page stacks the side menu above the content on a phone', async () => {
  const page = await as('admin');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
  await app.getByRole('button', { name: 'My closet' }).click();
  const card = app.getByRole('region').first();
  await card.waitFor();
  const menu = await app.getByRole('navigation').boundingBox();
  const content = await card.boundingBox();
  expect(content!.y).toBeGreaterThanOrEqual(menu!.y + menu!.height);
  expect(content!.width).toBeGreaterThan(300);
});

test('builds a list and sees totals', async () => {
  const page = await as('admin');
  await open(page, '/plugins/trek-packlist');
  const app = pluginFrame(page);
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
  await app.getByRole('listitem').filter({ hasText: LIST }).getByRole('button', { name: 'Open' }).click();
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
  await pickByLabel(app.getByLabel('Resource to share'), LIST);
  await app.getByRole('button', { name: 'Create code' }).click();
  shareCode = await app.getByLabel('Share code', { exact: true }).inputValue();
  expect(shareCode).toMatch(/^[0-9A-Z]{5}(-[0-9A-Z]{5}){3}$/);

  page = await as('anna');
  await open(page, '/plugins/trek-packlist');
  app = pluginFrame(page);
  await app.getByRole('button', { name: 'Redeem code' }).click();
  await app.getByLabel('Share code', { exact: true }).fill(shareCode.toLowerCase().replace(/-/g, ' '));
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
