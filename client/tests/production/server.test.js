import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuth } from '../../../server/src/auth.js';
import { adminEmail } from '../../../server/src/statistics.js';

test('password account, desktop and cookie survive a production server restart', { timeout: 20000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'connect-restart-'));
  const base = 'http://127.0.0.1:3105';
  const request = (path, cookie = '', body) => fetch(base + '/api/' + path, {
    method: body ? 'POST' : 'GET', headers: { origin: base, cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const token = response => response.headers.get('set-cookie').split(';')[0];
  const password = 'temporary-test-value';
  let connectId, account, contactId;
  try {
    const seed = createAuth({ dbPath: join(dir, 'db.sqlite'), clientId: 'test',
      verifyToken: async credential => ({ sub: 'owner', name: 'Owner', email: adminEmail, email_verified: credential === 'verified' }) });
    const ownerCookies = {};
    for (const credential of ['unverified', 'verified']) {
      await seed.login({ headers: {}, body: { credential } }, {
        cookie(name, value) { ownerCookies[credential] = name + '=' + value; return this; }, json() {},
      });
    }
    seed.db.close();
    for (const restart of [false, true]) {
      const env = { ...process.env, NODE_ENV: 'production', PORT: '3105', HOST: '127.0.0.1', SQLITE_PATH: join(dir, 'db.sqlite') };
      delete env.PUBLIC_BASE_URL;
      if (restart) env.PUBLIC_BASE_URL = 'https://independent.example:8443/';
      const server = spawn(process.execPath, [fileURLToPath(new URL('../../../server/src/index.js', import.meta.url))], { env });
      try {
        await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('Startup failed'); })]);
        const defaults = parseEnv(readFileSync(new URL('../../../deploy/production.env', import.meta.url), 'utf8'));
        const config = await new Promise((resolve, reject) => {
          get(base + '/api/auth/config', { headers: { Host: 'untrusted.example', 'X-Forwarded-Host': 'other.example' } }, async response => {
            let body = '';
            for await (const chunk of response) body += chunk;
            resolve(body);
          }).on('error', reject);
        });
        assert.equal(JSON.parse(config).publicBaseUrl, restart ? 'https://independent.example:8443' : defaults.PUBLIC_BASE_URL);
        const guest = await request('auth/session', '', {});
        const dashboard = cookie => fetch(base + '/admin', { headers: { cookie } });
        assert.equal((await dashboard('')).status, 401);
        assert.equal((await dashboard(token(guest))).status, 403);
        assert.equal((await request('admin/statistics', ownerCookies.unverified)).status, 403);
        assert.equal((await dashboard(ownerCookies.verified)).status, 200);
        const stats = await request('admin/statistics?period=all', ownerCookies.verified);
        assert.match(stats.headers.get('cache-control'), /no-store/);
        const { totals, live } = await stats.json();
        assert.equal(totals.guests, restart ? 3 : 1);
        assert.equal(totals.accounts, restart ? 1 : 0);
        assert.equal(totals.reserved, restart ? 1 : 0);
        assert.equal(live.google, 1);
        assert.equal(live.password, restart ? 1 : 0);
        const inbox = 'admin/feedback';
        const edit = (method, cookie, origin = base) => fetch(base + '/api/' + inbox + '/1', {
          method, headers: { origin, cookie, 'Content-Type': 'application/json' },
          body: method === 'PATCH' ? JSON.stringify({ status: 'processed' }) : undefined,
        });
        const feedback = { category: 'experience', message: 'First review' };
        if (!restart) {
          assert.equal((await request('feedback', '', feedback)).status, 201);
          assert.equal((await request(inbox)).status, 401);
          for (const cookie of [token(guest), ownerCookies.unverified]) {
            assert.equal((await request(inbox, cookie)).status, 403);
            for (const method of ['PATCH', 'DELETE']) assert.equal((await edit(method, cookie)).status, 403);
          }
          assert.equal((await edit('DELETE', ownerCookies.verified, 'https://example.test')).status, 403);
          const malformed = await fetch(base + '/api/auth/reserve', { method: 'POST',
            headers: { origin: base, cookie: token(guest), 'Content-Type': 'application/json' },
            body: '{"password":' + password });
          assert.equal(malformed.status, 400);
          assert.equal((await malformed.text()).includes(password), false);
          connectId = (await guest.json()).user.connectId;
          const reserved = await request('auth/reserve', token(guest), { connectId, password, confirmation: password, name: 'Alex' });
          assert.equal(reserved.status, 200);
          assert.match(reserved.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/i);
          account = token(reserved);
          assert.equal((await request('admin/statistics', account)).status, 403);
          assert.equal((await request(inbox, account)).status, 403);
          assert.equal((await edit('PATCH', account)).status, 403);
          assert.equal((await (await request('auth/session', token(guest))).json()).user, null);
          const peer = await request('auth/session', '', {});
          contactId = (await peer.json()).user.connectId;
          assert.ok((await request('contacts', account, { connectId: contactId })).ok);
          assert.ok((await request('contacts/folders', account, { name: 'Friends' })).ok);
        } else {
          const list = await (await request(inbox, ownerCookies.verified)).json();
          assert.equal(list.newFeedback, 1);
          assert.equal(list.items[0].message, feedback.message);
          assert.equal(list.items[0].technical, null);
          assert.equal((await edit('PATCH', ownerCookies.verified)).status, 200);
          assert.equal((await edit('DELETE', ownerCookies.verified)).status, 200);
          assert.equal((await (await request(inbox, ownerCookies.verified)).json()).items.length, 0);
          assert.equal((await (await request('auth/session', account)).json()).user.connectId, connectId);
          const login = await request('auth/login', token(guest), { connectId, password });
          assert.equal(login.status, 200);
          const desktop = await (await request('contacts/desktop', token(login))).json();
          assert.equal(desktop.contacts[0].connectId, contactId);
          assert.equal(desktop.folders[0].name, 'Friends');
          assert.equal((await request('push/config', token(login))).status, 200);
          assert.equal((await request('call/' + connectId, token(login))).status, 409);
        }
      } finally {
        if (server.exitCode === null) {
          const exit = once(server, 'exit');
          server.kill();
          await exit;
        }
      }
    }
  } finally { rmSync(dir, { recursive: true }); }
});

