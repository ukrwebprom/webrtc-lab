import { test, expect } from '@playwright/test';

for (const width of [320, 1280]) {
  test('profile and command menus at ' + width, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height: 720 }, hasTouch: width === 320 });
    try {
      await context.addCookies([{ name: 'connect_session', value: '4'.repeat(64), url: 'http://localhost:5174' }]);
      const page = await context.newPage();
      await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: value => { window.copied = value; } },
      }));
      await page.goto('/');
      const header = page.locator('header[data-connected="true"]');
      await expect(header.getByRole('button')).toHaveCount(2);
      await expect(header).not.toContainText('Online');
      const buttons = header.getByRole('button');
      for (const button of await buttons.all()) {
        const box = await button.boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
      const open = async index => {
        if (width === 320) await buttons.nth(index).tap();
        else await buttons.nth(index).click();
        await expect(page.getByRole('menu')).toHaveCount(1);
        await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 });
      };
      await open(0);
      await expect(page.getByRole('menuitem')).toHaveCount(3);
      await page.getByRole('menuitem', { name: 'Скопировать Connect ID' }).click();
      expect(await page.evaluate(() => window.copied)).toBe('10000004');
      await open(1);
      await expect(page.getByRole('menuitem')).toHaveCount(6);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    } finally { await context.close(); }
  });
}
