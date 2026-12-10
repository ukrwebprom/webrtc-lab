import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../../server/src/auth.js';

function response() {
  return { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; }, cookie(name, value, options) { this.token = value; this.options = options; return this; }, clearCookie() {}, end() {} };
}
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