test('production serves assets, API and Socket.IO on one port', { timeout: 15000 }, async () => {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../../../server/src/index.js', import.meta.url))], {
    // Deliberately use a different working directory to verify static paths.
    cwd: new URL('../../', import.meta.url),
    env: { ...process.env, NODE_ENV: 'production', PORT: '3104', HOST: '127.0.0.1', SQLITE_PATH: ':memory:' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const clients = [];
  try {
    await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(([code]) => { throw new Error(`Server exited: ${code}`); }),
    ]);
    const base = 'http://127.0.0.1:3104';
    const page = await fetch(base);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /<title>Connect<\/title>/);
    assert.equal(await (await fetch(base + '/call/12345678')).text(), html);
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map((match) => match[1]);
    assert.ok(assets.some((path) => path.endsWith('.js')));
    assert.ok(assets.some((path) => path.endsWith('.css')));
    for (const path of assets) {
      const asset = await fetch(base + path);
      assert.equal(asset.status, 200);
      assert.doesNotMatch(asset.headers.get('content-type'), /text\/html/);
    }
    assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
    assert.equal((await fetch(base + '/api/missing')).status, 404);
    assert.equal((await fetch(base + '/assets/missing.js')).status, 404);
    const worker = await fetch(base + '/sw.js');
    assert.equal(worker.status, 200);
    assert.match(worker.headers.get('content-type'), /javascript/);
    assert.equal(worker.headers.get('cache-control'), 'no-store');
    assert.match(await worker.text(), /notificationclick/);
    assert.equal((await fetch(base + '/manifest.webmanifest')).status, 200);
    assert.equal((await fetch(base + '/api/push/config')).status, 401);
    assert.equal((await fetch(base + '/api/push/subscriptions', { method: 'POST', headers: { Origin: 'https://foreign.example' } })).status, 403);
    for (const transport of ['polling', 'websocket']) {
      const socket = io(base, { transports: [transport], reconnection: false });
      clients.push(socket);
      const [error] = await once(socket, 'connect_error');
      assert.equal(error.message, 'Unauthorized');
    }

  } finally {
    clients.forEach((socket) => socket.disconnect());
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
  }
});
