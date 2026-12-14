import { test, expect } from '@playwright/test';

for (const width of [320, 390, 1440]) {
  test('guest sign up and call form at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.route('**/api/auth/config', route => route.fulfill({ json: { clientId: 'test' } }));
    await page.addInitScript(() => {
      window.google = { accounts: { id: { initialize() {}, renderButton(node) {
        const button = document.createElement('button');
        button.textContent = 'Sign in with Google';
        node.append(button);
      } } } };
    });
    await page.goto('/');
    await expect(page.locator('header[data-connected="true"]')).toBeVisible();
    const signup = page.getByRole('button', { name: 'Sign Up' });
    await expect(signup).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('Отправить приглашение')).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('Позвонить', { exact: true })).toHaveCSS('background-color', 'rgb(216, 241, 240)');
    await expect(signup).toHaveCSS('color', 'rgb(23, 45, 54)');
    await expect(page.getByText('Отправить приглашение')).toHaveCSS('color', 'rgb(17, 103, 107)');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const name = page.getByLabel('Ваше имя');
    await name.fill('Alex');
    await expect(page.locator('label.Mui-focused')).toHaveCSS('color', 'rgb(17, 103, 107)');
    for (const key of ['Escape', 'Закрыть']) {
      await signup.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByText('Sign in with Google')).toBeInViewport();
      await expect(dialog.getByText(/постоянный Connect ID/)).toBeVisible();
      if (key === 'Escape') await page.keyboard.press(key);
      else await dialog.getByText(key).click();
      await expect(dialog).toHaveCount(0);
      await expect(name).toHaveValue('Alex');
    }
  });
}
