import { test, expect } from '@playwright/test';

test('anonymous guest and member submissions, consent, filters, read, process and confirmed deletion', async ({ page, context, browser }, info) => {
  const tab = () => page.getByRole('tab', { name: /Обратная связь/ });
  const button = name => page.getByRole('button', { name, exact: true });
  async function submit(message, consent) {
    await page.goto('/');
    if (consent) {
      await expect(page.locator('header[data-connected="true"]')).toBeVisible();
      const caller = await browser.newPage({ permissions: ['microphone'] });
      try {
        await caller.goto('/');
        await caller.getByLabel('Ваше имя').fill('Call peer');
        await caller.getByLabel('Connect ID собеседника').fill('10000001');
        await caller.getByText('Позвонить', { exact: true }).click();
        await button('Accept').click();
        await expect(page.getByText('Connected', { exact: true })).toBeVisible({ timeout: 15000 });
        await button('Hang up').click();
      } finally { await caller.close(); }
    }
    await button('Главное меню').click();
    await page.getByRole('menuitem', { name: 'Обратная связь' }).click();
    const dialog = page.getByRole('dialog', { name: 'Обратная связь' });
    const check = dialog.getByRole('checkbox');
    await expect(check).not.toBeChecked();
    await expect(button('Отправить')).toBeDisabled();
    if (consent) {
      await check.check();
      await dialog.getByRole('combobox').click();
      await page.getByRole('option', { name: 'Предложить улучшение' }).click();
    }
    await dialog.getByLabel('Ваше сообщение').fill(message);
    if (!consent) await page.screenshot({ path: info.outputPath('form.png'), animations: 'disabled' });
    const sent = page.waitForRequest('**/api/feedback');
    await button('Отправить').click();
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
    await expect(page.getByText('Спасибо! Ваше сообщение поможет нам сделать Connect лучше')).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 720 });
  await submit('Гостевой отзыв', false);
  await context.addCookies([{ name: 'connect_session', value: '1'.repeat(64), url: 'http://localhost:5174', httpOnly: true }]);
  await submit('Предложение участника', true);
  await page.goto('/admin');
  await expect(tab()).toContainText('2');
  await tab().click();
  await expect(page.getByRole('list').getByRole('button').first()).toContainText('Предложение участника');
  await page.getByText('Предложение участника').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Техническая информация');
  await expect(dialog).toContainText('Chrome');
  await expect(dialog).toContainText('Соединение установлено');
  await page.screenshot({ path: info.outputPath('detail.png'), animations: 'disabled' });
  await button('Отметить как обработанное').click();
  await expect(dialog).toHaveCount(0);
  await expect(tab()).toContainText('1');
  await page.getByRole('combobox', { name: 'Статус' }).click();
  await page.getByRole('option', { name: 'Новое' }).click();
  await expect(page.getByText('Гостевой отзыв')).toBeVisible();
  await expect(page.getByText('Предложение участника')).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Категория' }).click();
  await page.getByRole('option', { name: 'Сообщить о проблеме' }).click();
  await page.getByText('Гостевой отзыв').click();
  await expect(dialog).toContainText('Прочитанное');
  await expect(dialog).not.toContainText('Техническая информация');
  await button('Удалить').click();
  await button('Отмена').click();
  await expect(dialog).toContainText('Гостевой отзыв');
  await button('Удалить').click();
  await page.getByRole('dialog', { name: 'Удалить сообщение?' }).getByText('Удалить', { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tab()).toContainText('0');
  await expect(page.getByText('Нет сообщений')).toBeVisible();
  await page.reload();
  await tab().click();
  await expect(page.getByText('Обработанное', { exact: true })).toBeVisible();
  await expect(page.getByText('Гостевой отзыв')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
