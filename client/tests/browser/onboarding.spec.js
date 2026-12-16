import { test, expect } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });
const login = (context, token = '4'.repeat(64)) => context.addCookies([{ name: 'connect_session', value: token, url: 'http://localhost:5174', httpOnly: true }]);
const welcome = page => page.getByRole('dialog', { name: 'Всё готово!' });

test('first Google login, dismissed installation, reload, account and browser isolation', async ({ page, context, browser }) => {
  await page.route('**/api/auth/config', route => route.fulfill({ json: { clientId: 'test' } }));
  await page.route('**/api/auth/google', async route => {
    await login(context);
    await route.fulfill({ json: {} });
  });
  await page.addInitScript(() => {
    window.google = { accounts: { id: {
      initialize(options) { window.signIn = options.callback; },
      renderButton(node) {
        const button = document.createElement('button');
        button.textContent = 'Google';
        button.onclick = () => window.signIn({ credential: 'fixture' });
        node.append(button);
      },
    } } };
  });
  await page.goto('/');
  await page.getByText('Sign Up').click();
  await expect(welcome(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Google' }).click();
  await expect(welcome(page)).toBeVisible();
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { window.prompted = true; };
    event.userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(event);
  });
  await page.getByText('Установить приложение', { exact: true }).click();
  expect(await page.evaluate(() => window.prompted)).toBe(true);
  await expect(page.getByText('Приложение установлено')).toHaveCount(0);
  await page.getByText('Продолжить').click();
  await page.reload();
  await expect(page.locator('header[data-connected="true"]')).toBeVisible();
  await expect(welcome(page)).toHaveCount(0);
  // calls.spec.js explicitly revokes the primary session of account 2.
  await login(context, '2'.repeat(63) + 'a');
  await page.reload();
  await expect(welcome(page)).toBeVisible();
  await login(context);
  await page.reload();
  await expect(page.locator('header[data-connected="true"]')).toBeVisible();
  await expect(welcome(page)).toHaveCount(0);
  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    await login(other);
    const second = await other.newPage();
    await second.goto('/');
    await expect(welcome(second)).toBeVisible();
  } finally { await other.close(); }
});

test('iPhone browser and home screen each offer setup once', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, userAgent: 'iPhone Safari', viewport: { width: 320, height: 568 }, hasTouch: true });
  try {
    await login(context);
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByText(/Нажмите «Поделиться»/)).toBeVisible();
    await expect(page.getByText('Разрешить уведомления')).toBeDisabled();
    await expect(page.getByText('Доступно после установки приложения')).toBeVisible();
    expect(await welcome(page).evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.getByText('Продолжить').tap();
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.reload();
    await expect(page.getByText('Приложение установлено')).toBeVisible();
    await expect(page.getByText('Доступно после установки приложения')).toHaveCount(0);
    await page.getByText('Продолжить').tap();
    await page.reload();
    await expect(page.locator('header[data-connected="true"]')).toBeVisible();
    await expect(welcome(page)).toHaveCount(0);
  } finally { await context.close(); }
});

test('manual installation, confirmed installation and unsupported notifications', async ({ page, context }) => {
  await login(context);
  await page.addInitScript(() => { delete window.PushManager; });
  await page.goto('/');
  await expect(page.getByText(/Этот браузер не поддерживает уведомления/)).toBeVisible();
  await page.getByText('Установить приложение', { exact: true }).click();
  await expect(page.getByText(/В меню браузера/)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(page.getByText('Приложение установлено')).toBeVisible();
  await page.getByText('Продолжить').click();
  await page.getByLabel('Главное меню').click();
  await page.getByText('Настройки', { exact: true }).click();
  await expect(page.getByText('Приложение установлено')).toBeVisible();
});
