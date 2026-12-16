import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createAuth } from '../../server/src/auth.js';
import { createStatistics } from '../../server/src/statistics.js';
import { createPush } from '../../server/src/push.js';
import { registerCalls } from '../../server/src/calls.js';

function fixture(t) {
  const auth = createAuth({ dbPath: ':memory:', testUserOwnerEmail: 'owner@example.test' });
  const { db } = auth;
  t.after(() => db.close());
  createPush({ auth });
  const users = new Map();
  let now = Date.parse('2026-12-01T21:59:00Z');
  const stats = createStatistics(db, users, () => now);
  function insert(key, id) {
    db.prepare("INSERT INTO users VALUES (?, ?, ?, '', 'Private', '', ?, '')")
      .run(id, key, 20000000 + id, new Date(now).toISOString());
  }
  return { db, users, stats, insert, advance(ms) { now += ms; }, now: () => now };
}

test('Kyiv calendar, conversion by guest start, deduplicated rolling activity and cleanup', t => {
  const { db, users, stats, insert, advance, now } = fixture(t);
  assert.equal(stats.snapshot('all').live.accounts, 0);
  assert.equal(stats.snapshot('week').days.length, 7);
  assert.equal(stats.snapshot('month').days.length, 30);
  assert.equal(stats.snapshot('constructor'), null);
  insert('guest:a', 2);
  insert('guest:b', 3);
  insert('google', 4);
  users.set('first', { userId: 4, type: 'registered' });
  users.set('second', { userId: 4, type: 'registered' });
  users.set('third', { userId: 3, type: 'guest' });
  stats.activity();
  stats.activity();
  advance(120000);
  db.exec("UPDATE users SET google_id=NULL WHERE id=2; UPDATE users SET google_id='other' WHERE id=3");
  users.delete('third');
  stats.activity();
  db.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ('one',4,?)").run(now() + 1000);
  db.exec("INSERT INTO push_subscriptions VALUES ('device',4,'one','','',0)");
  const yesterday = stats.snapshot('yesterday');
  assert.equal(yesterday.days[0].day, '2026-12-01');
  assert.equal(yesterday.totals.guests, 2);
  assert.equal(yesterday.totals.reserved, 1);
  assert.equal(yesterday.totals.accounts, 1);
  assert.equal(yesterday.totals.active, 1);
  assert.equal(stats.snapshot('today').totals.active, 1);
  assert.equal(stats.snapshot('today').totals.accounts, 2);
  assert.equal(stats.snapshot('today').totals.reserved, 0);
  assert.deepEqual(yesterday.live, { accounts: 3, google: 2, password: 1, registered: 1,
    guests: 0, activeCalls: 0, subscriptions: 1, active24: 1 });
  users.clear();
  advance(86400000);
  stats.activity();
  assert.equal(db.prepare('SELECT count(*) n FROM stats_recent').get().n, 0);
  assert.equal(stats.snapshot('all').live.subscriptions, 0);
  assert.equal(stats.snapshot('all').totals.active, 2);
  assert.doesNotMatch(JSON.stringify(yesterday), /Private|device|20000004|user_id|guest:a/);
});

test('one result per call, only accepted peers after SDP can confirm WebRTC', t => {
  const { users, stats, now, advance } = fixture(t);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: now() });
  const register = registerCalls({ to: () => ({ emit() {} }) }, users,
    { userExists: () => true, record() {} }, new Set(), null, null, stats);
  function connect(id) {
    const socket = Object.assign(new EventEmitter(), { id });
    users.set(id, { userId: id });
    register(socket);
    return socket;
  }
  const a = connect(1), b = connect(2), c = connect(3);
  const start = (callId, targetUserId = 2) => a.emit('call:start', { callId, targetUserId });
  start('offline', 4);
  start('timeout');
  t.mock.timers.tick(30001);
  start('declined');
  b.emit('call:decline', { callId: 'declined' });
  start('cancelled');
  a.emit('call:hangup', { callId: 'cancelled' });
  start('microphone');
  b.emit('call:answering', { callId: 'microphone' });
  b.emit('call:hangup', { callId: 'microphone', setupFailed: true });
  const callId = 'conversation';
  start(callId);
  b.emit('call:answering', { callId });
  b.emit('call:accept', { callId });
  a.emit('call:audio-connected', { callId });
  a.emit('call:signal', { callId, description: { type: 'offer', sdp: '' } });
  b.emit('call:signal', { callId, description: { type: 'answer', sdp: '' } });
  c.emit('call:audio-connected', { callId });
  assert.equal(stats.snapshot('all').totals.connected, 0);
  advance(800);
  a.emit('call:audio-connected', { callId });
  b.emit('call:audio-connected', { callId });
  assert.equal(stats.snapshot('all').live.activeCalls, 1);
  advance(65000);
  a.emit('call:hangup', { callId });
  b.emit('call:audio-connected', { callId });
  const { totals, live } = stats.snapshot('yesterday');
  assert.equal(live.activeCalls, 0);
  assert.equal(totals.attempts, 6);
  assert.equal(totals.accepted, 2);
  assert.equal(totals.missed, 2);
  assert.equal(totals.declined, 1);
  assert.equal(totals.cancelled, 1);
  assert.equal(totals.failed, 1);
  assert.equal(totals.connected, 1);
  assert.equal(totals.completed, 1);
  assert.equal(totals.setupMs, 800);
  assert.equal(totals.durationMs, 65000);
});
