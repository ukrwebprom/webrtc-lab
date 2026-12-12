import { Router } from 'express';
import * as webpush from 'web-push';

// Subscription endpoints are untrusted input. Only browser push services may
// receive outgoing requests; never accept an arbitrary URL on our network.
export function validPushSubscription(value) {
  try {
    const url = new URL(value?.endpoint);
    const host = url.hostname;
    const allowed = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(host)
      || host.endsWith('.push.apple.com') || host.endsWith('.notify.windows.com');
    const key = (input, length) => typeof input === 'string' && /^[A-Za-z0-9_-]+={0,2}$/.test(input) && Buffer.from(input, 'base64url').length === length;
    return allowed && url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
      && value.endpoint.length <= 4096 && key(value.keys?.p256dh, 65) && Buffer.from(value.keys.p256dh, 'base64url')[0] === 4 && key(value.keys?.auth, 16);
  } catch { return false; }
}

export function createPush({ auth, publicKey = '', privateKey = '', subject = '', sendNotification = webpush.sendNotification.bind(webpush) }) {
  const { db } = auth;
  const enabled = Boolean(publicKey && privateKey && subject);
  if ((publicKey || privateKey || subject) && !enabled) throw new Error('Set all VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT variables, or leave all empty.');
  const vapidDetails = enabled ? { publicKey, privateKey, subject } : undefined;
  // Validate configuration without sending a request or logging private keys.
  if (enabled) webpush.setVapidDetails(subject, publicKey, privateKey);
  db.exec(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ); CREATE INDEX IF NOT EXISTS push_user ON push_subscriptions(user_id);`);

  function subscribe(current, subscription) {
    if (!validPushSubscription(subscription)) return false;
    // One browser endpoint belongs to one effective account/session at a time.
    db.prepare(`INSERT INTO push_subscriptions VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, session_hash=excluded.session_hash,
        p256dh=excluded.p256dh, auth=excluded.auth, created_at=excluded.created_at`)
      .run(subscription.endpoint, current.user.id, current.tokenHash, subscription.keys.p256dh, subscription.keys.auth, Date.now());
    return true;
  }
  function unsubscribe(current, endpoint) {
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND session_hash = ?').run(endpoint, current.tokenHash);
  }
  async function sendTest(current) {
    const subscriptions = db.prepare(`SELECT p.* FROM push_subscriptions p JOIN sessions s ON s.token_hash=p.session_hash
      WHERE p.user_id = ? AND s.user_id=p.user_id AND s.expires_at > ?`).all(current.user.id, Date.now());
    const result = { sent: 0, removed: 0, failed: 0 };
    // Small, generic payload: no user/contact/call data or client-controlled URL.
    const payload = JSON.stringify({ title: 'Connect', body: 'Test notification', tag: 'connect-test' });
    for (const row of subscriptions) {
      // Logout/switch may occur while a previous delivery is pending.
      if (!db.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint=? AND session_hash=?').get(row.endpoint, row.session_hash)) continue;
      try {
        await sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload,
          { vapidDetails, TTL: 60, timeout: 10000 });
        result.sent++;
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND p256dh=? AND auth=?')
            .run(row.endpoint, row.session_hash, row.p256dh, row.auth);
          result.removed++;
        } else result.failed++;
      }
    }
    return result;
  }
  const router = Router();
  router.use((req, res, next) => {
    const current = auth.session(req);
    if (!current) return res.status(401).json({ error: 'Необходимо войти в аккаунт.' });
    req.session = current;
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/config', (req, res) => res.json({ enabled, publicKey: enabled ? publicKey : null }));
  router.post('/subscriptions', (req, res) => {
    if (!enabled) return res.status(503).json({ error: 'Web Push не настроен на сервере.' });
    if (req.body?.userId !== req.session.user.id) return res.status(409).json({ error: 'Аккаунт изменился. Включите уведомления повторно.' });
    if (!subscribe(req.session, req.body)) return res.status(400).json({ error: 'Некорректная или неподдерживаемая push-подписка.' });
    res.status(204).end();
  });
  router.delete('/subscriptions', (req, res) => {
    if (typeof req.body?.endpoint !== 'string') return res.status(400).json({ error: 'Некорректная подписка.' });
    unsubscribe(req.session, req.body.endpoint);
    res.status(204).end();
  });
  const lastTest = new Map();
  router.post('/test', async (req, res) => {
    const current = req.session;
    if (!current.canSwitchToTestUser && !current.canReturnToMyAccount) return res.status(403).json({ error: 'Отправка тестового уведомления недоступна.' });
    if (!enabled) return res.status(503).json({ error: 'Web Push не настроен на сервере.' });
    const owner = current.originalUserId || current.user.id;
    const now = Date.now();
    for (const [id, until] of lastTest) if (until <= now) lastTest.delete(id);
    if (lastTest.has(owner)) return res.status(429).set('Retry-After', '10').json({ error: 'Повторите отправку через 10 секунд.' });
    lastTest.set(owner, now + 10000);
    res.json(await sendTest(current));
  });
  return { router, subscribe, unsubscribe, sendTest, enabled };
}
