import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerCalls } from '../../server/src/calls.js';
import { testService, displayName } from '../../server/src/test-service.js';

test('service is reserved, bounded, isolated by caller and releases slots on cancellation or disconnect', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(displayName(' Connect TEST service '), 'Connect user');
  assert.equal(displayName('Alex'), 'Alex');
  const users = new Map(), active = new Set(), messages = [];
  const io = { to: id => ({ emit: (event, data) => messages.push({ id, event, ...data }) }) };
  const register = registerCalls(io, users, { record: () => assert.fail('unexpected missed call') },
    active, id => id === '00000001' && testService);
  const socket = id => Object.assign(new EventEmitter(), { id });
  const callers = Array.from({ length: 5 }, (_, index) => {
    const caller = socket('client-' + index);
    users.set(caller.id, { userId: index + 1, name: 'Caller' });
    register(caller);
    caller.on('call:ended', data => messages.push(data));
    return caller;
  });
  const start = (i, callId) => callers[i].emit('call:start', { callId, targetConnectId: '00000001' });
  start(0, 'offline');
  assert.equal(messages.at(-1).reason, 'unavailable');
  const bot = socket('service');
  register(bot, true);
  for (let i = 0; i < 5; i++) start(i, 'call' + i);
  assert.equal(messages.at(-1).reason, 'busy');
  assert.equal(active.size, 4);
  callers[1].emit('call:hangup', { callId: 'call0' });
  assert.equal(active.size, 4);
  callers[0].emit('call:hangup', { callId: 'call0' });
  assert.equal(active.size, 3);
  start(4, 'again');
  assert.equal(active.size, 4);
  bot.emit('disconnect');
  assert.equal(active.size, 0);
  register(socket('new-service'), true);
  start(0, 'timeout');
  t.mock.timers.tick(30000);
  assert.equal(active.size, 0);
  start(0, 'limited');
  assert.equal(messages.at(-1).reason, 'limited');
});
