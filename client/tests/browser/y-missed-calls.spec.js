import { test, expect } from '@playwright/test';

test('offline missed call, folder badges, read snapshot and live notifications across devices', async ({ browser }, testInfo) => {
  const contexts = await Promise.all([0,1,2].map(() => browser.newContext({ viewport: { width: 320, height: 720 } })));
  for (const [i, token] of ['3'.repeat(64), '5'.repeat(64), '5'.repeat(63) + 'a'].entries()) {
    await contexts[i].addCookies([{ name: 'connect_session', value: token, url: 'http://localhost:5174', httpOnly: true }]);
  }
  const post = (page, path, body) => page.evaluate(async ({ path, body }) => {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return response.json();
  }, { path, body });
  const badge = (page) => page.getByRole('button', { name: 'Главное меню' }).locator('.MuiBadge-dot');
  try {
    const caller = await contexts[0].newPage(); await caller.goto('/');
    await expect(caller.locator('header[data-connected="true"]')).toBeVisible();
    await post(caller, '/api/contacts', { connectId: '10000005' });
    // Recipient has no live socket, even if presence is still in its grace period.
    await caller.getByRole('button', { name: /^Evan,/ }).dblclick();
    await caller.getByRole('button', { name: 'Call Evan', exact: true }).click();
    await expect(caller.getByText(/Пользователь недоступен/)).toBeVisible();
    const receiver = await contexts[1].newPage(), device = await contexts[2].newPage();
    await receiver.goto('/'); await device.goto('/');
    await expect(badge(receiver)).not.toHaveClass(/MuiBadge-invisible/); await expect(badge(device)).not.toHaveClass(/MuiBadge-invisible/);
    await post(receiver, '/api/contacts', { connectId: '10000003' });
    const dot = receiver.getByRole('button', { name: 'Charlie, Online' }).locator('.MuiBadge-dot');
    await expect(dot).toHaveCSS('width', '10px');
    await expect(dot).toHaveCSS('outline-width', '2px');
    const desktop = await post(receiver, '/api/contacts/folders', { name: 'Missed folder' });
    const folder = desktop.folders.find((item) => item.name === 'Missed folder');
    await receiver.evaluate(({ id }) => fetch('/api/contacts/3/folder', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folderId: id }) }), folder);
    await expect(receiver.getByRole('button', { name: 'Open folder Missed folder' }).locator('.MuiBadge-badge')).toHaveText('1');
    await receiver.getByRole('button', { name: 'Open folder Missed folder' }).dblclick();
    const charlie = receiver.getByRole('button', { name: 'Charlie, Online' });
    await expect(charlie.locator('.MuiBadge-standard')).toHaveText('1');
    await expect(charlie.locator('.MuiBadge-dot')).toHaveCSS('background-color', 'rgb(37, 150, 91)');
    await receiver.getByRole('button', { name: 'Главное меню' }).click();
    await expect(receiver.getByRole('menuitem', { name: 'Пропущенные звонки' }).locator('.MuiBadge-standard')).toHaveText('1');
    await receiver.getByRole('menuitem', { name: 'Пропущенные звонки' }).click();
    const drawer = receiver.getByRole('dialog', { name: 'Missed calls', exact: true });
    await expect(drawer.getByRole('listitem')).toHaveCount(1);
    await expect(badge(device)).toHaveClass(/MuiBadge-invisible/);
    // A new unanswered call while Drawer is open must survive its previous read.
    await caller.getByRole('button', { name: /^Evan,/ }).dblclick();
    await caller.getByRole('button', { name: 'Call Evan', exact: true }).click();
    await expect(receiver.getByRole('dialog', { name: 'Incoming call', exact: true })).toBeVisible();
    await caller.getByRole('button', { name: 'Hang up', exact: true }).click();
    await expect(badge(device)).not.toHaveClass(/MuiBadge-invisible/);
    await expect(drawer.getByRole('listitem')).toHaveCount(1);
    await receiver.screenshot({ path: testInfo.outputPath('missed-mobile.png'), animations: 'disabled' });
    await drawer.getByRole('button', { name: 'Close missed calls' }).click();
    await receiver.getByRole('button', { name: 'Главное меню' }).click();
    await receiver.getByRole('menuitem', { name: 'Пропущенные звонки' }).click();
    await expect(drawer.getByRole('listitem')).toHaveCount(1);
    await expect(badge(device)).toHaveClass(/MuiBadge-invisible/);
    await drawer.getByRole('button', { name: 'Call back Charlie' }).click();
    await expect(caller.getByRole('dialog', { name: 'Incoming call', exact: true })).toBeVisible();
    await caller.getByRole('button', { name: 'Decline', exact: true }).click();
    await expect(receiver.locator('.call-panel')).not.toBeVisible();
    const received = await caller.evaluate(() => fetch('/api/missed-calls').then((res) => res.json()));
    expect(received.calls).toHaveLength(0);
    expect(await receiver.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await Promise.all(contexts.map((context) => context.close())); }
});
