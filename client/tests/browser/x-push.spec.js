import { test, expect } from '@playwright/test';
import { generateVAPIDKeys } from '../../../server/node_modules/web-push/src/index.js';

test('worker registers without prompting; explicit enable, denial, push reception and account cleanup', async ({ browser }) => {
  const context = await browser.newContext({ permissions: ['notifications'], viewport: { width: 390, height: 844 } });
  await context.addCookies([{ name: 'connect_session', value: '1'.repeat(62) + 'bb', url: 'http://localhost:5174', httpOnly: true }]);
  const key = generateVAPIDKeys().publicKey;
  const posted = [];
  let claimed = false;
  await context.route('**/api/push/validate', route => {
    const { claim, deliveryId } = route.request().postDataJSON();
    if (deliveryId !== 'browser-test' || (claim && claimed)) return route.fulfill({ status: 410 });
    if (claim) claimed = true;
    return route.fulfill({ json: { remaining: 15000, name: 'Alice' } });
  });
  await context.route('**/api/push/config', (route) => route.fulfill({ json: { enabled: true, publicKey: key } }));
  await context.route('**/api/push/subscriptions', (route) => { posted.push(route.request().postDataJSON()); return route.fulfill({ status: 204 }); });
  await context.addInitScript(() => {
    window.permissionRequests = 0;
    window.permissionValue = 'default';
    window.permissionDecision = 'denied';
    window.subscribeCalls = 0;
    window.mockSubscription = null;
    Object.defineProperty(Notification, 'permission', { get: () => window.permissionValue });
    Notification.requestPermission = async () => { window.permissionRequests++; return window.permissionValue = window.permissionDecision; };
    PushManager.prototype.getSubscription = async () => window.mockSubscription;
    PushManager.prototype.subscribe = async (options) => {
      window.subscribeCalls++;
      return window.mockSubscription = { options,
        toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/browser-test', keys: { p256dh: 'test-key', auth: 'test-auth' } }),
        unsubscribe: async () => { localStorage.setItem('test:unsubscribed', String(Number(localStorage.getItem('test:unsubscribed') || 0) + 1)); window.mockSubscription = null; return true; },
      };
    };
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  let registrationId;
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    for (const registration of registrations) if (registration.scopeURL === 'http://localhost:5174/' && !registration.isDeleted) registrationId = registration.registrationId;
  });
  await cdp.send('ServiceWorker.enable');
  async function enable() {
    await page.getByRole('button', { name: 'Главное меню' }).click();
    await page.getByRole('menuitem', { name: 'Enable notifications' }).click();
  }
  try {
    await page.goto('/');
    await expect(page.locator('header[data-connected="true"]')).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    expect(await page.evaluate(() => window.permissionRequests)).toBe(0);
    await enable();
    await expect(page.getByText(/Уведомления не разрешены/)).toBeVisible();
    expect(posted).toHaveLength(0);
    await page.evaluate(() => { window.permissionValue = 'default'; window.permissionDecision = 'granted'; });
    await enable();
    await expect(page.getByText('Уведомления включены на этом устройстве.')).toBeVisible();
    expect(posted).toHaveLength(1);
    expect(await page.evaluate(() => window.permissionRequests)).toBe(2);
    await enable();
    await expect.poll(() => posted.length).toBe(2);
    expect(await page.evaluate(() => window.subscribeCalls)).toBe(1);
    await expect.poll(() => registrationId).toBeTruthy();
    // Deliver a real PushEvent to Chrome's worker, without contacting FCM/APNs.
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: 'http://localhost:5174', registrationId, data: JSON.stringify({ deliveryId: 'browser-test', type: 'incoming', callId: 'browser-call', expiresAt: Date.now() + 60000 }) });
    await expect.poll(() => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => n.body))).toContain('Connect · Alice');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await Promise.all([page.waitForEvent('domcontentloaded'), page.getByRole('menuitem', { name: 'Switch to Test User' }).click()]);
    await expect.poll(async () => (await (await page.request.get('/api/auth/session')).json()).user?.name).toBe('Test User');
    await expect(page.locator('header[data-connected="true"]')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('test:unsubscribed'))).toBe('1');
    await page.evaluate(() => { window.permissionValue = 'granted'; });
    await enable();
    await expect(page.getByText('Уведомления включены на этом устройстве.')).toBeVisible();
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign Up' })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('test:unsubscribed'))).toBe('2');
  } finally { await context.close(); }
});
