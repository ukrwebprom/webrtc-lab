import { test, expect } from '@playwright/test';

test('statistics require the verified owner and refresh on desktop and mobile', async ({ page, context }, info) => {
  const api = '/api/admin/statistics';
  await page.goto('/admin');
  await expect(page.getByText(/Доступ только для владельца/)).toBeVisible();
  expect((await page.request.get(api)).status()).toBe(401);
  const session = id => context.addCookies([{ name: 'connect_session', value: id.repeat(64), url: 'http://localhost:5174', httpOnly: true }]);
  await session('3');
  expect((await page.request.get(api)).status()).toBe(403);
  await session('1');
  expect((await page.request.get(api + '?period=unknown')).status()).toBe(400);
  await page.clock.install();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Статистика' })).toBeVisible();
  await expect(page.getByText('Постоянные аккаунты').locator('..').locator('strong')).toHaveText('5');
  await expect(page.getByText('Нет данных')).toHaveCount(5);
  await page.screenshot({ path: info.outputPath('admin.png'), fullPage: true });
  const next = page.waitForResponse(response => response.url().includes(api + '?period=week'));
  await page.clock.fastForward(31000);
  await next;
  await page.setViewportSize({ width: 320, height: 700 });
  for (const period of ['Сегодня', 'Вчера', '30 дней', 'Всё время', '7 дней']) {
    await page.getByRole('button', { name: period }).click();
    await expect(page.getByRole('button', { name: period })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  await page.screenshot({ path: info.outputPath('mobile.png'), fullPage: true });
});
