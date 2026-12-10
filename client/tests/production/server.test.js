import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

test('production serves assets, API and Socket.IO on one port', { timeout: 15000 }, async () => {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../../../server/src/index.js', import.meta.url))], {
    // Deliberately use a different working directory to verify static paths.
    cwd: new URL('../../', import.meta.url),
    env: { ...process.env, NODE_ENV: 'production', PORT: '3104', HOST: '127.0.0.1' },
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
    assert.match(html, /WebRTC Lab/);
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
    for (const transport of ['polling', 'websocket']) {
      const socket = io(base, { autoConnect: false, auth: { name: transport }, transports: [transport], reconnection: false });
      clients.push(socket);
      const connected = once(socket, 'connect');
      socket.connect();
      await connected;
      assert.equal(socket.io.engine.transport.name, transport);
    }
    const incoming = once(clients[1], 'call:incoming');
    clients[0].emit('call:start', { callId: 'production-smoke', targetId: clients[1].id });
    assert.equal((await incoming)[0].peer.id, clients[0].id);
    const declined = once(clients[0], 'call:ended');
    clients[1].emit('call:decline', { callId: 'production-smoke' });
    assert.equal((await declined)[0].reason, 'declined');
  } finally {
    clients.forEach((socket) => socket.disconnect());
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
  }
});
