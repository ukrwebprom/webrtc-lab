import { test, expect } from '@playwright/test';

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
  expect(await host.evaluate(() => window.shared.url)).toBe('https://connect.pochtenique.com/call/' + number);
  const visitor = await open(browser, 0, '/call/' + number);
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
    expect(await visitor.evaluate(() => window.copied)).toBe('https://connect.pochtenique.com/call/' + (await profile(visitor)).connectId);
  } finally { await visitor.context().close(); await host.context().close(); }
});
