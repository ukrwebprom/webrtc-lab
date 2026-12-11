import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuth } from '../../server/src/auth.js';
import { io } from 'socket.io-client';

test('contacts preserve users, remain private and survive restart; presence handles multiple sessions', { timeout: 20000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'connect-contacts-'));
  const dbPath = join(directory, 'test.sqlite');
  const auth = createAuth({ dbPath, clientId: 'test' });
  const cookie = (id) => `connect_session=${String(id).repeat(64)}`;
  for (let id = 1; id <= 3; id++) {
    auth.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, `google-${id}`, 10000000 + id, `${id}@private.example`, `User ${id}`, '', 'created', 'login');
    auth.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(createHash('sha256').update(String(id).repeat(64)).digest('hex'), id, Date.now() + 3600000);
  }
  const originalUsers = auth.db.prepare('SELECT * FROM users ORDER BY id').all();
  auth.db.close();
  let server;
  const sockets = [];
  const base = 'http://127.0.0.1:3105';
  const start = async () => {
    server = spawn(process.execPath, ['src/index.js'], {
      cwd: new URL('../../server/', import.meta.url),
      env: { ...process.env, PORT: '3105', HOST: '127.0.0.1', SQLITE_PATH: dbPath },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('Server exited'); })]);
  };
  const stop = async () => { const exited = once(server, 'exit'); server.kill(); await exited; };
  const request = (id, path = '', method = 'GET', body, origin = base) => fetch(`${base}/api/contacts${path}`, {
    method, headers: { ...(id ? { Cookie: cookie(id) } : {}), Origin: origin, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const until = async (predicate) => {
    const end = Date.now() + 4000;
    while (!predicate()) {
      if (Date.now() > end) throw new Error('Presence timed out');
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  };
  const connect = (id) => {
    const socket = io(base, { extraHeaders: { Cookie: cookie(id) }, reconnection: false });
    socket.on('contacts:update', (list) => { socket.contacts = list; });
    socket.on('users:update', () => assert.fail('Global presence must not be broadcast'));
    sockets.push(socket);
    return socket;
  };
  try {
    await start();
    for (const [path, method, body] of [['', 'GET'], ['/search?connectId=10000002', 'GET'], ['', 'POST', { connectId: '10000002' }], ['/2', 'DELETE']]) {
      assert.equal((await request(null, path, method, body)).status, 401);
    }
    assert.equal((await request(1, '', 'POST', { connectId: '10000002' }, 'https://other.example')).status, 403);
    assert.equal((await request(1, '/search?connectId=1000')).status, 400);
    assert.equal((await request(1, '/search?connectId=99999999')).status, 404);
    assert.equal((await request(1, '/search?connectId=10000001')).status, 400);
    assert.equal((await request(1, '', 'POST', { connectId: '10000001' })).status, 400);
    const found = await (await request(1, '/search?connectId=10000002')).json();
    assert.deepEqual(Object.keys(found.user).sort(), ['avatarUrl', 'connectId', 'id', 'name']);
    const alice = connect(1);
    const aliceTab = connect(1);
    const bob = connect(2);
    await until(() => sockets.every((socket) => socket.contacts));
    const added = await Promise.all([request(1, '', 'POST', { connectId: '10000002' }), request(1, '', 'POST', { connectId: '10000002' })]);
    assert.deepEqual(added.map((res) => res.status).sort(), [200, 201]);
    await until(() => alice.contacts?.length === 1 && aliceTab.contacts?.length === 1);
    assert.equal(alice.contacts[0].online, true);
    assert.equal(alice.contacts[0].socketId, bob.id);
    assert.deepEqual([alice.contacts[0].column, alice.contacts[0].row], [0, 0]);
    assert.equal((await request(null, '/2/position', 'PATCH', { column: 2, row: 2 })).status, 401);
    assert.equal((await request(3, '/2/position', 'PATCH', { column: 2, row: 2 })).status, 404);
    for (const position of [{ column: -1, row: 0 }, { column: 8, row: 0 }, { column: 1.5, row: 0 }, { column: 0, row: 1000 }]) {
      assert.equal((await request(1, '/2/position', 'PATCH', position)).status, 400);
    }
    assert.equal((await request(1, '/2/position', 'PATCH', { column: 2, row: 2 })).status, 200);
    await until(() => alice.contacts[0].column === 2 && aliceTab.contacts[0].row === 2);
    await request(1, '', 'POST', { connectId: '10000003' });
    const positions = (await (await request(1)).json()).contacts;
    assert.deepEqual([positions[1].column, positions[1].row], [0, 0]);
    assert.equal((await request(1, '/3/position', 'PATCH', { column: 2, row: 2 })).status, 409);
    await request(1, '/3', 'DELETE');
    assert.deepEqual(bob.contacts, []);
    assert.deepEqual((await (await request(2)).json()).contacts, []);
    assert.deepEqual((await (await request(3)).json()).contacts, []);
    await request(3, '/2', 'DELETE');
    assert.equal((await (await request(1)).json()).contacts.length, 1);
    const bobTab = connect(2);
    await until(() => bobTab.contacts);
    bob.disconnect();
    await until(() => alice.contacts[0].socketId === bobTab.id);
    assert.equal(alice.contacts[0].online, true);
    bobTab.disconnect();
    await until(() => alice.contacts[0].online === false);
    assert.equal(alice.contacts[0].socketId, null);
    sockets.forEach((socket) => socket.disconnect());
    await stop();
    await start();
    const restored = await (await request(1)).json();
    assert.equal(restored.contacts.length, 1);
    assert.equal(restored.contacts[0].connectId, '10000002');
    assert.equal(restored.contacts[0].online, false);
    assert.deepEqual([restored.contacts[0].column, restored.contacts[0].row], [2, 2]);
    for (let i = 0; i < 20; i++) assert.equal((await request(1, '/search?connectId=10000002')).status, 200);
    const limited = await request(1, '/search?connectId=10000002');
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    assert.equal((await request(1, '', 'POST', { connectId: '10000003' })).status, 429);
    assert.equal((await request(2, '/search?connectId=10000001')).status, 200);
    assert.equal((await request(1, '/2', 'DELETE')).status, 204);
    assert.deepEqual((await (await request(1)).json()).contacts, []);
    await stop();
    const reopened = createAuth({ dbPath, clientId: 'test' });
    assert.deepEqual(reopened.db.prepare('SELECT * FROM users ORDER BY id').all(), originalUsers);
    assert.equal(reopened.db.prepare('SELECT count(*) AS total FROM sessions').get().total, 3);
    reopened.db.close();
  } finally {
    sockets.forEach((socket) => socket.disconnect());
    if (server && server.exitCode === null && server.signalCode === null) await stop();
    for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(dbPath + suffix); } catch (err) { if (err.code !== 'ENOENT') throw err; } }
    rmdirSync(directory);
  }
});
