import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('worker suppresses stale, unverified and replayed pushes and closes cancelled calls', async () => {
  const handlers = {};
  const shown = [];
  let allowed = false;
  let claimed = false;
  const self = {
    addEventListener: (name, fn) => { handlers[name] = fn; },
    registration: {
      getNotifications: async () => shown,
      showNotification: async (_, options) => shown.push({ ...options, close() { this.closed = true; } }),
    },
  };
  const fetch = async (_, options) => {
    if (!allowed) throw new Error('offline');
    const { claim } = JSON.parse(options.body);
    if (claim && claimed) return { ok: false };
    if (claim) claimed = true;
    return { ok: true, json: async () => ({ remaining: 5000 }) };
  };
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self, fetch, AbortSignal, console, setTimeout: resolve => { allowed = false; resolve(); } });
  const push = data => {
    let work;
    handlers.push({ data: { json: () => data }, waitUntil: promise => { work = promise; } });
    return work;
  };
  const message = { type: 'incoming', deliveryId: 'delivery', callId: 'call', expiresAt: Date.now() + 5000 };
  await push(message);
  allowed = true;
  await push({ body: 'Incoming call' });
  await push({ ...message, expiresAt: Date.now() - 1 });
  assert.equal(shown.length, 0);
  await Promise.all([push(message), push(message)]);
  assert.equal(shown.length, 1);
  let work;
  handlers.message({ data: { type: 'reconcile', callId: 'call' }, waitUntil: p => { work = p; } });
  await work;
  assert.equal(shown[0].closed, true);
});

test('notification click focuses Connect or opens the same-origin root, ignoring supplied URLs', async () => {
  const handlers = {};
  const opened = [];
  let focused = 0, closed = 0, navigated = null;
  let windows = [];
  const self = { location: { origin: 'https://connect.example' }, addEventListener: (name, fn) => { handlers[name] = fn; },
    clients: { matchAll: async () => windows, openWindow: async (url) => opened.push(url) } };
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { self, URL });
  const click = async () => {
    let work;
    handlers.notificationclick({ notification: { data: { url: 'https://evil.example' }, close: () => closed++ }, waitUntil: (promise) => { work = promise; } });
    await work;
  };
  await click();
  assert.deepEqual(opened, ['https://connect.example/']);
  windows = [{ url: 'https://connect.example/', focus: async () => focused++ }];
  await click();
  assert.equal(focused, 1);
  windows = [{ url: 'https://connect.example/api/health', navigate: async (url) => { navigated = url; return { focus: async () => focused++ }; } }];
  await click();
  assert.equal(navigated, 'https://connect.example/');
  assert.equal(focused, 2);
  assert.equal(closed, 3);
});
