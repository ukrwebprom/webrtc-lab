import { createHmac, randomBytes } from 'node:crypto';
import { Router } from 'express';

const categories = ['problem', 'suggestion', 'experience'];
const statuses = ['new', 'read', 'processed'];
const pageSize = 25;
const only = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => keys.includes(key));
const version = value => typeof value === 'string' && /^\d{1,5}(?:\.\d{1,5}){0,2}$/.test(value);
const candidateTypes = ['host', 'srflx', 'prflx', 'relay', 'unknown'];

function validTechnical(t) {
  if (!only(t, ['os', 'browser', 'browserVersion', 'appVersion', 'mode', 'notifications', 'permission', 'audio']) ||
      !['Android', 'iOS', 'iPadOS', 'macOS', 'Windows', 'Linux', 'ChromeOS', 'unknown'].includes(t.os) ||
      !['Chrome', 'Edge', 'Firefox', 'Opera', 'Safari', 'Samsung Internet', 'unknown'].includes(t.browser) ||
      !(t.browserVersion === 'unknown' || version(t.browserVersion)) || !version(t.appVersion) ||
      !['browser', 'installed'].includes(t.mode) || typeof t.notifications !== 'boolean' ||
      !['granted', 'denied', 'default', 'unavailable'].includes(t.permission)) return false;
  const a = t.audio;
  return a === undefined || (only(a, ['connected', 'elapsedMs', 'iceState', 'localType', 'remoteType']) &&
    typeof a.connected === 'boolean' && Number.isSafeInteger(a.elapsedMs) && a.elapsedMs >= 0 &&
    ['not-started', 'new', 'checking', 'connected', 'completed', 'failed', 'disconnected', 'closed'].includes(a.iceState) &&
    candidateTypes.includes(a.localType) && candidateTypes.includes(a.remoteType));
}

export function createFeedback(db, sourceIp) {
  db.exec(`CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT, created_at INTEGER NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('problem','suggestion','experience')),
    message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 3000), technical TEXT,
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','read','processed')));
    CREATE INDEX IF NOT EXISTS feedback_status ON feedback(status);
    CREATE INDEX IF NOT EXISTS feedback_recent ON feedback(created_at DESC, id DESC);`);

  // Ephemeral counters only. No address, session or rate-limit key is written to feedback.
  const secret = randomBytes(32);
  const limits = new Map();
  const duration = 600000;
  const purge = () => {
    for (const [key, entry] of limits) {
      if (entry.until > Date.now()) break;
      limits.delete(key);
    }
  };
  setInterval(purge, 60000).unref();
  function limited(key, max) {
    const counter = limits.get(key) ?? { count: 0, until: Date.now() + duration };
    limits.set(key, counter);
    return ++counter.count > max;
  }
  function submit(req, res) {
    const body = req.body;
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (!only(body, ['category', 'message', 'includeTechnical', 'technical']) ||
        !categories.includes(body.category) || !message || !message.isWellFormed() ||
        /[\0-\x08\x0b\x0c\x0e-\x1f]/.test(message) || [...body.message].length > 3000 ||
        (body.includeTechnical !== undefined && typeof body.includeTechnical !== 'boolean') ||
        (body.includeTechnical ? !validTechnical(body.technical) : body.technical !== undefined)) {
      return res.status(400).json({ error: 'Проверьте категорию, сообщение и приложенные данные.' });
    }
    purge();
    const key = createHmac('sha256', secret).update(sourceIp(req)).digest('hex');
    if (limited(key, 5) || limited('total', 500)) {
      return res.status(429).json({ error: 'Слишком много сообщений. Попробуйте позже.' });
    }
    db.prepare('INSERT INTO feedback(created_at,category,message,technical) VALUES (?,?,?,?)')
      .run(Date.now(), body.category, message, body.includeTechnical ? JSON.stringify(body.technical) : null);
    res.status(201).json({ ok: true });
  }

  const count = db.prepare("SELECT count(*) AS n FROM feedback WHERE status='new'");
  const unread = () => count.get().n;
  const admin = Router();
  admin.get('/', (req, res) => {
    const { category, status, page = '1' } = req.query;
    if ((category !== undefined && !categories.includes(category)) ||
        (status !== undefined && !statuses.includes(status)) ||
        typeof page !== 'string' || !/^[1-9]\d{0,7}$/.test(page)) return res.sendStatus(400);
    const where = ' WHERE (? IS NULL OR category=?) AND (? IS NULL OR status=?)';
    const args = [category ?? null, category ?? null, status ?? null, status ?? null];
    const total = db.prepare('SELECT count(*) AS n FROM feedback' + where).get(...args).n;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const current = Math.min(Number(page), pages);
    const items = db.prepare('SELECT id,created_at AS createdAt,category,message,technical,status FROM feedback' +
      where + ' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?')
      .all(...args, pageSize, (current - 1) * pageSize)
      .map(item => ({ ...item, technical: JSON.parse(item.technical) }));
    res.json({ items, page: current, pages, newFeedback: unread(), now: Date.now() });
  });
  admin.param('id', (req, res, next, value) => {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) return res.sendStatus(400);
    next();
  });
  admin.patch('/:id', (req, res) => {
    const status = req.body?.status;
    if (!['read', 'processed'].includes(status)) return res.sendStatus(400);
    const result = db.prepare("UPDATE feedback SET status=CASE WHEN status='processed' THEN status ELSE ? END WHERE id=? RETURNING status")
      .get(status, req.params.id);
    if (!result) return res.sendStatus(404);
    res.json({ ...result, newFeedback: unread() });
  });
  admin.delete('/:id', (req, res) => {
    if (!db.prepare('DELETE FROM feedback WHERE id=?').run(req.params.id).changes) return res.sendStatus(404);
    res.json({ newFeedback: unread() });
  });
  return { submit, admin, unread };
}
