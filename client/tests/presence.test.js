import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { io } from 'socket.io-client';
import { createPresence } from '../../server/src/presence.js';

test('presence waits exactly 60 seconds, cancels pending offline and counts all authorized sockets', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const users = new Map();
  let broadcasts = 0;
  const presence = createPresence(users, () => broadcasts++);
  const connect = (socket) => { users.set(socket, { userId: 1 }); presence.connect(1); };
  const disconnect = (socket) => { users.delete(socket); presence.disconnect(1); };
  connect('tab'); connect('device');
  disconnect('tab');
  t.mock.timers.tick(60000);
  assert.equal(presence.online(1), true);
  disconnect('device');
  t.mock.timers.tick(59999);
  assert.equal(presence.online(1), true);
  connect('reconnected');
  t.mock.timers.tick(60000);
  assert.equal(presence.online(1), true);
  disconnect('reconnected');
  t.mock.timers.tick(59999);
  assert.equal(presence.online(1), true);
  const before = broadcasts;
  t.mock.timers.tick(1);
  assert.equal(presence.online(1), false);
  assert.equal(broadcasts, before + 1);
  assert.equal(presence.online(2), false);
  presence.dispose();
});

test('unauthenticated sockets are rejected', { timeout: 10000 }, async () => {
  const server = spawn(process.execPath, ['src/index.js'], { cwd: new URL('../../server/', import.meta.url), env: { ...process.env, PORT: '3101', SQLITE_PATH: ':memory:' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('Server exited'); })]);
    const socket = io('http://localhost:3101', { reconnection: false, auth: { name: 'Impostor' } });
    const [error] = await once(socket, 'connect_error');
    assert.equal(error.message, 'Unauthorized');
    socket.disconnect();
  } finally { const exited = once(server, 'exit'); server.kill(); await exited; }
});
