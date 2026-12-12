import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createAuth } from '../../server/src/auth.js';
import { createMissedCalls } from '../../server/src/missed-calls.js';
import { registerCalls } from '../../server/src/calls.js';

test('missed notifications are private, deduplicated and snapshot acknowledgment preserves new arrivals', () => {
  const auth = createAuth({ dbPath: ':memory:', clientId: 'test' });
  try {
    for (let id = 1; id <= 3; id++) auth.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, `g${id}`, 10000000 + id, '', `User ${id}`, '', '', '');
    const missed = createMissedCalls({ auth, io: { sockets: { sockets: new Map() } } });
    missed.record('one', 1, 2, 123);
    missed.record('one', 1, 2, 123);
    const shown = missed.snapshot(2);
    assert.equal(shown.calls.length, 1);
    assert.equal(shown.calls[0].createdAt, 123);
    assert.equal(missed.snapshot(3).calls.length, 0);
    missed.read(3, [shown.calls[0].id]);
    assert.equal(missed.snapshot(2).calls.length, 1);
    missed.record('two', 1, 2);
    missed.read(2, shown.calls.map((call) => call.id));
    assert.deepEqual(missed.snapshot(2).calls.map((call) => call.callId), ['two']);
    assert.ok(missed.snapshot(2).revision > shown.revision);
    missed.read(2, missed.snapshot(2).calls.map((call) => call.id));
    assert.equal(auth.db.prepare('SELECT count(*) AS count FROM missed_calls').get().count, 0);
  } finally { auth.db.close(); }
});

test('only unanswered calls including offline attempts are recorded', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const users = new Map([['alice', { id: 'alice', userId: 1 }], ['bob', { id: 'bob', userId: 2 }]]);
  const recorded = [];
  const missed = { userExists: (id) => [1,2,3].includes(id), record: (...args) => recorded.push(args) };
  const register = registerCalls({ to: () => ({ emit() {} }) }, users, missed);
  const socket = (id) => { const s = new EventEmitter(); s.id = id; s.receive = s.emit.bind(s); s.emit = () => {}; register(s); return s; };
  const alice = socket('alice'), bob = socket('bob');
  alice.receive('call:start', { callId: 'offline', targetUserId: 3 });
  alice.receive('call:start', { callId: 'invalid', targetUserId: 999 });
  alice.receive('call:start', { callId: 'self', targetUserId: 1 });
  alice.receive('call:start', { callId: 'decline', targetUserId: 2 }); bob.receive('call:decline', { callId: 'decline' });
  alice.receive('call:start', { callId: 'answered', targetUserId: 2 }); bob.receive('call:accept', { callId: 'answered' }); alice.receive('call:hangup', { callId: 'answered' });
  alice.receive('call:start', { callId: 'cancel', targetUserId: 2 }); alice.receive('call:hangup', { callId: 'cancel' });
  alice.receive('call:start', { callId: 'timeout', targetUserId: 2 }); t.mock.timers.tick(30001);
  alice.receive('call:start', { callId: 'disconnect', targetUserId: 2 }); bob.receive('disconnect');
  assert.deepEqual(recorded.map((call) => call[0]), ['offline', 'cancel', 'timeout', 'disconnect']);
});
