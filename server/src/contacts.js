import { Router } from 'express';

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
  const findUser = db.prepare('SELECT * FROM users WHERE connect_id = ?');
  const findContact = db.prepare('SELECT 1 FROM contacts WHERE owner_id = ? AND contact_id = ?');
  const selectContacts = db.prepare(`SELECT users.* FROM contacts JOIN users ON users.id = contacts.contact_id
    WHERE owner_id = ? ORDER BY contacts.created_at, users.id`);
  const addContact = db.prepare('INSERT OR IGNORE INTO contacts (owner_id, contact_id, created_at) VALUES (?, ?, ?)');
  const deleteContact = db.prepare('DELETE FROM contacts WHERE owner_id = ? AND contact_id = ?');
  const searches = new Map();
  const validId = (id) => typeof id === 'string' && /^[1-9]\d{7}$/.test(id);

  function list(ownerId) {
    const presence = new Map();
    for (const [socketId, user] of users) if (!presence.has(user.userId)) presence.set(user.userId, socketId);
    return selectContacts.all(ownerId).map((row) => ({
      ...publicUser(row), online: presence.has(row.id), socketId: presence.get(row.id) || null,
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
    const result = addContact.run(req.user.id, row.id, Date.now());
    broadcast(req.user.id);
    res.status(result.changes ? 201 : 200).json({ contact: publicUser(row) });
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
