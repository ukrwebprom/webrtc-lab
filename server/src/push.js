import { Router } from 'express';
import { randomUUID } from 'node:crypto';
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
  // A push provider can deliver after logout, cancellation or a server restart.
  // Only this live process can authorize display, once per subscription.
  const deliveries = new Map();
  const trace = (event, callId, detail) => console.info(JSON.stringify({ event, callId, detail, at: Date.now() }));
  function valid(delivery, session) {
    if (!delivery || delivery.expiresAt <= Date.now() || delivery.session !== session.tokenHash ||
        delivery.userId !== session.user.id || (delivery.call && delivery.call.phase !== 'ringing')) return false;
    return Boolean(db.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND user_id=?')
      .get(delivery.endpoint, session.tokenHash, session.user.id));
  }
  const subscriptions = db.prepare(`SELECT p.* FROM push_subscriptions p JOIN sessions s ON s.token_hash=p.session_hash
    WHERE p.user_id = ? AND s.user_id=p.user_id AND s.expires_at > ?`);
  function devices(userId) {
    return enabled ? subscriptions.all(userId, Date.now()) : [];
  }
  async function sendCall(call, foreground = new Set()) {
    const { expiresAt, id: callId, calleeUserId: userId } = call;
    call.notified ??= new Set();
    const result = { sent: 0, removed: 0, failed: 0 };
    await Promise.all(devices(userId).map(async row => {
      if (foreground.has(row.session_hash) || call.notified.has(row.endpoint)) return;
      const TTL = Math.floor((expiresAt - Date.now()) / 1000);
      if (TTL < 1 || call.phase !== 'ringing') return;
      const deliveryId = randomUUID();
      const delivery = { call, expiresAt, userId, session: row.session_hash, endpoint: row.endpoint };
      if (!valid(delivery, { tokenHash: row.session_hash, user: { id: userId } })) return;
      call.notified.add(row.endpoint);
      deliveries.set(deliveryId, delivery);
      setTimeout(() => deliveries.delete(deliveryId), expiresAt - Date.now()).unref();
      const payload = JSON.stringify({ type: 'incoming', deliveryId, callId, expiresAt });
      try {
        trace('push.send', callId, { TTL });
        await sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload,
          { vapidDetails, TTL, urgency: 'high', timeout: Math.min(TTL * 1000, 10000) });
        trace('push.queued', callId);
        result.sent++;
      } catch (error) {
        deliveries.delete(deliveryId);
        trace('push.failed', callId, error.statusCode);
        if (error.statusCode === 404 || error.statusCode === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND p256dh=? AND auth=?')
            .run(row.endpoint, row.session_hash, row.p256dh, row.auth);
          result.removed++;
        } else result.failed++;
      }
    }));
    return result;
  }
  const router = Router();
  router.use((req, res, next) => {
    const current = auth.session(req);
    if (!current) return res.status(401).json({ error: 'Please sign in to continue.' });
    req.session = current;
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/config', (req, res) => res.json({ enabled, publicKey: enabled ? publicKey : null }));
  router.post('/subscriptions/status', (req, res) => {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== 'string') return res.sendStatus(400);
    const active = db.prepare('SELECT 1 FROM push_subscriptions WHERE endpoint=? AND session_hash=? AND user_id=?')
      .get(endpoint, req.session.tokenHash, req.session.user.id);
    res.json({ active: enabled && Boolean(active) });
  });
  router.post('/validate', (req, res) => {
    const { deliveryId, callId, type, claim } = req.body || {};
    const item = deliveries.get(deliveryId);
    if (!valid(item, req.session) || item.call?.id !== callId ||
        type !== 'incoming' || item.call.foreground?.has(item.session) || (claim && item.claimed)) {
      trace('push.ignored', item?.call?.id);
      return res.sendStatus(410);
    }
    if (claim) {
      item.claimed = true;
      item.call.onPushClaim?.(item.call);
    }
    trace(claim ? 'push.claim' : 'push.check', callId);
    res.json({ name: item.call.name, remaining: item.expiresAt - Date.now() });
  });
  router.post('/subscriptions', (req, res) => {
    if (!enabled) return res.status(503).json({ error: 'Web Push is not configured on the server.' });
    if (req.body?.userId !== req.session.user.id) return res.status(409).json({ error: 'Your account has changed. Enable notifications again.' });
    if (!subscribe(req.session, req.body)) return res.status(400).json({ error: 'Invalid or unsupported notification subscription.' });
    res.status(204).end();
  });
  router.delete('/subscriptions', (req, res) => {
    if (typeof req.body?.endpoint !== 'string') return res.status(400).json({ error: 'Invalid subscription.' });
    unsubscribe(req.session, req.body.endpoint);
    res.status(204).end();
  });
  return { router, subscribe, unsubscribe, devices, sendCall, enabled };
}
