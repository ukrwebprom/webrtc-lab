import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { io } from 'socket.io-client';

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
