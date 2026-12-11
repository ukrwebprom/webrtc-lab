import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createServer as createViteServer } from 'vite';
import { io } from 'socket.io-client';
import { sessionProxy } from '../config/proxy.js';

const { Server } = createRequire(new URL('../../server/package.json', import.meta.url))('socket.io');

test('proxy preserves secure cookies and credentials, routes polling/WebSocket, rejects foreign origins', { timeout: 15000 }, async () => {
  let requests = 0;
  const upstream = createServer((req, res) => {
    requests++;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Set-Cookie', 'connect_session=proxy-test; Path=/; HttpOnly; Secure; SameSite=Lax');
    res.end(JSON.stringify({ origin: req.headers.origin, host: req.headers.host, protocol: req.headers['x-forwarded-proto'], cookie: req.headers.cookie }));
  });
  const sockets = new Server(upstream);
  sockets.use((socket, next) => socket.request.headers.cookie === 'connect_session=proxy-test' ? next() : next(new Error('Unauthorized')));
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const target = `http://127.0.0.1:${upstream.address().port}`;
  const vite = await createViteServer({
    configFile: false, root: new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    logLevel: 'silent', server: { port: 0, host: '127.0.0.1', hmr: false, proxy: {
      '/api': sessionProxy(target), '/socket.io': sessionProxy(target, true),
    } },
  });
  const clients = [];
  try {
    await vite.listen();
    const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
    const response = await fetch(base + '/api/auth/google', { method: 'POST', headers: { Origin: base, Cookie: 'connect_session=proxy-test' } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { origin: target, host: new URL(target).host, protocol: 'http', cookie: 'connect_session=proxy-test' });
    assert.match(response.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
    const before = requests;
    for (const headers of [{}, { Origin: 'https://evil.example' }, { Origin: 'null' }]) {
      assert.equal((await fetch(base + '/api/contacts', { method: 'POST', headers })).status, 403);
    }
    assert.equal(requests, before);
    for (const transport of ['polling', 'websocket']) {
      const socket = io(base, { autoConnect: false, reconnection: false, transports: [transport], extraHeaders: { Origin: base, Cookie: 'connect_session=proxy-test' } });
      clients.push(socket);
      const connected = once(socket, 'connect');
      socket.connect();
      await connected;
      assert.equal(socket.io.engine.transport.name, transport);
    }
    const forbidden = io(base, { autoConnect: false, reconnection: false, transports: ['websocket'], extraHeaders: { Origin: 'https://evil.example', Cookie: 'connect_session=proxy-test' } });
    clients.push(forbidden);
    const rejected = once(forbidden, 'connect_error');
    forbidden.connect();
    await rejected;
    assert.equal(forbidden.connected, false);
  } finally {
    clients.forEach((client) => client.disconnect());
    await vite.close();
    await new Promise((resolve) => sockets.close(resolve));
  }
});
