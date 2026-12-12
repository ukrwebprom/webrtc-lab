// Push only: deliberately no fetch handler or offline cache of the application.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data?.json() || {}; } catch { /* Safe generic fallback. */ }
  event.waitUntil(self.registration.showNotification('Connect', {
    body: typeof message.body === 'string' ? message.body.slice(0, 200) : 'New notification',
    tag: 'connect-test', icon: '/icons/connect.svg',
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL('/', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        const target = new URL(client.url).pathname === '/' ? client : await client.navigate(url);
        await target?.focus();
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
