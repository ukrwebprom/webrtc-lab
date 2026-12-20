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
    if (width < 900) {
      expect(card.width).toBe(width);
      expect(panel.width).toBeCloseTo(Math.min(width * 0.9, 410), 1);
      expect(panel.height).toBe(93);
      expect(form.y).toBeGreaterThan(panel.y + panel.height);
      expect(card.y).toBeGreaterThan(form.y + form.height);
    } else {
      expect(card.x).toBeGreaterThan(form.x + form.width);
      const footer = await page.locator('.guest-page footer').boundingBox();
      expect(panel.x + panel.width / 2).toBeCloseTo(width / 2, 1);
      const above = panel.y - card.y - card.height;
      const below = footer.y - panel.y - panel.height;
      expect(above).toBeGreaterThanOrEqual(16);
      expect(below).toBeCloseTo(above, 1);
      await expect(hint.locator('strong')).toHaveCSS('font-size', '17px');
      await expect(hint.locator('span')).toHaveCSS('font-size', '16px');
      expect(panel.y).toBeGreaterThan(card.y + card.height);
      expect(panel.width).toBe(410);
      expect(panel.height).toBe(93);
      expect(panel.y + panel.height).toBeLessThan(height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByLabel('Your name')).toHaveValue('Sam');
    await page.screenshot({ path: 'test-results/landing-' + width + '.png', fullPage: true });
  }
});
