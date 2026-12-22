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
      const input = page.getByLabel('Connect ID to call');
      const call = page.getByRole('button', { name: 'Call', exact: true });
      await expect(call).toBeDisabled();
      const field = await input.boundingBox();
      const action = await call.boundingBox();
      expect(action.x).toBeGreaterThanOrEqual(field.x + field.width);
      expect(action.y).toBeCloseTo(field.y);
      expect((field.x + action.x + action.width) / 2).toBeCloseTo(width / 2);
      expect(action.x + action.width - field.x).toBe(width === 320 ? width - 32 : 304);
      for (const number of ['0000 0001', '10000005']) {
        await input.fill(number);
        await expect(call).toBeEnabled();
      }
      for (const number of ['10000004', '00000002', '1234567', '123456789', '1234567a', '']) {
        await input.fill(number);
        await expect(call).toBeDisabled();
      }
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
      await page.getByRole('menuitem', { name: 'Copy Connect ID' }).click();
      expect(await page.evaluate(() => window.copied)).toBe('10000004');
      await open(1);
      await expect(page.getByRole('menuitem')).toHaveCount(6);
      await expect(page.getByRole('menuitem', { name: 'Call by ID' })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    } finally { await context.close(); }
  });
}
