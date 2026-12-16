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
    const reserve = page.getByRole('link', { name: 'Закрепить Connect ID' });
    const id = await page.getByLabel('Скопировать Connect ID').textContent();
    await reserve.focus();
    await page.keyboard.press('Enter');
    const setup = page.getByRole('dialog', { name: 'Закрепить Connect ID' });
    await expect(setup.getByText(id.trim(), { exact: true })).toBeVisible();
    await expect(setup.getByLabel('Имя или псевдоним')).toHaveValue('Alex');
    const password = setup.getByLabel('Пароль', { exact: true });
    await password.fill('example');
    await setup.getByLabel('Показать пароль').click();
    await expect(password).toHaveAttribute('type', 'text');
    await setup.getByLabel('Скрыть пароль').click();
    await expect(password).toHaveAttribute('type', 'password');
    await setup.getByLabel('Повторите пароль').fill('example');
    await setup.getByText('Закрепить ID').click();
    await expect(setup.getByRole('alert')).toContainText('12 символов');
    expect(await setup.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await setup.getByText('Отмена').click();
    await reserve.click();
    await expect(password).toHaveValue('');
    await expect(setup.getByLabel('Повторите пароль')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(setup).toHaveCount(0);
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

test('reserve the current ID, onboarding, second device, sign out and sign in', async ({ page, browser }) => {
  const password = 'example-1234';
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/');
  const id = (await page.getByLabel('Скопировать Connect ID').textContent()).trim();
  await page.getByLabel('Ваше имя').fill('Alex');
  await page.getByRole('link', { name: 'Закрепить Connect ID' }).click();
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByLabel('Повторите пароль').fill('another-password');
  await page.getByText('Закрепить ID').click();
  await expect(page.getByRole('alert')).toContainText('не совпадают');
  await page.getByLabel('Повторите пароль').fill(password);
  await page.getByText('Закрепить ID').click();
  const success = page.getByRole('dialog', { name: 'Теперь этот ID ваш!' });
  await expect(success.getByLabel('Скопировать Connect ID')).toHaveText(id);
  await success.getByText('Продолжить').click();
  await page.getByRole('dialog', { name: 'Всё готово!' }).getByText('Продолжить').click();
  const caller = await browser.newPage({ permissions: ['microphone'] });
  try {
    await caller.goto('/');
    await caller.getByLabel('Ваше имя').fill('Guest caller');
    await caller.getByLabel('Connect ID собеседника').fill(id);
    await caller.getByText('Позвонить', { exact: true }).click();
    await page.getByLabel('Accept', { exact: true }).click();
    await expect(caller.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
    await caller.getByText('Hang up').click();
    await expect(page.locator('.call-panel')).toHaveCount(0);
  } finally { await caller.close(); }
  const connected = async p => {
    await expect(p.locator('header[data-connected="true"]')).toBeVisible();
    await p.getByLabel('Account menu').click();
    await expect(p.getByText(id, { exact: true })).toBeVisible();
  };
  const login = async p => {
    await p.getByText('Sign Up', { exact: true }).click();
    await p.locator('input[name="connectId"]').fill(id);
    await p.locator('input[name="password"]').fill(password);
    await p.getByRole('button', { name: 'Войти', exact: true }).click();
  };
  await connected(page);
  const other = await browser.newPage();
  try {
    await other.goto('/');
    await login(other);
    await other.getByRole('dialog', { name: 'Всё готово!' }).getByText('Продолжить').click();
    await connected(other);
    await page.getByText('Sign out').click();
    await login(page);
    await connected(page);
    await expect(other.locator('header[data-connected="true"]')).toBeVisible();
  } finally { await other.close(); }
});
