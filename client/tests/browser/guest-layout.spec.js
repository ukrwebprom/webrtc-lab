import { test, expect } from '@playwright/test';

test('guest landing page adapts without losing form input', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Your name').fill('Sam');
  await page.getByLabel('Your name').blur();
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByLabel('Copy Connect ID')).toHaveCSS('color', 'rgb(255, 255, 255)');
  for (const [width, height] of [[1920, 1080], [900, 700], [768, 1024], [402, 943], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const form = await page.locator('.guest-dial').boundingBox();
    const card = await page.locator('.guest-id').boundingBox();
    if (width < 900) {
      expect(card.width).toBe(width);
      expect(card.y).toBeGreaterThan(form.y + form.height);
    } else {
      expect(card.x).toBeGreaterThan(form.x + form.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByLabel('Your name')).toHaveValue('Sam');
    await page.screenshot({ path: 'test-results/landing-' + width + '.png', fullPage: true });
  }
});
