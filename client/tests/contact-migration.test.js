import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuth } from '../../server/src/auth.js';
import { createDesktopStore } from '../../server/src/desktop-store.js';

test('coordinate migration preserves relationships and produces device-independent order', () => {
  const auth = createAuth({ dbPath: ':memory:', clientId: 'test' });
  try {
    for (let id = 1; id <= 4; id++) auth.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, `test-${id}`, 10000000 + id, `${id}@test.invalid`, `User ${id}`, '', 'created', 'login');
    auth.db.exec('CREATE TABLE contacts (owner_id INTEGER NOT NULL, contact_id INTEGER NOT NULL, created_at INTEGER NOT NULL, "column" INTEGER, "row" INTEGER, PRIMARY KEY(owner_id, contact_id))');
    auth.db.exec('INSERT INTO contacts VALUES (1,2,1,5,2), (1,3,2,2,0), (1,4,3,0,0)');
    const before = auth.db.prepare('SELECT * FROM users').all();
    let store = createDesktopStore(auth.db, auth.publicUser, new Map());
    assert.deepEqual(store.snapshot(1).contacts.map((item) => [item.id, item.position]), [[4,0],[3,1],[2,2]]);
    assert.deepEqual(auth.db.prepare('PRAGMA table_info(contacts)').all().map((item) => item.name), ['owner_id', 'contact_id', 'created_at']);
    store.reorder(1, null, store.snapshot(1).contacts.map((item) => item.itemId).reverse(), 0);
    store = createDesktopStore(auth.db, auth.publicUser, new Map());
    assert.deepEqual(store.snapshot(1).contacts.map((item) => item.id), [2,3,4]);
    assert.deepEqual(auth.db.prepare('SELECT * FROM users').all(), before);
    assert.equal(auth.db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally { auth.db.close(); }
});

test('folders share root order, keep their own order, reject foreign/stale changes and return contacts on deletion', () => {
  const auth = createAuth({ dbPath: ':memory:', clientId: 'test' });
  try {
    for (let id = 1; id <= 4; id++) auth.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, `test-${id}`, 10000000 + id, `${id}@test.invalid`, `User ${id}`, '', 'created', 'login');
    const store = createDesktopStore(auth.db, auth.publicUser, new Map());
    store.addContact(1, 2); store.addContact(1, 3); store.addContact(1, 4);
    const snapshot = () => store.snapshot(1);
    store.createFolder(1, ' Friends ', snapshot().revision);
    const folder = snapshot().folders[0];
    assert.equal(folder.position, 3);
    const rootIds = [folder.id, ...snapshot().contacts.map((item) => item.itemId)];
    store.reorder(1, null, rootIds, snapshot().revision);
    assert.equal(snapshot().folders[0].position, 0);
    assert.throws(() => store.reorder(1, null, rootIds, 0), { status: 409 });
    assert.throws(() => store.reorder(1, null, [folder.id, folder.id], snapshot().revision), { status: 400 });
    assert.throws(() => store.moveContact(2, 3, folder.id, undefined), { status: 404 });
    assert.throws(() => store.renameFolder(2, folder.id, 'Other', undefined), { status: 404 });
    assert.throws(() => store.deleteFolder(2, folder.id, undefined), { status: 404 });
    assert.throws(() => store.moveContact(1, 2, snapshot().contacts[0].itemId, snapshot().revision), { status: 404 });
    store.moveContact(1, 2, folder.id, snapshot().revision);
    store.moveContact(1, 3, folder.id, snapshot().revision);
    let inside = snapshot().contacts.filter((item) => item.folderId === folder.id);
    assert.deepEqual(inside.map((item) => item.position), [0,1]);
    store.reorder(1, folder.id, inside.map((item) => item.itemId).reverse(), snapshot().revision);
    store.renameFolder(1, folder.id, 'Family', snapshot().revision);
    store.moveContact(1, 3, null, snapshot().revision);
    assert.equal(snapshot().contacts.find((item) => item.id === 3).folderId, null);
    store.moveContact(1, 3, folder.id, snapshot().revision);
    inside = snapshot().contacts.filter((item) => item.folderId === folder.id);
    store.deleteFolder(1, folder.id, snapshot().revision);
    assert.equal(snapshot().folders.length, 0);
    assert.equal(snapshot().contacts.length, 3);
    assert.ok(snapshot().contacts.every((item) => item.folderId === null));
    assert.deepEqual(snapshot().contacts.map((item) => item.id), [4, ...inside.map((item) => item.id)]);
    assert.deepEqual(snapshot().contacts.map((item) => item.position), [0,1,2]);
  } finally { auth.db.close(); }
});
