import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { io } from 'socket.io-client';

test('presence, validation, disconnect, reconnect and server restart', { timeout: 20000 }, async () => {
  let server;
  const clients = [];
  const start = async () => {
    server = spawn(process.execPath, ['src/index.js'], {
      cwd: new URL('../../server/', import.meta.url),
      env: { ...process.env, PORT: '3101' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await once(server.stdout, 'data');
  };
  const stop = async () => {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  };
  const client = (name) => {
    const socket = io('http://localhost:3101', {
      autoConnect: false, auth: { name }, reconnectionDelay: 100,
      reconnectionDelayMax: 200, randomizationFactor: 0,
    });
    socket.on('users:update', (users) => { socket.roster = users; });
    clients.push(socket);
    return socket;
  };
  const until = async (predicate) => {
    const deadline = Date.now() + 5000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for presence update');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  try {
    await start();
    for (const name of ['', '   ', 'x'.repeat(41), 123]) {
      const invalid = client(name);
      const rejected = once(invalid, 'connect_error');
      invalid.connect();
      await rejected;
      assert.equal(invalid.connected, false);
      invalid.disconnect();
    }
    const alice = client(' Alice ');
    const bob = client('Bob');
    alice.connect();
    bob.connect();
    await until(() => alice.roster?.length === 2 && bob.roster?.length === 2);
    assert.notEqual(alice.id, bob.id);
    assert.deepEqual(alice.roster, bob.roster);
    assert.deepEqual(alice.roster.map((user) => user.name).sort(), ['Alice', 'Bob']);
    const oldId = bob.id;
    bob.disconnect();
    await until(() => alice.roster.length === 1);
    bob.connect();
    await until(() => alice.roster.length === 2 && bob.connected);
    assert.notEqual(bob.id, oldId);
    const transportId = bob.id;
    bob.io.engine.close();
    await until(() => bob.connected && bob.id !== transportId && alice.roster.length === 2);
    assert.equal(new Set(alice.roster.map((user) => user.id)).size, 2);
    await stop();
    await until(() => !alice.connected && !bob.connected);
    await start();
    await until(() => alice.connected && bob.connected && alice.roster?.length === 2 && bob.roster?.length === 2);
    assert.deepEqual(alice.roster, bob.roster);
    bob.disconnect();
    await until(() => alice.roster.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(bob.connected, false);
    assert.equal(alice.roster.length, 1);
  } finally {
    clients.forEach((socket) => socket.disconnect());
    if (server && server.exitCode === null && server.signalCode === null) await stop();
  }
});
