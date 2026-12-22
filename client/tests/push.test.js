import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from '../../server/node_modules/express/index.js';
import * as webpush from '../../server/node_modules/web-push/src/index.js';
import { createAuth } from '../../server/src/auth.js';
import { createPush, validPushSubscription } from '../../server/src/push.js';

const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; },
  cookie(name, token) { this.token = token; return this; }, clearCookie() {}, end() {} });
const request = (token) => ({ body: { credential: 'valid' }, headers: token ? { cookie: `connect_session=${token}` } : {} });
const subscription = (name) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: webpush.generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') } });

test('push subscriptions persist, stay private, and are revoked per session on switch/logout', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'connect-push-'));
  const dbPath = join(folder, 'test.sqlite');
  let profile = { sub: 'owner', email: 'owner@example.test', email_verified: true, name: 'Owner' };
  const authOptions = { dbPath, clientId: 'test', testUserOwnerEmail: profile.email, verifyToken: async () => profile };
  let auth = createAuth(authOptions);
  const keys = webpush.generateVAPIDKeys();
  const sent = [];
  const messages = new Map();
  const options = { ...keys, subject: 'mailto:owner@example.test', sendNotification: async (sub, payload, options) => {
    const message = JSON.parse(payload);
    messages.set(sub.endpoint, message);
    assert.equal(message.type, 'incoming');
    assert.ok(options.TTL >= 1 && options.TTL <= 8);
    // Exercise real encryption/VAPID signing without contacting an external push service.
    const encrypted = webpush.generateRequestDetails(sub, payload, options);
    assert.equal(encrypted.headers['Content-Encoding'], 'aes128gcm');
    assert.ok(encrypted.body.length > payload.length);
    sent.push(sub.endpoint);
    if (sub.endpoint.endsWith('/gone')) throw { statusCode: 410 };
    if (sub.endpoint.endsWith('/failed')) throw { statusCode: 503 };
  } };
  let server;
  try {
    const first = response(), second = response();
    await auth.login(request(), first); await auth.login(request(), second);
    profile = { sub: 'other', email: 'other@example.test', email_verified: true, name: 'Other' };
    const other = response(); await auth.login(request(), other);
    let push = createPush({ auth, ...options });
    const a = subscription('a'), b = subscription('b');
    assert.equal(push.subscribe(auth.session(request(first.token)), a), true);
    push.subscribe(auth.session(request(first.token)), a); // idempotent
    push.subscribe(auth.session(request(second.token)), b);
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 2);
    push.unsubscribe(auth.session(request(other.token)), a.endpoint);
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 2);
    auth.db.close();
    auth = createAuth(authOptions);
    push = createPush({ auth, ...options });
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 2);
    const app = express(); app.use(express.json()); app.use('/api/push', push.router);
    server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}/api/push`;
    const api = (token, path, method = 'GET', body) => fetch(base + path, { method, headers: { ...request(token).headers, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal((await api(null, '/config')).status, 401);
    assert.equal((await api(other.token, '/test', 'POST')).status, 404);
    const config = await (await api(first.token, '/config')).json();
    assert.deepEqual(config, { enabled: true, publicKey: keys.publicKey });
    assert.equal(JSON.stringify(config).includes(keys.privateKey), false);
    const status = async (token, sub) => (await (await api(token, '/subscriptions/status', 'POST', { endpoint: sub.endpoint })).json()).active;
    assert.equal(await status(first.token, a), true);
    assert.equal(await status(second.token, a), false);
    assert.equal((await api(first.token, '/subscriptions', 'DELETE', { endpoint: a.endpoint })).status, 204);
    assert.equal(await status(first.token, a), false);
    assert.equal(await status(second.token, b), true);
    assert.equal((await api(first.token, '/subscriptions', 'POST', { ...a, userId: first.body.user.id })).status, 204);
    assert.equal((await api(first.token, '/subscriptions', 'POST', { ...a, userId: first.body.user.id, endpoint: 'http://127.0.0.1/private' })).status, 400);
    assert.equal((await api(first.token, '/subscriptions', 'POST', { ...a, userId: other.body.user.id })).status, 409);
    const claim = (token, message) => api(token, '/validate', 'POST', { ...message, claim: true });
    const call = { id: 'incoming', calleeUserId: first.body.user.id, phase: 'ringing', expiresAt: Date.now() + 8800 };
    const visible = auth.session(request(first.token)).tokenHash;
    await push.sendCall({ ...call, id: 'background' }, new Set([visible]));
    assert.equal(messages.has(a.endpoint), false);
    assert.equal(messages.has(b.endpoint), true);
    await push.sendCall(call);
    const incoming = messages.get(a.endpoint);
    const confirmations = [];
    call.onPushClaim = received => confirmations.push(received.id);
    assert.equal(incoming.callId, call.id);
    await push.sendCall(call);
    assert.equal(messages.get(a.endpoint).deliveryId, incoming.deliveryId);
    assert.equal((await claim(first.token, incoming)).status, 200);
    assert.equal((await claim(first.token, incoming)).status, 410);
    assert.equal((await claim(other.token, incoming)).status, 410);
    assert.deepEqual(confirmations, ['incoming']);
    call.phase = 'accepted';
    assert.equal((await claim(second.token, messages.get(b.endpoint))).status, 410);
    call.phase = 'ended';
    assert.equal((await api(first.token, '/validate', 'POST', incoming)).status, 410);
    await push.sendCall({ ...call, id: 'late', phase: 'ringing', expiresAt: Date.now() + 500 });
    assert.equal(messages.get(a.endpoint).deliveryId, incoming.deliveryId);
    await push.sendCall({ ...call, notified: new Set(), id: 'delayed', phase: 'ringing' });
    const delayed = messages.get(a.endpoint);
    const switched = response(); auth.switchAccount(request(first.token), switched);
    assert.equal((await claim(switched.token, delayed)).status, 410);
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 1);
    assert.equal(auth.session(request(second.token)).user.name, 'Owner');
    push.subscribe(auth.session(request(switched.token)), subscription('test-user'));
    const back = response(); auth.switchAccount(request(switched.token), back, true);
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 1);
    push.subscribe(auth.session(request(back.token)), subscription('gone'));
    push.subscribe(auth.session(request(back.token)), subscription('failed'));
    assert.deepEqual(await push.sendCall({ ...call, notified: new Set(), id: 'cleanup', phase: 'ringing' }), { sent: 1, removed: 1, failed: 1 });
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 2);
    auth.logout(request(back.token), response());
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 1);
    auth.logout(request(second.token), response());
    assert.equal(auth.db.prepare('SELECT count(*) AS n FROM push_subscriptions').get().n, 0);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
    auth.db.close();
    for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(dbPath + suffix); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
    rmdirSync(folder);
  }
});

test('untrusted push endpoints and malformed encryption keys are rejected', () => {
  const valid = subscription('valid');
  for (const endpoint of ['https://localhost/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x', 'https://fcm.googleapis.com@evil.test/x', 'https://fcm.googleapis.com:123/x', 'http://fcm.googleapis.com/x']) {
    assert.equal(validPushSubscription({ ...valid, endpoint }), false);
  }
  assert.equal(validPushSubscription({ ...valid, keys: { ...valid.keys, auth: 'bad' } }), false);
  assert.equal(validPushSubscription(valid), true);
});
