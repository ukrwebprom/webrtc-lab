import { test, expect } from '@playwright/test';

test('anonymous guest and member submissions, consent, filters, read, process and confirmed deletion', async ({ page, context, browser }, info) => {
  const tab = () => page.getByRole('tab', { name: /Feedback/ });
  const button = name => page.getByRole('button', { name, exact: true });
  async function submit(message, consent) {
    await page.goto('/');
    if (consent) {
      await expect(page.locator('header[data-connected="true"]')).toBeVisible();
      const caller = await browser.newPage({ permissions: ['microphone'] });
      try {
        await caller.goto('/');
        await caller.getByLabel('Your name').fill('Call peer');
        await caller.getByLabel('Connect ID to call').fill('10000001');
        await caller.getByText('Call', { exact: true }).click();
        await button('Accept').click();
        await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
        await button('Hang up').click();
      } finally { await caller.close(); }
    }
    await button('Main menu').click();
    await page.getByRole('menuitem', { name: 'Feedback' }).click();
    const dialog = page.getByRole('dialog', { name: 'Feedback' });
    const check = dialog.getByRole('checkbox');
    await expect(check).not.toBeChecked();
    await expect(button('Send')).toBeDisabled();
    if (consent) {
      await check.check();
      await dialog.getByRole('combobox').click();
      await page.getByRole('option', { name: 'Suggest an improvement' }).click();
    }
    await dialog.getByLabel('Your message').fill(message);
    if (!consent) await page.screenshot({ path: info.outputPath('form.png'), animations: 'disabled' });
    const sent = page.waitForRequest('**/api/feedback');
    await button('Send').click();
    const request = await sent;
    const headers = await request.allHeaders();
    expect('cookie' in headers).toBe(false);
    expect(headers.referer).toBeUndefined();
    const payload = request.postDataJSON();
    if (consent) {
      expect(payload.technical.browser).toBe('Chrome');
      expect(payload.technical.appVersion).toBeTruthy();
      expect(payload.technical.audio.connected).toBe(true);
      expect(Object.keys(payload.technical.audio).sort()).toEqual(['connected','elapsedMs','iceState','localType','remoteType']);
      expect(JSON.stringify(payload)).not.toMatch(/10000001|Call peer|callId|candidate:|token|userAgent/i);
    } else expect(payload).toEqual({ category: 'problem', message });
    await expect(page.getByText('Thank you! Your feedback will help us improve Connect.')).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await submit('Guest review', false);
  await context.addCookies([{ name: 'connect_session', value: '1'.repeat(64), url: 'http://localhost:5174', httpOnly: true }]);
  await submit('Member suggestion', true);
  await page.goto('/admin');
  await expect(tab()).toContainText('2');
  await tab().click();
  await expect(page.getByRole('list').getByRole('button').first()).toContainText('Member suggestion');
  await page.getByText('Member suggestion').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Technical information');
  await expect(dialog).toContainText('Chrome');
  await expect(dialog).toContainText('Connected');
  await page.screenshot({ path: info.outputPath('detail.png'), animations: 'disabled' });
  await button('Mark as processed').click();
  await expect(dialog).toHaveCount(0);
  await expect(tab()).toContainText('1');
  await page.getByRole('combobox', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'New' }).click();
  await expect(page.getByText('Guest review')).toBeVisible();
  await expect(page.getByText('Member suggestion')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Category' }).click();
  await page.getByRole('option', { name: 'Report a problem' }).click();
  await page.getByText('Guest review').click();
  await expect(dialog).toContainText('Read');
  await expect(dialog).not.toContainText('Technical information');
  await button('Delete').click();
  await button('Cancel').click();
  await expect(dialog).toContainText('Guest review');
  await button('Delete').click();
  await page.getByRole('dialog', { name: 'Delete this message?' }).getByText('Delete', { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tab()).toContainText('0');
  await expect(page.getByText('No messages')).toBeVisible();
  await page.reload();
  await tab().click();
  await expect(page.getByText('Processed', { exact: true })).toBeVisible();
  await expect(page.getByText('Guest review')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
