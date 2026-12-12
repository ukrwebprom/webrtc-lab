import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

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
