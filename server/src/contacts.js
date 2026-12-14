import { Router } from 'express';
import { createDesktopStore } from './desktop-store.js';

export function createContacts({ auth, io, users, presence }) {
  const { db, publicUser } = auth;
  const desktop = createDesktopStore(db, publicUser, users, presence);
  const findUser = db.prepare('SELECT * FROM users WHERE connect_id = ?');
  const findContact = db.prepare('SELECT 1 FROM contacts WHERE owner_id = ? AND contact_id = ?');
  const searches = new Map();
  const validId = (id) => typeof id === 'string' && /^[1-9]\d{7}$/.test(id);

  const list = (ownerId) => desktop.snapshot(ownerId).contacts;

  function broadcast(ownerId) {
    // Remove expired sessions before taking snapshots, so all tabs see the same presence.
    for (const socket of io.sockets.sockets.values()) {
      if (!auth.session(socket.request)) socket.disconnect(true);
    }
    const snapshots = new Map();
    for (const socket of io.sockets.sockets.values()) {
      const id = socket.data.user?.id;
      if (!id || socket.data.user.type === 'guest' || (ownerId !== undefined && id !== ownerId)) continue;
      if (!snapshots.has(id)) snapshots.set(id, desktop.snapshot(id));
      socket.emit('contacts:update', snapshots.get(id).contacts);
      socket.emit('desktop:update', snapshots.get(id));
    }
  }

  const router = Router();
  router.use((req, res, next) => {
    const current = auth.session(req);
    if (!current) return res.status(401).json({ error: 'Необходимо войти в аккаунт.' });
    if (current.user.type === 'guest') return res.sendStatus(403);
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
    const created = desktop.addContact(req.user.id, row.id);
    broadcast(req.user.id);
    res.status(created ? 201 : 200).json({ contact: publicUser(row) });
  });
  function changed(req, res, action) {
    try {
      action();
      broadcast(req.user.id);
      res.json(desktop.snapshot(req.user.id));
    } catch (error) {
      if (!error.status) throw error;
      res.status(error.status).json({ error: error.message, desktop: desktop.snapshot(req.user.id) });
    }
  }
  router.get('/desktop', (req, res) => res.json(desktop.snapshot(req.user.id)));
  router.put('/desktop/order', (req, res) => changed(req, res, () => {
    if (!Number.isSafeInteger(req.body?.revision)) throw Object.assign(new Error('Укажите версию рабочего стола.'), { status: 400 });
    desktop.reorder(req.user.id, req.body.folderId ?? null, req.body.items, req.body.revision);
  }));
  router.post('/folders', (req, res) => changed(req, res, () => desktop.createFolder(req.user.id, req.body?.name, req.body?.revision)));
  router.patch('/folders/:id', (req, res) => changed(req, res, () => desktop.renameFolder(req.user.id, Number(req.params.id), req.body?.name, req.body?.revision)));
  router.delete('/folders/:id', (req, res) => changed(req, res, () => desktop.deleteFolder(req.user.id, Number(req.params.id), req.body?.revision)));
  router.patch('/:contactId/folder', (req, res) => changed(req, res, () => {
    if (!req.body || !Object.hasOwn(req.body, 'folderId')) throw Object.assign(new Error('Укажите папку.'), { status: 400 });
    desktop.moveContact(req.user.id, Number(req.params.contactId), req.body.folderId, req.body.revision);
  }));
  router.patch('/:contactId/position', (req, res) => changed(req, res, () => desktop.position(req.user.id, Number(req.params.contactId), req.body?.position, req.body?.revision)));
  router.delete('/:contactId', (req, res) => {
    if (!/^\d+$/.test(req.params.contactId) || !Number.isSafeInteger(Number(req.params.contactId))) {
      return res.status(400).json({ error: 'Некорректный контакт.' });
    }
    desktop.removeContact(req.user.id, Number(req.params.contactId));
    broadcast(req.user.id);
    res.status(204).end();
  });
  return { router, list, broadcast };
}
