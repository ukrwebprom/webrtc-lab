import { Router } from 'express';
import { displayName } from './test-service.js';

export function createMissedCalls({ auth, io }) {
  const { db } = auth;
  db.exec(`CREATE TABLE IF NOT EXISTS missed_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id TEXT NOT NULL,
    caller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    UNIQUE(caller_id, recipient_id, call_id));
    CREATE INDEX IF NOT EXISTS missed_recipient ON missed_calls(recipient_id, id);
    CREATE TABLE IF NOT EXISTS missed_state (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, revision INTEGER NOT NULL DEFAULT 0);`);
  const bump = (id) => db.prepare('INSERT INTO missed_state VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET revision = revision + 1').run(id);
  function snapshot(id) {
    return { revision: db.prepare('SELECT revision FROM missed_state WHERE user_id = ?').get(id)?.revision || 0,
      calls: db.prepare(`SELECT missed_calls.*, users.display_name, users.avatar_url FROM missed_calls
        JOIN users ON users.id = caller_id WHERE recipient_id = ? ORDER BY missed_calls.id DESC`).all(id)
        .map((row) => ({ id: row.id, callId: row.call_id, callerId: row.caller_id, recipientId: row.recipient_id,
          createdAt: row.created_at, name: displayName(row.display_name), avatarUrl: row.avatar_url })) };
  }
  function broadcast(id) {
    const data = snapshot(id);
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.user?.id === id && auth.session(socket.request)) socket.emit('missed:update', data);
    }
  }
  function record(callId, callerId, recipientId, createdAt = Date.now()) {
    if (!callerId || !recipientId || callerId === recipientId) return;
    const result = db.prepare('INSERT OR IGNORE INTO missed_calls(call_id, caller_id, recipient_id, created_at) VALUES (?, ?, ?, ?)').run(callId, callerId, recipientId, createdAt);
    if (result.changes) { bump(recipientId); broadcast(recipientId); }
  }
  function read(id, ids) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const remove = db.prepare('DELETE FROM missed_calls WHERE recipient_id = ? AND id = ?');
      let changed = false;
      for (const entry of ids) if (remove.run(id, entry).changes) changed = true;
      if (changed) bump(id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    broadcast(id);
    return snapshot(id);
  }
  const router = Router();
  router.use((req, res, next) => {
    const current = auth.session(req);
    if (!current) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.user = current.user;
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/', (req, res) => res.json(snapshot(req.user.id)));
  router.post('/read', (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length > 500 || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) return res.status(400).json({ error: 'Invalid notification list.' });
    res.json(read(req.user.id, ids));
  });
  return { router, snapshot, record, read,
    userExists: (id) => Number.isSafeInteger(id) && Boolean(db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) };
}
