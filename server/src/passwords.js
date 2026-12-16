import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const invalid = 'Incorrect Connect ID or password.';

export function passwordAuth({ db, session, transaction, rotate, sendSession }) {
  const attempts = new Map();
  let running = 0;
  function limited(key, max) {
    const now = Date.now();
    const entry = attempts.get(key);
    if (entry?.until > now) return ++entry.count > max;
    for (const [k, item] of attempts) {
      if (item.until > now) break;
      attempts.delete(k);
    }
    attempts.set(key, { count: 1, until: now + 600000 });
    return false;
  }

  return async function authenticate(req, res, reserve, ip) {
    res.set('Cache-Control', 'no-store');
    const { name, connectId, password, confirmation } = req.body ?? {};
    const number = typeof connectId === 'string' ? connectId.replace(/\s/g, '') : '';
    const validNumber = /^[1-9]\d{7}$/.test(number);
    const throttle = () => res.status(429).json({ error: 'Too many attempts. Try again later.' });
    if (limited('ip:' + ip, 30) || running >= 4) {
      throttle();
      return;
    }
    const guest = session(req);
    const stale = () => res.status(409).json({ error: 'Your guest session has changed. Refresh the page.' });
    if (guest?.user.type !== 'guest' || (reserve && number !== guest.user.connectId)) {
      stale();
      return;
    }
    if (!reserve && validNumber && limited('id:' + number, 10)) {
      throttle();
      return;
    }
    if (reserve && (typeof name !== 'string' || !name.trim() || name.length > 60 || /[\x00-\x1f]/.test(name))) {
      res.status(400).json({ error: 'Enter a name or nickname of up to 60 characters.' });
      return;
    }
    if (typeof password !== 'string' || password.length > 1024 || !password.isWellFormed() || [...password].length < 12 ||
        (reserve && password !== confirmation)) {
      res.status(reserve ? 400 : 401).json({ error: reserve ? 'Check that your passwords match and contain at least 12 characters.' : invalid });
      return;
    }
    const record = !reserve && validNumber && db.prepare(
      'SELECT user_id, salt, digest FROM password_credentials JOIN users ON users.id = user_id WHERE connect_id = ?'
    ).get(Number(number));
    // Unknown IDs and Google accounts pay the same derivation cost.
    const salt = record?.salt ?? randomBytes(16);
    let digest;
    running++;
    try { digest = await derive(password, salt, 64, options); }
    finally { running--; }
    if (!reserve && (!record || !timingSafeEqual(record.digest, digest))) {
      res.status(401).json({ error: invalid });
      return;
    }
    const token = randomBytes(32).toString('hex');
    const ok = transaction(() => {
      const current = session(req);
      if (current?.user.type !== 'guest' || current.user.id !== guest.user.id || current.expiresAt <= Date.now()) return false;
      const now = new Date().toISOString();
      if (reserve) {
        const id = current.user.id;
        db.prepare("UPDATE users SET google_id = NULL, email = NULL, display_name = ?, last_login_at = ? WHERE id = ?").run(name.trim(), now, id);
        db.prepare('INSERT INTO password_credentials VALUES (?, ?, ?)').run(id, salt, digest);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
        rotate(null, id, token);
      } else {
        db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, record.user_id);
        rotate(current, record.user_id, token);
      }
      return true;
    });
    if (!ok) { stale(); return; }
    sendSession(res, token);
    return guest;
  };
}
