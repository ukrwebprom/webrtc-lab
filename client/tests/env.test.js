import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

// Compare without printing the user's configured value.
test('server loads the root .env when launched from server directory', { timeout: 10000, skip: !existsSync(new URL('../../.env', import.meta.url)) }, async () => {
  const original = process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_ID;
  loadEnvFile(new URL('../../.env', import.meta.url));
  const expected = process.env.GOOGLE_CLIENT_ID || '';
  if (original === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = original;
  const env = { ...process.env, PORT: '3112', SQLITE_PATH: ':memory:' };
  delete env.GOOGLE_CLIENT_ID;
  delete env.NODE_ENV;
  const server = spawn(process.execPath, ['src/index.js'], { cwd: new URL('../../server/', import.meta.url), env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('Server exited'); })]);
    const config = await (await fetch('http://localhost:3112/api/auth/config')).json();
    assert.equal(config.clientId === expected, true, 'server must use the configured client ID');
  } finally { const exited = once(server, 'exit'); server.kill(); await exited; }
});
