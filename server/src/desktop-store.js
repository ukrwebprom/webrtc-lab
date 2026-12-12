function fail(status, message) { throw Object.assign(new Error(message), { status }); }

export function createDesktopStore(db, publicUser, users, userPresence) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS contacts (
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL, PRIMARY KEY(owner_id, contact_id), CHECK(owner_id <> contact_id)
    )`);
    const fields = db.prepare('PRAGMA table_info(contacts)').all().map((field) => field.name);
    const coordinateOrder = fields.includes('row') && fields.includes('column')
      ? 'CASE WHEN "row" IS NULL OR "column" IS NULL THEN 1 ELSE 0 END, "row", "column",' : '';
    const legacy = db.prepare(`SELECT * FROM contacts ORDER BY owner_id, ${coordinateOrder} created_at, contact_id`).all();
    // Rebuild only the relationship table; users and sessions are never touched.
    if (fields.includes('row') || fields.includes('column')) {
      db.exec(`CREATE TABLE contacts_order_migration (
        owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        contact_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL, PRIMARY KEY(owner_id, contact_id), CHECK(owner_id <> contact_id));
        INSERT INTO contacts_order_migration SELECT owner_id, contact_id, created_at FROM contacts;
        DROP TABLE contacts;
        ALTER TABLE contacts_order_migration RENAME TO contacts;`);
    }
    db.exec(`CREATE TABLE IF NOT EXISTS desktop_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      contact_id INTEGER,
      name TEXT,
      folder_id INTEGER REFERENCES desktop_items(id),
      position INTEGER NOT NULL CHECK(position >= 0),
      FOREIGN KEY(owner_id, contact_id) REFERENCES contacts(owner_id, contact_id) ON DELETE CASCADE,
      UNIQUE(owner_id, contact_id),
      CHECK ((contact_id IS NOT NULL AND name IS NULL) OR
             (contact_id IS NULL AND name IS NOT NULL AND folder_id IS NULL))
    );
    CREATE INDEX IF NOT EXISTS desktop_scope ON desktop_items(owner_id, folder_id, position);
    CREATE TABLE IF NOT EXISTS desktop_state (
      owner_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL DEFAULT 0
    );`);
    const missing = db.prepare('SELECT 1 FROM desktop_items WHERE owner_id = ? AND contact_id = ?');
    const next = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS position FROM desktop_items WHERE owner_id = ? AND folder_id IS NULL');
    const insert = db.prepare('INSERT INTO desktop_items(owner_id, contact_id, position) VALUES (?, ?, ?)');
    for (const entry of legacy) if (!missing.get(entry.owner_id, entry.contact_id)) {
      insert.run(entry.owner_id, entry.contact_id, next.get(entry.owner_id).position);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }

  const entries = (owner) => db.prepare('SELECT * FROM desktop_items WHERE owner_id = ? ORDER BY position, id').all(owner);
  const revision = (owner) => db.prepare('SELECT revision FROM desktop_state WHERE owner_id = ?').get(owner)?.revision || 0;
  function snapshot(owner) {
    const presence = new Map();
    for (const [socketId, user] of users) if (!presence.has(user.userId)) presence.set(user.userId, socketId);
    const contacts = db.prepare(`SELECT users.*, desktop_items.id AS item_id, desktop_items.folder_id, desktop_items.position
      FROM desktop_items JOIN users ON users.id = desktop_items.contact_id
      WHERE desktop_items.owner_id = ? ORDER BY desktop_items.position, desktop_items.id`).all(owner).map((row) => ({
      ...publicUser(row), itemId: row.item_id, folderId: row.folder_id, position: row.position,
      online: userPresence ? userPresence.online(row.id) : presence.has(row.id), socketId: presence.get(row.id) || null,
    }));
    return { revision: revision(owner), contacts,
      folders: entries(owner).filter((item) => item.contact_id === null).map(({ id, name, position }) => ({ id, name, position })) };
  }
  function scope(owner, folderId) { return entries(owner).filter((item) => item.folder_id === folderId); }
  function folder(owner, id) {
    if (id === null) return;
    if (!Number.isSafeInteger(id) || !db.prepare('SELECT 1 FROM desktop_items WHERE owner_id = ? AND id = ? AND contact_id IS NULL').get(owner, id)) fail(404, 'Папка не найдена.');
  }
  function contact(owner, id) {
    const item = db.prepare('SELECT * FROM desktop_items WHERE owner_id = ? AND contact_id = ?').get(owner, id);
    if (!item) fail(404, 'Контакт не найден.');
    return item;
  }
  const assign = db.prepare('UPDATE desktop_items SET position = ? WHERE owner_id = ? AND id = ?');
  function normalize(owner) {
    const counters = new Map();
    for (const item of entries(owner)) {
      const position = counters.get(item.folder_id) || 0;
      assign.run(position, owner, item.id);
      counters.set(item.folder_id, position + 1);
    }
  }
  function mutate(owner, expected, action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (expected !== undefined && (!Number.isSafeInteger(expected) || expected !== revision(owner))) fail(409, 'Рабочий стол изменился в другой вкладке. Повторите действие.');
      const result = action();
      normalize(owner);
      db.prepare('INSERT INTO desktop_state(owner_id, revision) VALUES (?, 1) ON CONFLICT(owner_id) DO UPDATE SET revision = revision + 1').run(owner);
      db.exec('COMMIT');
      return result;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function name(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 60) fail(400, 'Введите название папки от 1 до 60 символов.');
    return value.trim();
  }
  return {
    snapshot,
    addContact(owner, id) {
      return mutate(owner, undefined, () => {
        if (db.prepare('SELECT 1 FROM contacts WHERE owner_id = ? AND contact_id = ?').get(owner, id)) return false;
        db.prepare('INSERT INTO contacts VALUES (?, ?, ?)').run(owner, id, Date.now());
        db.prepare('INSERT INTO desktop_items(owner_id, contact_id, position) VALUES (?, ?, ?)').run(owner, id, scope(owner, null).length);
        return true;
      });
    },
    removeContact(owner, id) {
      mutate(owner, undefined, () => db.prepare('DELETE FROM contacts WHERE owner_id = ? AND contact_id = ?').run(owner, id));
    },
    createFolder(owner, title, expected) {
      mutate(owner, expected, () => db.prepare('INSERT INTO desktop_items(owner_id, name, position) VALUES (?, ?, ?)').run(owner, name(title), scope(owner, null).length));
    },
    renameFolder(owner, id, title, expected) {
      mutate(owner, expected, () => { folder(owner, id); db.prepare('UPDATE desktop_items SET name = ? WHERE owner_id = ? AND id = ?').run(name(title), owner, id); });
    },
    deleteFolder(owner, id, expected) {
      mutate(owner, expected, () => {
        folder(owner, id);
        const start = scope(owner, null).length;
        scope(owner, id).forEach((item, index) => db.prepare('UPDATE desktop_items SET folder_id = NULL, position = ? WHERE owner_id = ? AND id = ?').run(start + index, owner, item.id));
        db.prepare('DELETE FROM desktop_items WHERE owner_id = ? AND id = ?').run(owner, id);
      });
    },
    moveContact(owner, id, folderId, expected) {
      mutate(owner, expected, () => {
        folder(owner, folderId);
        const item = contact(owner, id);
        if (item.folder_id === folderId) return;
        db.prepare('UPDATE desktop_items SET folder_id = ?, position = ? WHERE owner_id = ? AND id = ?').run(folderId, scope(owner, folderId).length, owner, item.id);
      });
    },
    reorder(owner, folderId, ids, expected) {
      mutate(owner, expected, () => {
        folder(owner, folderId);
        const current = scope(owner, folderId);
        if (!Array.isArray(ids) || ids.length !== current.length || new Set(ids).size !== ids.length || ids.some((id) => !Number.isSafeInteger(id) || !current.some((item) => item.id === id))) fail(400, 'Некорректный порядок элементов.');
        ids.forEach((id, position) => assign.run(position, owner, id));
      });
    },
    position(owner, id, position, expected) {
      const item = contact(owner, id);
      const ids = scope(owner, item.folder_id).map((entry) => entry.id);
      if (!Number.isSafeInteger(position) || position < 0 || position >= ids.length) fail(400, 'Некорректная позиция.');
      ids.splice(ids.indexOf(item.id), 1);
      ids.splice(position, 0, item.id);
      this.reorder(owner, item.folder_id, ids, expected);
    },
  };
}
