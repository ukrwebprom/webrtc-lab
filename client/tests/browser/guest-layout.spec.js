import { test, expect } from '@playwright/test';

test('guest landing page adapts without losing form input', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Your name').blur();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByLabel('Copy Connect ID')).toHaveCSS('color', 'rgb(255, 255, 255)');
  const hint = page.locator('.guest-test-call');
  await expect(page.getByText('Want to try Connect?')).toHaveCount(1);
  await expect(hint).toContainText('Make a test call to 0000 0001');
  await expect(hint.locator('img')).toHaveJSProperty('naturalWidth', 70);
  for (const [width, height] of [[1920, 1080], [1366, 768], [900, 700], [768, 1024], [402, 943], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const form = await page.locator('.guest-dial').boundingBox();
    const card = await page.locator('.guest-id').boundingBox();
    const panel = await hint.boundingBox();
    const photo = await hint.locator('img').boundingBox();
    expect(photo.x).toBe(form.x);
    expect(panel.width).toBe(form.width);
    expect(photo).toMatchObject({ width: 50, height: 50 });
    await expect(hint.locator('img')).toHaveCSS('border-radius', '7px');
    await expect(hint).toHaveCSS('box-shadow', 'none');
    await expect(hint).toHaveCSS('border-top-width', '0px');
    expect((await hint.locator('strong').boundingBox()).x).toBeGreaterThan(photo.x + photo.width);
    if (width < 900) {
      expect(card.width).toBe(width);
      expect(form.y).toBeGreaterThan(panel.y + panel.height);
      expect(card.y).toBeGreaterThan(form.y + form.height);
    } else {
      expect(card.x).toBeGreaterThan(form.x + form.width);
      const footer = await page.locator('.guest-page footer').boundingBox();
      expect(panel.x).toBe(form.x);
      expect(panel.y - form.y - form.height).toBeGreaterThanOrEqual(16);
      expect(panel.y + panel.height).toBeLessThan(footer.y);
      await expect(hint.locator('strong')).toHaveCSS('font-size', '17px');
      await expect(hint.locator('span')).toHaveCSS('font-size', '16px');
      expect(panel.y + panel.height).toBeLessThan(height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByLabel('Your name')).toHaveValue('Sam');
    await page.screenshot({ path: 'test-results/landing-' + width + '.png', fullPage: true });
  }
});
