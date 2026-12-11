import { test, expect } from '@playwright/test';

test('mouse and touch move contacts without reordering; conflicts and failures roll back', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true });
  await context.addCookies([{ name: 'connect_session', value: '4'.repeat(64), url: 'http://localhost:5174', httpOnly: true }]);
  const page = await context.newPage();
  try {
    await page.goto('/');
    await expect(page.getByText('Online', { exact: true })).toBeVisible();
    for (const connectId of ['10000005', '10000003']) await page.evaluate(async (connectId) => {
      const response = await fetch('/api/contacts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ connectId }) });
      if (!response.ok) throw new Error('Cannot prepare contacts');
    }, connectId);
    const icon = page.getByRole('button', { name: 'Evan, Offline', exact: true });
    const item = page.locator('[data-contact-id="5"]');
    const other = page.locator('[data-contact-id="3"]');
    await expect(icon).toBeVisible();
    let writes = 0;
    page.on('request', (request) => { if (request.method() === 'PATCH') writes++; });
    async function drag(dx, dy) {
      const before = writes;
      const box = await icon.boundingBox();
      await page.mouse.move(box.x + 40, box.y + 35);
      await page.mouse.down();
      await page.mouse.move(box.x + 40 + dx, box.y + 35 + dy, { steps: 8 });
      expect(writes).toBe(before);
      await page.mouse.up();
    }
    await drag(224, 128);
    await expect(item).toHaveAttribute('data-column', '2');
    await expect(item).toHaveAttribute('data-row', '1');
    await expect.poll(() => writes).toBe(1);
    await expect(page.getByRole('menu')).not.toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('desktop-position.png') });
    await expect(other).toHaveAttribute('data-column', '1');
    await drag(-112, -128); // occupied cell
    await expect(item).toHaveAttribute('data-column', '2');
    expect(writes).toBe(1);
    await drag(-400, 0); // outside canvas
    await expect(item).toHaveAttribute('data-column', '2');
    expect(writes).toBe(1);
    await page.route('**/api/contacts/5/position', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'Эта ячейка уже занята.' }) }));
    await drag(112, 0);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(item).toHaveAttribute('data-column', '2');
    await page.unroute('**/api/contacts/5/position');
    await drag(448, 0); // column 6, accessible by scrolling on a phone
    await expect(item).toHaveAttribute('data-column', '6');
    await page.reload();
    await expect(item).toHaveAttribute('data-column', '6');
    await page.setViewportSize({ width: 390, height: 844 });
    const beforeResize = writes;
    const viewport = page.getByLabel('Рабочий стол контактов', { exact: true });
    await viewport.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
    await expect(icon).toBeInViewport();
    expect(writes).toBe(beforeResize);
    const box = await icon.boundingBox();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 40, y: box.y + 35 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 40, y: box.y + 163 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(item).toHaveAttribute('data-row', '2');
    await expect(page.getByRole('menu')).not.toBeVisible();
    const beforeCancel = writes;
    const moved = await icon.boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: moved.x + 40, y: moved.y + 35 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: moved.x + 40, y: moved.y + 163 }] });
    await page.screenshot({ path: testInfo.outputPath('touch-drag.png') });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect(item).toHaveAttribute('data-row', '2');
    expect(writes).toBe(beforeCancel);
    await icon.click();
    await expect(page.getByRole('menuitem', { name: 'Remove contact' })).toBeVisible();
  } finally { await context.close(); }
});
