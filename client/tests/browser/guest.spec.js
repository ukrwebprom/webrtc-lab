import { test, expect } from '@playwright/test';

test('guest receives a call and calls back from missed calls', async ({ browser, page }) => {
  const member = await browser.newContext({ permissions: ['microphone'] });
  try {
    await member.addCookies([{ name: 'connect_session', value: '5'.repeat(64), url: 'http://localhost:5174' }]);
    const caller = await member.newPage();
    await page.goto('/');
    await caller.goto('/');
    for (const tab of [caller, page]) await expect(tab.getByText('Online', { exact: true })).toBeVisible();
    const { user } = await (await page.request.get('/api/auth/session')).json();
    await caller.evaluate(connectId => fetch('/api/contacts', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connectId }) }), user.connectId);
    await caller.getByRole('button', { name: 'Guest, Online' }).dblclick();
    await caller.getByRole('button', { name: 'Call Guest' }).click();
    await expect(page.getByText('Incoming call')).toBeVisible();
    await caller.getByRole('button', { name: 'Hang up' }).click();
    await page.getByLabel('Ваше имя').fill('Visitor');
    await page.getByRole('button', { name: 'Missed calls' }).click();
    await page.getByRole('button', { name: 'Call back Evan' }).click();
    await caller.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
  } finally { await member.close(); }
});

test('guest keeps identity and name but cannot manage contacts', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  await expect(page.getByText('Online', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add contact' })).toHaveCount(0);
  const session = async () => (await (await page.request.get('/api/auth/session')).json()).user;
  const guest = await session();
  expect(guest.type).toBe('guest');
  expect(guest.connectId).toMatch(/^[1-9]\d{7}$/);
  await page.getByLabel('Ваше имя').fill('Visitor');
  await expect.poll(async () => (await session()).name).toBe('Visitor');
  await page.reload();
  await expect(page.getByLabel('Ваше имя')).toHaveValue('Visitor');
  expect((await session()).connectId).toBe(guest.connectId);
  for (const path of ['/api/contacts', '/api/contacts/folders']) {
    expect(await page.evaluate(async url => (await fetch(url, { method: 'POST' })).status, path)).toBe(403);
  }
});
