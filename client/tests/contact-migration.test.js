import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../../server/src/auth.js';
import { createContacts } from '../../server/src/contacts.js';

test('legacy contacts receive unique coordinates without replacing users or relationships', () => {
  const auth = createAuth({ dbPath: ':memory:', clientId: 'test' });
  try {
    for (let id = 1; id <= 11; id++) auth.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, `test-${id}`, 10000000 + id, `${id}@test.invalid`, `User ${id}`, '', 'created', 'login');
    auth.db.exec('CREATE TABLE contacts (owner_id INTEGER NOT NULL, contact_id INTEGER NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(owner_id, contact_id))');
    for (let id = 2; id <= 11; id++) auth.db.prepare('INSERT INTO contacts VALUES (1, ?, ?)').run(id, id);
    const before = auth.db.prepare('SELECT * FROM users').all();
    const args = { auth, io: { sockets: { sockets: new Map() } }, users: new Map() };
    const contacts = createContacts(args);
    const placed = contacts.list(1);
    assert.equal(placed.length, 10);
    assert.deepEqual(placed.map(({ column, row }) => [column, row]), [[0,0],[1,0],[2,0],[3,0],[4,0],[5,0],[6,0],[7,0],[0,1],[1,1]]);
    auth.db.prepare('UPDATE contacts SET "column" = 5, "row" = 4 WHERE owner_id = 1 AND contact_id = 2').run();
    const again = createContacts(args).list(1);
    assert.deepEqual([again[0].column, again[0].row], [5, 4]);
    assert.deepEqual(auth.db.prepare('SELECT * FROM users').all(), before);
    assert.equal(auth.db.prepare('SELECT count(*) AS total FROM contacts').get().total, 10);
  } finally { auth.db.close(); }
});
