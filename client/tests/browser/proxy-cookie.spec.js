import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { sessionProxy } from '../../config/proxy.js';

test('Chrome keeps Secure HttpOnly Lax cookie through localhost proxy', async ({ browser }) => {
  // An in-memory HTTP stand-in only: no user records, tokens or database are created.
  const upstream = createServer((req, res) => {
    if (req.url === '/api/page') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><title>Cookie check</title>');
      return;
    }
    if (req.url === '/api/login') res.setHeader('Set-Cookie', 'connect_session=proxy-cookie-check; Path=/; HttpOnly; Secure; SameSite=Lax');
    if (req.url === '/api/logout') res.setHeader('Set-Cookie', 'connect_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ cookie: req.headers.cookie || '' }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const vite = await createViteServer({ configFile: false, root: fileURLToPath(new URL('../../', import.meta.url)), logLevel: 'silent',
    server: { port: 0, host: 'localhost', hmr: false, proxy: { '/api': sessionProxy(`http://127.0.0.1:${upstream.address().port}`) } } });
  const context = await browser.newContext();
  try {
    await vite.listen();
    const page = await context.newPage();
    await page.goto(`http://localhost:${vite.httpServer.address().port}/api/page`);
    await page.evaluate(() => fetch('/api/login', { method: 'POST', credentials: 'include' }));
    const cookie = (await context.cookies()).find((item) => item.name === 'connect_session');
    expect(cookie).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax', domain: 'localhost' });
    expect(await page.evaluate(() => document.cookie)).toBe('');
    await page.reload();
    expect(await page.evaluate(() => fetch('/api/session', { credentials: 'include' }).then((response) => response.json()))).toEqual({ cookie: 'connect_session=proxy-cookie-check' });
    await page.evaluate(() => fetch('/api/logout', { method: 'POST', credentials: 'include' }));
    expect((await context.cookies()).find((item) => item.name === 'connect_session')).toBeUndefined();
  } finally {
    await context.close();
    await vite.close();
    await new Promise((resolve) => upstream.close(resolve));
  }
});
