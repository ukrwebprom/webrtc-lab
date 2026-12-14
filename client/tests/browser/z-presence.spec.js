import { test, expect } from '@playwright/test';

test('desktop and mobile sessions survive focus changes, reconnect and session-specific logout', async ({ browser }) => {
  const contexts = await Promise.all([
    browser.newContext({ viewport: { width: 1280, height: 800 } }),
    browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
    browser.newContext(),
  ]);
  for (const [index, value] of ['4'.repeat(64), '4'.repeat(63) + 'a', '5'.repeat(64)].entries()) {
    await contexts[index].addCookies([{ name: 'connect_session', value, url: 'http://localhost:5174', httpOnly: true }]);
  }
  try {
    const [desktop, mobile, observer] = await Promise.all(contexts.map((context) => context.newPage()));
    for (const page of [desktop, mobile, observer]) { await page.goto('/'); await expect(page.locator('header[data-connected="true"]')).toBeVisible(); }
    await observer.evaluate(() => fetch('/api/contacts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connectId: '10000004' }) }));
    const contact = () => observer.evaluate(async () => (await (await fetch('/api/contacts')).json()).contacts.find((item) => item.id === 4));
    await expect.poll(async () => (await contact()).online).toBe(true);
    await mobile.evaluate(() => { window.dispatchEvent(new Event('blur')); document.dispatchEvent(new Event('visibilitychange')); });
    await observer.bringToFront();
    expect((await contact()).online).toBe(true);
    // A second tab uses the same session; logout must revoke both, not the mobile session.
    const tab = await contexts[0].newPage();
    await tab.goto('/');
    await expect(tab.locator('header[data-connected="true"]')).toBeVisible();
    await desktop.evaluate(() => fetch('/api/auth/logout', { method: 'POST' }));
    await expect(tab.locator('header[data-connected="false"]')).toBeVisible();
    expect((await contact()).online).toBe(true);
    expect((await contact()).socketId).toBeTruthy();
    await mobile.close();
    await expect.poll(async () => (await contact()).socketId).toBeNull();
    expect((await contact()).online).toBe(true);
    const restored = await contexts[1].newPage();
    await restored.goto('/');
    await expect(restored.locator('header[data-connected="true"]')).toBeVisible();
    await expect.poll(async () => Boolean((await contact()).socketId)).toBe(true);
    expect((await contact()).online).toBe(true);
  } finally { await Promise.all(contexts.map((context) => context.close())); }
});
