import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuth } from '../../server/src/auth.js';

function response() {
  return { code: 200, set() {}, status(code) { this.code = code; return this; },
    cookie(key, token) { this.token = token; return this; }, json(body) { this.body = body; } };
}
const request = (token, body) => ({ headers: { cookie: 'connect_session=' + token }, body });

test('legacy Google data, concurrent promotion, credential isolation, restart and throttling', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'connect-password-'));
  const dbPath = join(dir, 'test.sqlite');
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, google_id TEXT NOT NULL UNIQUE, connect_id INTEGER NOT NULL UNIQUE,
    email TEXT NOT NULL, display_name TEXT NOT NULL, avatar_url TEXT NOT NULL, created_at TEXT NOT NULL, last_login_at TEXT NOT NULL);
    INSERT INTO users VALUES (42,'google',12345678,'test@example.test','Alex','','','');
    CREATE TABLE links (owner INTEGER REFERENCES users(id) ON DELETE CASCADE);
    INSERT INTO links VALUES (42);`);
  legacy.close();
  const options = { dbPath, clientId: 'test', verifyToken: async () => ({ sub: 'google', email: 'test@example.test', name: 'Alex' }) };
  let auth = createAuth(options);
  const guest = () => {
    const res = response();
    auth.bootstrap(request(), res);
    return res;
  };
  const password = 'a-long-test-password';
  const a = guest(), b = guest();
  const connectId = a.body.user.connectId;
  const submit = async (who, reserve, overrides = {}) => {
    const res = response();
    await auth.password(request(who.token, { name: ' Alex ', connectId, password, confirmation: password, ...overrides }),
      res, reserve, 'local');
    return res;
  };
  try {
    assert.equal(auth.db.prepare('SELECT owner FROM links').get().owner, 42);
    assert.equal(auth.db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal((await submit(b, true)).code, 409);
    const expired = guest();
    const pending = submit(expired, true, { connectId: expired.body.user.connectId });
    auth.db.prepare('UPDATE sessions SET expires_at = 1 WHERE user_id = ?').run(expired.body.user.id);
    assert.equal((await pending).code, 409);
    for (const fields of [{ name: '   ' }, { password: 'short', confirmation: 'short' }, { confirmation: 'wrong' }]) {
      assert.equal((await submit(a, true, fields)).code, 400);
    }
    const results = await Promise.all([submit(a, true), submit(a, true)]);
    assert.deepEqual(results.map(r => r.code).sort(), [200, 409]);
    const success = results.find(r => r.code === 200);
    assert.equal(success.body.user.name, 'Alex');
    assert.equal(success.body.user.connectId, connectId);
    assert.equal(auth.session(request(a.token)), null);
    assert.equal((await submit(success, true)).code, 409);
    assert.equal(JSON.stringify(success.body).includes(password), false);
    const second = await submit(b, true, { connectId: b.body.user.connectId });
    assert.equal(second.code, 200);
    const rows = auth.db.prepare('SELECT salt, digest FROM password_credentials JOIN users ON user_id=id WHERE google_id IS NULL AND email IS NULL').all();
    assert.equal(rows.length, 2);
    assert.notDeepEqual(rows[0].salt, rows[1].salt);
    assert.notDeepEqual(rows[0].digest, rows[1].digest);
    auth.db.close();
    auth = createAuth(options);
    auth.cleanup();
    assert.equal(auth.session(request(success.token)).user.type, 'registered');
    const c = guest();
    const wrong = await submit(c, false, { password: 'incorrect-password' });
    assert.equal(wrong.code, 401);
    assert.deepEqual((await submit(c, false, { connectId: '12345678' })).body, wrong.body);
    assert.deepEqual((await submit(c, false, { connectId: 'invalid' })).body, wrong.body);
    assert.deepEqual((await submit(c, false)).body, success.body);
    assert.equal(auth.session(request(c.token)), null);
    const google = response();
    await auth.login(request(guest().token, { credential: 'valid' }), google);
    assert.equal(google.body.user.connectId, '12345678');
    const d = guest();
    for (let i = 0; i < 8; i++) assert.equal((await submit(d, false, { password: 'bad' })).code, 401);
    assert.equal((await submit(d, false)).code, 429);
  } finally {
    auth.db.close();
    rmSync(dir, { recursive: true });
  }
});
