import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

async function open(browser, id, path = '/') {
  const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 360, height: 740 } });
  if (id) await context.addCookies([{ name: 'connect_session', value: String(id).repeat(64), url: 'http://localhost:5174' }]);
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.locator('header[data-connected="true"]')).toBeVisible();
  return page;
}
const profile = async page => (await (await page.request.get('/api/auth/session')).json()).user;

for (const from of [0, 4]) for (const to of [0, 5]) {
  test(`direct call ${from || 'guest'} to ${to || 'guest'}`, async ({ browser }) => {
    const receiver = await open(browser, to);
    const number = (await profile(receiver)).connectId;
    const caller = await open(browser, from);
    try {
      if (from) {
        await caller.getByLabel('Main menu').click();
        await caller.getByText('Call by ID').click();
      } else await caller.getByLabel('Your name').fill('Мария');
      await caller.getByLabel('Connect ID to call').fill(number.slice(0,4) + ' ' + number.slice(4));
      await caller.getByText('Call', { exact: true }).click();
      if (!from) {
        await expect(receiver.getByText('Мария', { exact: true })).toBeVisible();
        await expect(receiver.getByText('Guest · ' + (await profile(caller)).connectId)).toBeVisible();
      }
      await receiver.getByLabel('Accept', { exact: true }).click();
      await expect(caller.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
      await caller.getByText('Hang up').click();
      await expect(receiver.locator('.call-panel')).toHaveCount(0);
    } finally { await caller.context().close(); await receiver.context().close(); }
  });
}

test('fresh invitation, share, invalid number, self and explicit dial', async ({ browser }) => {
  const host = await open(browser, 0);
  const number = (await profile(host)).connectId;
  await host.evaluate(() => { navigator.share = async data => { window.shared = data; }; });
  await host.getByText('Send an invitation').click();
  expect(await host.evaluate(() => window.shared.text)).toBe('Call me on Connect. No sign-up or installation required.');
  const link = await host.evaluate(() => window.shared.url);
  expect(link).toBe(new URL('/call/' + number, host.url()).href);
  const visitor = await open(browser, 0, link);
  try {
    await expect(visitor.getByText('Connect ID · ' + number)).toBeVisible();
    await expect(visitor.getByText('Call', { exact: true })).toBeDisabled();
    await expect(visitor.getByRole('alert')).toHaveCount(0);
    await expect(host.getByText('Incoming call')).toHaveCount(0);
    await visitor.getByLabel('Your name').fill('Visitor');
    await expect(visitor.getByText('Call', { exact: true })).toBeEnabled();
    await visitor.getByText('Call', { exact: true }).click();
    await host.getByLabel('Decline', { exact: true }).click();
    await expect(visitor.getByText('Call', { exact: true })).toBeEnabled();
    await visitor.goto('/call/' + (await profile(visitor)).connectId);
    await expect(visitor.getByText(/call yourself/)).toBeVisible();
    await visitor.goto('/call/99999999');
    await expect(visitor.getByText(/Connect ID not found/)).toBeVisible();
    await visitor.goto('/call/not-valid');
    await expect(visitor.getByText(/Connect ID not found/)).toBeVisible();
    await host.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }));
    await visitor.goto('/call/' + number);
    await expect(visitor.getByText(/the invitation has expired/)).toBeVisible();
    await visitor.getByText('Back to Connect').click();
    await visitor.evaluate(() => {
      Object.defineProperty(navigator, 'share', { value: undefined });
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: value => { window.copied = value; } } });
    });
    await visitor.getByText('Send an invitation').click();
    await expect(visitor.getByText('Call link copied')).toBeVisible();
    expect(await visitor.evaluate(() => window.copied)).toBe(new URL('/call/' + (await profile(visitor)).connectId, visitor.url()).href);
  } finally { await visitor.context().close(); await host.context().close(); }
});

test('menu and guest form share the configured public origin independently of the current domain', async ({ page }) => {
  const defaults = parseEnv(readFileSync(new URL('../../../deploy/production.env', import.meta.url), 'utf8'));
  for (const publicBaseUrl of [defaults.PUBLIC_BASE_URL, 'https://independent.example:8443']) {
    await page.unroute('**/api/auth/config');
    await page.route('**/api/auth/config', route => route.fulfill({ json: { publicBaseUrl } }));
    await page.goto('/');
    await expect(page.locator('header[data-connected="true"]')).toBeVisible();
    const expected = publicBaseUrl + '/call/' + (await profile(page)).connectId;
    await page.evaluate(() => { navigator.share = async ({ url }) => { window.link = url; }; });
    await page.getByRole('button', { name: 'Send an invitation' }).click();
    expect(await page.evaluate(() => window.link)).toBe(expected);
    await page.evaluate(() => {
      navigator.share = undefined;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.clip = text; } } });
    });
    await page.getByLabel('Main menu').click();
    await page.getByRole('menuitem', { name: 'Send an invitation' }).click();
    expect(await page.evaluate(() => window.clip)).toBe(expected);
  }
});
