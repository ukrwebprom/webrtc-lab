// Push only: deliberately no fetch handler or offline cache of the application.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
async function validate(data, claim = false) {
  const start = Date.now();
  try {
    const response = await fetch('/api/push/validate', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000),
      body: JSON.stringify({ ...data, claim }),
    });
    if (!response.ok) return false;
    const result = await response.json();
    return result.remaining > Date.now() - start ? result : null;
  } catch { return false; }
}

async function reconcile(callId) {
  for (const notification of await self.registration.getNotifications()) {
    const data = notification.data;
    if (callId ? data?.callId === callId : !data?.deliveryId || !await validate(data)) notification.close();
  }
}
self.addEventListener('activate', event => event.waitUntil(Promise.all([self.clients.claim(), reconcile()])));
self.addEventListener('message', event => {
  if (event.data?.type === 'reconcile') event.waitUntil(reconcile(event.data.callId));
});

async function display({ deliveryId, type, callId, expiresAt }) {
  if (type !== 'incoming' || !deliveryId || !callId || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return;
  const data = { deliveryId, type, callId };
  const tag = 'connect-call-' + callId;
  const current = await validate(data, true);
  if (!current) return;
  console.info('push.show', type, callId);
  await self.registration.showNotification('Incoming call', {
    lang: 'en',
    body: 'Connect · ' + current.name,
    tag, data, icon: '/icons/connect.svg', renotify: false,
  });
  // Keep checking while the browser permits this push event to stay alive.
  const until = Date.now() + Math.min(current.remaining, 30000);
  while (Date.now() < until && await validate(data)) {
    if (!(await self.registration.getNotifications({ tag })).some(n => n.data?.deliveryId === deliveryId)) return;
    await new Promise(resolve => setTimeout(resolve, Math.min(2000, until - Date.now())));
  }
  for (const n of await self.registration.getNotifications({ tag })) {
    if (n.data?.deliveryId === deliveryId) n.close();
  }
}
self.addEventListener('push', (event) => {
  let message;
  try { message = event.data?.json(); } catch { return; }
  if (message) event.waitUntil(display(message));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL('/', self.location.origin).href;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        const path = new URL(client.url).pathname;
        const target = path === '/' || path.startsWith('/call/') ? client : await client.navigate(url);
        await target?.focus();
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
