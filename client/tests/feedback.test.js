import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createFeedback } from '../../server/src/feedback.js';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const { submit } = createFeedback(db, req => req.ip);
  function send(fields, ip = '192.0.2.1') {
    const response = { status(n) { this.code = n; return this; }, json(value) { this.output = value; } };
    submit({ ip, headers: { cookie: 'session=test' }, body: { message: 'Feedback', category: 'problem', ...fields } }, response);
    return response.code;
  }
  return { db, send };
}

test('feedback allows only consented technical fields and no relation to the account', t => {
  const { db, send } = fixture(t);
  const technical = { os: 'Android', browser: 'Chrome', browserVersion: '135.0', appVersion: '0.1.0',
    mode: 'installed', notifications: true, permission: 'granted',
    audio: { connected: true, elapsedMs: 350, iceState: 'completed', localType: 'host', remoteType: 'srflx' } };
  assert.equal(send({ technical }), 400);
  assert.equal(send({ includeTechnical: false, technical }), 400);
  assert.equal(send({ includeTechnical: true }), 400);
  assert.equal(send({ userId: 42 }), 400);
  for (const added of [{ token: 'test' }, { os: '192.0.2.1' }, { browserVersion: '192.0.2.1' },
    { audio: { ...technical.audio, callId: 'private' } }, { audio: { ...technical.audio, remoteType: '192.0.2.1' } }]) {
    assert.equal(send({ includeTechnical: true, technical: { ...technical, ...added } }), 400);
  }
  assert.equal(send({}), 201);
  assert.equal(send({ includeTechnical: true, technical }), 201);
  const rows = db.prepare('SELECT * FROM feedback ORDER BY id').all();
  assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(rows[0]), ['id', 'created_at', 'category', 'message', 'technical', 'status']);
  assert.equal(rows[0].technical, null);
  assert.equal(rows[0].status, 'new');
  assert.deepEqual(JSON.parse(rows[1].technical), technical);
});

test('feedback validates category and Unicode length and limits repeated submissions', t => {
  const { send } = fixture(t);
  for (const invalid of [{ category: 'other' }, { message: '   ' }, { message: 1 }, { message: 'я'.repeat(3001) }]) {
    assert.equal(send(invalid), 400);
  }
  assert.equal(send({ message: '🙂'.repeat(3000) }), 201);
  for (let i = 0; i < 4; i++) assert.equal(send({}), 201);
  assert.equal(send({}), 429);
  assert.equal(send({}, '192.0.2.2'), 201);
});
