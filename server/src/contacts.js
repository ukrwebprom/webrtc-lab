import { Router } from 'express';
import { firstFreeCell, validPosition, GRID_COLUMNS, MAX_ROWS } from '../../shared/contact-grid.js';

export function createContacts({ auth, io, users }) {
  const { db, publicUser } = auth;
  // Additive migration: existing users, Connect IDs and sessions stay untouched.
  db.exec(`CREATE TABLE IF NOT EXISTS contacts (
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contact_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, contact_id),
    CHECK (owner_id <> contact_id)
  );`);
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(contacts)').all();
    if (!columns.some((field) => field.name === 'column')) db.exec(`ALTER TABLE contacts ADD COLUMN "column" INTEGER CHECK ("column" >= 0 AND "column" < ${GRID_COLUMNS})`);
    if (!columns.some((field) => field.name === 'row')) db.exec(`ALTER TABLE contacts ADD COLUMN "row" INTEGER CHECK ("row" >= 0 AND "row" < ${MAX_ROWS})`);
    const owners = db.prepare('SELECT DISTINCT owner_id FROM contacts').all();
    const place = db.prepare('UPDATE contacts SET "column" = ?, "row" = ? WHERE owner_id = ? AND contact_id = ?');
    for (const { owner_id } of owners) {
      const entries = db.prepare('SELECT contact_id, "column", "row" FROM contacts WHERE owner_id = ? ORDER BY created_at, contact_id').all(owner_id);
      const placed = entries.filter((entry) => entry.column !== null && entry.row !== null);
      for (const entry of entries) {
        if (entry.column !== null && entry.row !== null) continue;
        const cell = firstFreeCell(placed);
        if (!cell) throw new Error('Contact desktop is full');
        place.run(cell.column, cell.row, owner_id, entry.contact_id);
        placed.push(cell);
      }
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS contacts_cell ON contacts(owner_id, "column", "row")');
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  const findUser = db.prepare('SELECT * FROM users WHERE connect_id = ?');
  const findContact = db.prepare('SELECT 1 FROM contacts WHERE owner_id = ? AND contact_id = ?');
  const selectContacts = db.prepare(`SELECT users.*, contacts."column", contacts."row" FROM contacts JOIN users ON users.id = contacts.contact_id
    WHERE owner_id = ? ORDER BY contacts.created_at, users.id`);
  const addContact = db.prepare('INSERT INTO contacts (owner_id, contact_id, created_at, "column", "row") VALUES (?, ?, ?, ?, ?)');
  const deleteContact = db.prepare('DELETE FROM contacts WHERE owner_id = ? AND contact_id = ?');
  const searches = new Map();
  const validId = (id) => typeof id === 'string' && /^[1-9]\d{7}$/.test(id);

  function list(ownerId) {
    const presence = new Map();
    for (const [socketId, user] of users) if (!presence.has(user.userId)) presence.set(user.userId, socketId);
    return selectContacts.all(ownerId).map((row) => ({
      ...publicUser(row), column: row.column, row: row.row, online: presence.has(row.id), socketId: presence.get(row.id) || null,
    }));
  }

  function broadcast(ownerId) {
    // Remove expired sessions before taking snapshots, so all tabs see the same presence.
    for (const socket of io.sockets.sockets.values()) {
      if (!auth.session(socket.request)) socket.disconnect(true);
    }
    const snapshots = new Map();
    for (const socket of io.sockets.sockets.values()) {
      const id = socket.data.user?.id;
      if (!id || (ownerId !== undefined && id !== ownerId)) continue;
      if (!snapshots.has(id)) snapshots.set(id, list(id));
      socket.emit('contacts:update', snapshots.get(id));
    }
  }

  const router = Router();
  router.use((req, res, next) => {
    const current = auth.session(req);
    if (!current) return res.status(401).json({ error: 'Необходимо войти в аккаунт.' });
    req.user = current.user;
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/', (req, res) => res.json({ contacts: list(req.user.id) }));
  function limitSearch(req, res, next) {
    const now = Date.now();
    for (const [id, window] of searches) if (window.until <= now) searches.delete(id);
    const window = searches.get(req.user.id) || { count: 0, until: now + 60000 };
    searches.set(req.user.id, window);
    if (++window.count > 20) {
      res.set('Retry-After', String(Math.ceil((window.until - now) / 1000)));
      return res.status(429).json({ error: 'Слишком много запросов. Повторите поиск через минуту.' });
    }
    next();
  }
  router.get('/search', limitSearch, (req, res) => {
    if (!validId(req.query.connectId)) return res.status(400).json({ error: 'Введите восьмизначный Connect ID.' });
    const row = findUser.get(Number(req.query.connectId));
    if (!row) return res.status(404).json({ error: 'Пользователь не найден.' });
    if (row.id === req.user.id) return res.status(400).json({ error: 'Нельзя добавить самого себя.' });
    res.json({ user: publicUser(row), added: Boolean(findContact.get(req.user.id, row.id)) });
  });
  // Adding by ID performs a lookup too, so it shares the search rate limit.
  router.post('/', limitSearch, (req, res) => {
    if (!validId(req.body?.connectId)) return res.status(400).json({ error: 'Введите восьмизначный Connect ID.' });
    const row = findUser.get(Number(req.body.connectId));
    if (!row) return res.status(404).json({ error: 'Пользователь не найден.' });
    if (row.id === req.user.id) return res.status(400).json({ error: 'Нельзя добавить самого себя.' });
    let created = false;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!findContact.get(req.user.id, row.id)) {
        const cell = firstFreeCell(selectContacts.all(req.user.id));
        if (!cell) { db.exec('ROLLBACK'); return res.status(409).json({ error: 'На рабочем столе нет свободных ячеек.' }); }
        addContact.run(req.user.id, row.id, Date.now(), cell.column, cell.row);
        created = true;
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    broadcast(req.user.id);
    res.status(created ? 201 : 200).json({ contact: publicUser(row) });
  });
  router.patch('/:contactId/position', (req, res) => {
    const { column, row } = req.body || {};
    const id = Number(req.params.contactId);
    if (!Number.isSafeInteger(id) || !validPosition(column, row)) return res.status(400).json({ error: 'Некорректная позиция.' });
    if (!findContact.get(req.user.id, id)) return res.status(404).json({ error: 'Контакт не найден.' });
    try {
      db.prepare('UPDATE contacts SET "column" = ?, "row" = ? WHERE owner_id = ? AND contact_id = ?').run(column, row, req.user.id, id);
    } catch (error) {
      if (error.message.includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Эта ячейка уже занята.' });
      throw error;
    }
    broadcast(req.user.id);
    res.json({ column, row });
  });
  router.delete('/:contactId', (req, res) => {
    if (!/^\d+$/.test(req.params.contactId) || !Number.isSafeInteger(Number(req.params.contactId))) {
      return res.status(400).json({ error: 'Некорректный контакт.' });
    }
    deleteContact.run(req.user.id, Number(req.params.contactId));
    broadcast(req.user.id);
    res.status(204).end();
  });
  return { router, list, broadcast };
}
