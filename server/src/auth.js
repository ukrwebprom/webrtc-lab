import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';

const lifetime = 30 * 24 * 60 * 60 * 1000;
const hash = (value) => createHash('sha256').update(value).digest('hex');
export function createAuth({ dbPath, clientId, verifyToken, secure = false }) {
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, google_id TEXT NOT NULL UNIQUE, connect_id INTEGER NOT NULL UNIQUE, email TEXT NOT NULL, display_name TEXT NOT NULL, avatar_url TEXT NOT NULL, created_at TEXT NOT NULL, last_login_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);`);
  const google = new OAuth2Client(clientId);
  const verify = verifyToken || (async (token) => (await google.verifyIdToken({ idToken: token, audience: clientId })).getPayload());
  const publicUser = (row) => row && ({ id: row.id, connectId: String(row.connect_id), name: row.display_name, avatarUrl: row.avatar_url });
  function session(req) {
    const match = /(?:^|;\s*)connect_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
    if (!match) return null;
    const tokenHash = hash(match[1]);
    const row = db.prepare('SELECT users.*, sessions.expires_at FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > ?').get(tokenHash, Date.now());
    return row ? { user: publicUser(row), tokenHash, expiresAt: row.expires_at } : null;
  }
  const cookieOptions = { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: lifetime };
  async function login(req, res) {
    if (!clientId || typeof req.body?.credential !== 'string' || req.body.credential.length > 20000) return res.status(400).json({ error: 'Invalid credential' });
    let profile;
    try { profile = await verify(req.body.credential); } catch { return res.status(401).json({ error: 'Invalid Google token' }); }
    if (!profile?.sub || !profile.email || !profile.name) return res.status(401).json({ error: 'Incomplete Google profile' });
    const now = new Date().toISOString();
    let user = db.prepare('SELECT * FROM users WHERE google_id = ?').get(profile.sub);
    if (user) {
      db.prepare('UPDATE users SET email = ?, display_name = ?, avatar_url = ?, last_login_at = ? WHERE id = ?').run(profile.email, profile.name, profile.picture || '', now, user.id);
    } else {
      for (;;) {
        try {
          db.prepare('INSERT INTO users (google_id, connect_id, email, display_name, avatar_url, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(profile.sub, randomInt(10000000, 100000000), profile.email, profile.name, profile.picture || '', now, now);
          break;
        } catch (error) {
          if (error.message.includes('users.connect_id')) continue;
          throw error;
        }
      }
    }
    user = db.prepare('SELECT * FROM users WHERE google_id = ?').get(profile.sub);
    const old = session(req);
    if (old) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(old.tokenHash);
    const token = randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), user.id, Date.now() + lifetime);
    res.cookie('connect_session', token, cookieOptions).json({ user: publicUser(user) });
  }
  function logout(req, res) {
    const current = session(req);
    if (current) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(current.tokenHash);
    res.clearCookie('connect_session', { ...cookieOptions, maxAge: undefined });
    res.status(204).end();
    return current;
  }
  return { db, session, login, logout, publicUser };
}
