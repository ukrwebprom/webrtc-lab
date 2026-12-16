import { test, expect } from '@playwright/test';

test('owner switches and returns, other devices stay signed in, Test User can call in both directions', async ({ browser }, testInfo) => {
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext({ permissions: ['microphone'] })));
  for (const [index, value] of ['1'.repeat(63) + 'a', '1'.repeat(64), '3'.repeat(64)].entries()) {
    await contexts[index].addCookies([{ name: 'connect_session', value, url: 'http://localhost:5174', httpOnly: true }]);
  }
  const session = async (page) => (await page.request.get('http://localhost:5174/api/auth/session')).json();
  const add = (page, connectId) => page.evaluate((connectId) => fetch('/api/contacts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connectId }) }), connectId);
  async function call(page, name, receiver) {
    await receiver.getByRole('button', { name: 'Account menu' }).click();
    await receiver.getByRole('menuitem', { name: 'My profile' }).click();
    await page.getByRole('button', { name: `${name}, Online`, exact: true }).dblclick();
    await page.getByRole('button', { name: `Call ${name}`, exact: true }).click();
    const incoming = receiver.getByRole('dialog', { name: 'Incoming call', exact: true });
    await expect(incoming).toBeVisible();
    await receiver.keyboard.press('Escape');
    await expect(incoming).toBeVisible();
    await receiver.screenshot({ path: testInfo.outputPath(`incoming-${name}.png`), animations: 'disabled' });
    await receiver.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(incoming).not.toBeVisible();
    await receiver.getByRole('dialog', { name: 'My profile' }).getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Hang up', exact: true }).click();
    await expect(receiver.locator('.call-panel')).not.toBeVisible();
  }
  try {
    const [owner, device, outsider] = await Promise.all(contexts.map((context) => context.newPage()));
    for (const page of [owner, device, outsider]) { await page.goto('/'); await expect(page.locator('header[data-connected="true"]')).toBeVisible(); }
    const tab = await contexts[0].newPage(); await tab.goto('/');
    await expect(tab.locator('header[data-connected="true"]')).toBeVisible();
    expect(await outsider.evaluate(() => fetch('/api/auth/switch-test-user', { method: 'POST' }).then((r) => r.status))).toBe(403);
    await outsider.getByRole('button', { name: 'Account menu' }).click();
    await expect(outsider.getByRole('menuitem', { name: 'Switch to Test User' })).toHaveCount(0);
    await owner.getByRole('button', { name: 'Account menu' }).click();
    await Promise.all([owner.waitForEvent('domcontentloaded'), owner.getByRole('menuitem', { name: 'Switch to Test User' }).click()]);
    await expect.poll(async () => (await session(owner)).user?.name).toBe('Test User');
    expect((await owner.request.get('http://localhost:5174/api/admin/statistics')).status()).toBe(403);
    expect((await owner.request.get('http://localhost:5174/api/admin/feedback')).status()).toBe(403);
    await expect.poll(async () => (await session(tab)).user?.name).toBe('Test User');
    await expect(owner.locator('header[data-connected="true"]')).toBeVisible();
    await owner.getByText('Продолжить', { exact: true }).click();
    // Close the shared-cookie tab so incoming calls target this page.
    await tab.close();
    const testUser = (await session(owner)).user;
    expect((await session(device)).user.name).toBe('Alice');
    await add(owner, '10000001');
    const folder = await owner.evaluate(() => fetch('/api/contacts/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Test folder' }) }).then((r) => r.json()));
    expect(folder.folders.some((item) => item.name === 'Test folder')).toBe(true);
    await call(owner, 'Alice', device);
    await add(device, testUser.connectId);
    await owner.setViewportSize({ width: 320, height: 720 });
    await call(device, 'Test User', owner);
    await owner.getByRole('button', { name: 'Account menu' }).click();
    await Promise.all([owner.waitForEvent('domcontentloaded'), owner.getByRole('menuitem', { name: 'Return to My Account' }).click()]);
    await expect.poll(async () => (await session(owner)).user?.name).toBe('Alice');
    await expect(owner.getByRole('button', { name: 'Open folder Test folder' })).toHaveCount(0);
    expect((await session(device)).user.name).toBe('Alice');
    await owner.getByRole('button', { name: 'Account menu' }).click();
    await owner.getByRole('menuitem', { name: 'Switch to Test User' }).click();
    await expect(owner.getByRole('button', { name: 'Open folder Test folder' })).toBeVisible();
    expect((await session(owner)).user.connectId).toBe(testUser.connectId);
  } finally { await Promise.all(contexts.map((context) => context.close())); }
});
