test('guest promotion, existing Google identity, rolling expiry and call protection', async () => {
  const auth = createAuth({ dbPath: ':memory:', clientId: 'test',
    verifyToken: async () => ({ sub: 'google', email: 'user@example.test', name: 'User' }) });
  const req = token => ({ headers: { cookie: 'connect_session=' + token }, body: { credential: 'test' } });
  const guest = () => {
    const res = response();
    auth.bootstrap(req(), res);
    assert.equal(res.options.maxAge, 86400000);
    return res;
  };
  try {
    const first = guest();
    const login = response();
    await auth.login(req(first.token), login);
    assert.equal(login.body.user.type, 'registered');
    assert.equal(login.body.user.connectId, first.body.user.connectId);
    assert.equal(auth.session(req(first.token)), null);
    const existing = response();
    await auth.login(req(guest().token), existing);
    assert.deepEqual(existing.body.user, login.body.user);
    const last = guest();
    const request = req(last.token);
    const key = auth.session(request).tokenHash;
    const expire = auth.db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?');
    expire.run(Date.now() + 10000, key);
    auth.bootstrap(request, response());
    assert.ok(auth.session(request).expiresAt > Date.now() + 86000000);
    auth.activeCalls.add(key);
    expire.run(1, key);
    auth.cleanup();
    assert.ok(auth.session(request));
    auth.activeCalls.delete(key);
    auth.cleanup();
    assert.equal(auth.session(request), null);
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM users').get().n, 1);
  } finally { auth.db.close(); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../../server/src/auth.js';
import { createDesktopStore } from '../../server/src/desktop-store.js';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function response() {
  return { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; }, cookie(name, value, options) { this.token = value; this.options = options; return this; }, clearCookie() {}, end() {} };
}

test('legacy sessions migrate without losing accounts; Test User and return session survive restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'connect-switch-'));
  const dbPath = join(directory, 'auth.sqlite');
  const profile = { sub: 'owner', email: 'owner@example.test', email_verified: true, name: 'Owner' };
  const options = { dbPath, clientId: 'test', verifyToken: async () => profile };
  let auth = createAuth(options);
  const request = (token) => ({ headers: token ? { cookie: `connect_session=${token}` } : {}, body: { credential: 'valid' } });
  try {
    const old = response(); await auth.login(request(), old);
    auth.db.exec('ALTER TABLE sessions DROP COLUMN original_user_id; ALTER TABLE sessions DROP COLUMN email_verified');
    auth.db.close();
    auth = createAuth({ ...options, testUserOwnerEmail: profile.email });
    assert.equal(auth.session(request(old.token)).user.id, old.body.user.id);
    assert.equal(auth.session(request(old.token)).canSwitchToTestUser, false, 'old sessions need a verified Google login');
    const fresh = response(); await auth.login(request(old.token), fresh);
    const switched = response(); auth.switchAccount(request(fresh.token), switched);
    const store = createDesktopStore(auth.db, auth.publicUser, new Map());
    store.addContact(switched.body.user.id, old.body.user.id);
    store.createFolder(switched.body.user.id, 'Persistent folder');
    auth.db.close();
    auth = createAuth({ ...options, testUserOwnerEmail: profile.email });
    assert.equal(auth.session(request(switched.token)).user.connectId, switched.body.user.connectId);
    const restored = createDesktopStore(auth.db, auth.publicUser, new Map()).snapshot(switched.body.user.id);
    assert.equal(restored.contacts.length, 1);
    assert.equal(restored.folders[0].name, 'Persistent folder');
    const back = response(); auth.switchAccount(request(switched.token), back, true);
    assert.equal(back.body.user.id, old.body.user.id);
    assert.equal(auth.db.prepare('SELECT count(*) AS count FROM users').get().count, 2);
  } finally {
    auth.db.close();
    for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(dbPath + suffix); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    rmdirSync(directory);
  }
});

test('switching checks verified owner, rotates one session and preserves normal user data', async () => {
  let profile = { sub: 'owner', email: 'owner@example.test', email_verified: true, name: 'Owner' };
  const auth = createAuth({ dbPath: ':memory:', clientId: 'test', testUserOwnerEmail: profile.email, verifyToken: async () => profile });
  const request = (token) => ({ headers: token ? { cookie: `connect_session=${token}` } : {}, body: { credential: 'valid' } });
  try {
    const primary = response(), otherDevice = response();
    await auth.login(request(), primary); await auth.login(request(), otherDevice);
    assert.equal(primary.body.canSwitchToTestUser, true);
    const expiration = auth.session(request(primary.token)).expiresAt;
    const switched = response(); auth.switchAccount(request(primary.token), switched);
    assert.equal(switched.body.user.name, 'Test User');
    assert.match(switched.body.user.connectId, /^[1-9]\d{7}$/);
    assert.equal(switched.body.canReturnToMyAccount, true);
    assert.equal(auth.session(request(primary.token)), null);
    assert.equal(auth.session(request(otherDevice.token)).user.id, primary.body.user.id);
    assert.equal(auth.session(request(switched.token)).expiresAt, expiration);
    const store = createDesktopStore(auth.db, auth.publicUser, new Map());
    store.addContact(switched.body.user.id, primary.body.user.id);
    store.createFolder(switched.body.user.id, 'Saved folder');
    const back = response(); auth.switchAccount(request(switched.token), back, true);
    assert.equal(back.body.user.id, primary.body.user.id);
    assert.equal(auth.session(request(switched.token)), null);
    const again = response(); auth.switchAccount(request(back.token), again);
    assert.equal(again.body.user.connectId, switched.body.user.connectId);
    assert.equal(store.snapshot(again.body.user.id).folders[0].name, 'Saved folder');
    assert.equal(store.snapshot(again.body.user.id).contacts.length, 1);
    profile = { sub: 'other', email: 'other@example.test', email_verified: true, name: 'Other' };
    const other = response(); await auth.login(request(), other);
    const denied = response(); auth.switchAccount(request(other.token), denied);
    assert.equal(denied.statusCode, 403);
    const deniedReturn = response(); auth.switchAccount(request(other.token), deniedReturn, true);
    assert.equal(deniedReturn.statusCode, 403);
    profile = { sub: 'unverified', email: 'owner@example.test', email_verified: false, name: 'Unverified' };
    const unverified = response(); await auth.login(request(), unverified);
    const rejected = response(); auth.switchAccount(request(unverified.token), rejected);
    assert.equal(rejected.statusCode, 403);
    const anonymous = response(); auth.switchAccount(request(), anonymous);
    assert.equal(anonymous.statusCode, 401);
  } finally { auth.db.close(); }
});
test('Google login creates stable identity, persists sessions and revokes logout', async () => {
  let profile = { sub: 'google-1', email: 'a@example.com', name: 'Alice', picture: 'https://example.com/a' };
  const auth = createAuth({ dbPath: ':memory:', clientId: 'test-client', secure: true, verifyToken: async token => { if (token !== 'valid') throw Error(); return profile; } });
  const req = { body: { credential: 'valid' }, headers: {} };
  const first = response(); await auth.login(req, first);
  assert.match(first.body.user.connectId, /^[1-9]\d{7}$/);
  assert.equal(first.options.httpOnly, true); assert.equal(first.options.secure, true); assert.equal(first.options.sameSite, 'lax');
  const authenticated = { headers: { cookie: `connect_session=${first.token}` } };
  assert.deepEqual(auth.session(authenticated).user, first.body.user);
  profile = { ...profile, name: 'Updated' };
  const second = response(); await auth.login(req, second);
  assert.equal(second.body.user.id, first.body.user.id);
  assert.equal(second.body.user.connectId, first.body.user.connectId);
  assert.equal(second.body.user.name, 'Updated');
  const bad = response(); await auth.login({ body: { credential: 'bad' }, headers: {} }, bad); assert.equal(bad.statusCode, 401);
  auth.logout(authenticated, response()); assert.equal(auth.session(authenticated), null);
  auth.db.prepare('UPDATE sessions SET expires_at = 0').run();
  assert.equal(auth.session({ headers: { cookie: `connect_session=${second.token}` } }), null);
  auth.db.close();
});
