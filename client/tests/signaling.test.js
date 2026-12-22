import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerCalls } from '../../server/src/calls.js';

test('pending call survives closed browser, routes per device, and only first answer wins', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const users = new Map(), events = [], deliveries = [], missed = [];
  const io = { to: id => ({ emit: (event, data) => events.push({ id, event, ...data }) }) };
  const devices = () => ['phone', 'desktop'].map(session_hash => ({ session_hash }));
  const push = { devices, async sendCall(call, active) {
    for (const row of devices()) if (!active.has(row.session_hash)) deliveries.push([call.id, row.session_hash]);
  } };
  const register = registerCalls(io, users, { userExists: id => id === 2, record: id => missed.push(id) }, new Set(), null, push);
  function connect(id, userId, visible = true) {
    const socket = new EventEmitter();
    Object.assign(socket, { id, data: { sessionHash: id }, handshake: { auth: { visible } } });
    users.set(id, { userId, name: id });
    register(socket);
    return socket;
  }
  const caller = connect('caller', 1);
  const start = callId => caller.emit('call:start', { callId, targetUserId: 2 });
  start('offline');
  assert.deepEqual(deliveries, [['offline', 'phone'], ['offline', 'desktop']]);
  assert.deepEqual(missed, []);
  const phone = connect('phone', 2, false);
  assert.equal(events.length, 0);
  phone.emit('call:visibility', true);
  const desktop = connect('desktop', 2);
  assert.deepEqual(events.filter(e => e.event === 'call:incoming').map(e => e.id), ['phone', 'desktop']);
  phone.emit('call:accept', { callId: 'offline' });
  desktop.emit('call:accept', { callId: 'offline' });
  assert.equal(events.filter(e => e.event === 'call:accepted').length, 1);
  assert.ok(events.some(e => e.id === 'desktop' && e.reason === 'elsewhere'));
  caller.emit('call:hangup', { callId: 'offline' });
  phone.emit('call:visibility', false);
  deliveries.length = 0;
  start('mixed');
  assert.equal(events.some(e => e.callId === 'mixed' && e.event === 'call:ringing'), false);
  desktop.emit('call:check', { callId: 'mixed' }, remaining => assert.ok(remaining > 0));
  desktop.emit('call:check', { callId: 'mixed' }, () => {});
  assert.deepEqual(events.filter(e => e.event === 'call:ringing').map(e => e.id), ['caller']);
  t.mock.timers.tick(30001);
  assert.deepEqual(deliveries, [['mixed', 'phone']]);
  assert.deepEqual(missed, ['mixed']);
  const count = events.length;
  phone.emit('call:visibility', true);
  assert.equal(events.length, count);
});

test('call reservations, signaling isolation, decline, disconnect and timeout', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const users = new Map(['alice', 'bob', 'charlie'].map((id) => [id, { id, name: id }]));
  const messages = [];
  const io = { to: (id) => ({ emit: (event, data) => messages.push({ id, event, ...data }) }) };
  const register = registerCalls(io, users);
  const sockets = Object.fromEntries([...users.keys()].map((id) => {
    const socket = new EventEmitter();
    socket.id = id;
    // Separate inbound events from server responses.
    socket.receive = socket.emit.bind(socket);
    socket.emit = (event, data) => messages.push({ id, event, ...data });
    register(socket);
    return [id, socket];
  }));
  const { alice, bob, charlie } = sockets;
  alice.receive('call:start', null);
  alice.receive('call:start', { callId: 'one', targetId: 'bob' });
  assert.equal(messages.at(-1).event, 'call:incoming');
  bob.receive('call:start', { callId: 'crossed', targetId: 'alice' });
  assert.equal(messages.at(-1).reason, 'busy');
  charlie.receive('call:start', { callId: 'third', targetId: 'bob' });
  assert.equal(messages.at(-1).reason, 'busy');
  const count = messages.length;
  charlie.receive('call:hangup', { callId: 'one' });
  charlie.receive('call:accept', { callId: 'one' });
  charlie.receive('call:signal', { callId: 'one', candidate: { candidate: 'injected' } });
  assert.equal(messages.length, count);
  bob.receive('call:accept', { callId: 'one' });
  assert.equal(messages.at(-1).id, 'alice');
  alice.receive('call:signal', { callId: 'one', candidate: { candidate: 'early', sdpMid: '0' } });
  assert.equal(messages.at(-1).candidate.candidate, 'early');
  alice.receive('call:signal', { callId: 'one', description: { type: 'offer', sdp: 'offer' } });
  assert.equal(messages.at(-1).id, 'bob');
  bob.receive('call:signal', { callId: 'one', description: { type: 'answer', sdp: 'answer' } });
  assert.equal(messages.at(-1).id, 'alice');
  bob.receive('disconnect');
  assert.equal(messages.at(-1).reason, 'peer-disconnected');
  alice.receive('call:start', { callId: 'two', targetId: 'charlie' });
  charlie.receive('call:decline', { callId: 'two' });
  assert.equal(messages.at(-1).reason, 'declined');
  alice.receive('call:start', { callId: 'three', targetId: 'charlie' });
  t.mock.timers.tick(30001);
  assert.equal(messages.at(-1).reason, 'timeout');
  alice.receive('call:start', { callId: 'four', targetId: 'charlie' });
  assert.equal(messages.at(-1).event, 'call:incoming');
  alice.receive('call:hangup', { callId: 'four' });
});
