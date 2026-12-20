import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt, createHash } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { passwordAuth } from './passwords.js';
import { displayName } from './test-service.js';

const lifetime = 30 * 24 * 60 * 60 * 1000;
const hash = (value) => createHash('sha256').update(value).digest('hex');
export function createAuth({ dbPath, clientId, verifyToken, secure = false, testUserOwnerEmail = '' }) {
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, google_id TEXT UNIQUE, connect_id INTEGER NOT NULL UNIQUE, email TEXT, display_name TEXT NOT NULL, avatar_url TEXT NOT NULL, created_at TEXT NOT NULL, last_login_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);`);
  if (db.prepare('PRAGMA table_info(users)').all().some(f => ['google_id', 'email'].includes(f.name) && f.notnull)) {
    // Rebuild the parent without cascading DELETE to sessions, contacts or subscriptions.
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      transaction(() => {
        db.exec(`CREATE TABLE users_new (id INTEGER PRIMARY KEY, google_id TEXT UNIQUE, connect_id INTEGER NOT NULL UNIQUE, email TEXT, display_name TEXT NOT NULL, avatar_url TEXT NOT NULL, created_at TEXT NOT NULL, last_login_at TEXT NOT NULL);
          INSERT INTO users_new SELECT id, google_id, connect_id, email, display_name, avatar_url, created_at, last_login_at FROM users;
          DROP TABLE users;
          ALTER TABLE users_new RENAME TO users;`);
        if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid user references');
      });
    } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
  db.exec(`CREATE TABLE IF NOT EXISTS password_credentials (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    salt BLOB NOT NULL, digest BLOB NOT NULL)`);
  const fields = db.prepare('PRAGMA table_info(sessions)').all().map((field) => field.name);
  if (!fields.includes('guest_named')) db.exec(`ALTER TABLE sessions ADD COLUMN guest_named INTEGER NOT NULL DEFAULT 0;
    UPDATE sessions SET guest_named = 1 WHERE user_id IN
      (SELECT id FROM users WHERE google_id GLOB 'guest:*' AND display_name <> 'Guest')`);
  if (!fields.includes('original_user_id')) db.exec('ALTER TABLE sessions ADD COLUMN original_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE');
  if (!fields.includes('email_verified')) db.exec('ALTER TABLE sessions ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
  // A shared URL must never point to the next holder of a recycled number.
  db.exec(`CREATE TABLE IF NOT EXISTS retired_ids (connect_id INTEGER PRIMARY KEY);
    CREATE TRIGGER IF NOT EXISTS retire_guest AFTER DELETE ON users
    WHEN OLD.google_id GLOB 'guest:*' BEGIN
      INSERT OR IGNORE INTO retired_ids VALUES (OLD.connect_id);
    END;`);
  const retired = db.prepare('SELECT 1 FROM retired_ids WHERE connect_id = ?');
  function newNumber() {
    let number;
    do { number = randomInt(10000000, 100000000); } while (retired.get(number));
    return number;
  }
  const ownerEmail = testUserOwnerEmail.trim().toLowerCase();
  const testGoogleId = 'local:connect-test-user';
  let testUser = db.prepare('SELECT * FROM users WHERE google_id = ?').get(testGoogleId);
  if (ownerEmail && !testUser) {
    for (;;) {
      try {
        const now = new Date().toISOString();
        db.prepare('INSERT INTO users (google_id, connect_id, email, display_name, avatar_url, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(testGoogleId, newNumber(), '', 'Test User', '/avatars/test-user.svg', now, now);
        break;
      } catch (error) { if (!error.message.includes('users.connect_id')) throw error; }
    }
    testUser = db.prepare('SELECT * FROM users WHERE google_id = ?').get(testGoogleId);
  }
  const google = new OAuth2Client(clientId);
  const verify = verifyToken || (async (token) => (await google.verifyIdToken({ idToken: token, audience: clientId })).getPayload());
  const publicUser = (row) => row && ({ id: row.id, connectId: String(row.connect_id), name: displayName(row.display_name), avatarUrl: row.avatar_url });
  const day = 86400000;
  const activeCalls = new Set();
  db.exec("CREATE INDEX IF NOT EXISTS session_users ON sessions(user_id)");
  function cleanup() {
    const expired = db.prepare('SELECT token_hash FROM sessions WHERE expires_at <= ?').all(Date.now());
    const remove = db.prepare('DELETE FROM sessions WHERE token_hash = ? AND expires_at <= ?');
    for (const row of expired) if (!activeCalls.has(row.token_hash)) remove.run(row.token_hash, Date.now());
    return db.prepare("DELETE FROM users WHERE google_id GLOB 'guest:*' AND NOT EXISTS (SELECT 1 FROM sessions WHERE user_id = users.id)").run().changes;
  }
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function session(req) {
    const match = /(?:^|;\s*)connect_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
    if (!match) return null;
    const tokenHash = hash(match[1]);
    const row = db.prepare('SELECT users.*, sessions.expires_at, sessions.original_user_id, sessions.email_verified, sessions.guest_named FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > ?').get(tokenHash, activeCalls.has(tokenHash) ? 0 : Date.now());
    if (!row) return null;
    const owner = row.original_user_id ? db.prepare('SELECT * FROM users WHERE id = ?').get(row.original_user_id) : row;
    const permitted = Boolean(ownerEmail && row.email_verified && owner?.email?.toLowerCase() === ownerEmail && owner.google_id !== testGoogleId);
    // A removed permission must also revoke access to an already switched session.
    if (row.google_id === testGoogleId && (!row.original_user_id || !permitted)) return null;
    const identity = row.google_id?.startsWith('guest:') ? { type: 'guest', named: Boolean(row.guest_named) } : { type: 'registered' };
    return { user: { ...publicUser(row), ...identity }, tokenHash, expiresAt: row.expires_at, originalUserId: row.original_user_id,
      emailVerified: row.email_verified, canSwitchToTestUser: permitted && !row.original_user_id,
      canReturnToMyAccount: permitted && Boolean(row.original_user_id) };
  }
  const cookieOptions = { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: lifetime };
  function bootstrap(req, res, allowCreation = () => true) {
    let current = session(req);
    if (current && current.user.type !== 'guest') return res.json(sessionView(current));
    let token;
    if (current) {
      token = /(?:^|;\s*)connect_session=([a-f0-9]{64})/.exec(req.headers.cookie)[1];
      db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(Date.now() + day, current.tokenHash);
    } else {
      if (!allowCreation()) return res.status(429).json({ error: 'Too many guest sessions. Try again later.' });
      token = randomBytes(32).toString('hex');
      transaction(() => {
        const now = new Date().toISOString();
        const insert = db.prepare("INSERT INTO users (google_id, connect_id, email, display_name, avatar_url, created_at, last_login_at) VALUES (?, ?, '', 'Guest', '', ?, ?) ON CONFLICT(connect_id) DO NOTHING");
        let result;
        do {
          result = insert.run('guest:' + randomBytes(16).toString('hex'), newNumber(), now, now);
        } while (!result.changes);
        db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hash(token), result.lastInsertRowid, Date.now() + day);
      });
      current = session({ headers: { cookie: 'connect_session=' + token } });
    }
    return res.cookie('connect_session', token, { ...cookieOptions, maxAge: day }).json(sessionView(current));
  }
  function rotate(old, userId, token, verified = false) {
    if (old) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(old.tokenHash);
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, email_verified) VALUES (?, ?, ?, ?)').run(hash(token), userId, Date.now() + lifetime, verified ? 1 : 0);
  }
  function sendSession(res, token) {
    res.cookie('connect_session', token, cookieOptions).json(sessionView(session({ headers: { cookie: 'connect_session=' + token } })));
  }
  async function login(req, res) {
    if (!clientId || typeof req.body?.credential !== 'string' || req.body.credential.length > 20000) return res.status(400).json({ error: 'Invalid credential' });
    let profile;
    try { profile = await verify(req.body.credential); } catch { return res.status(401).json({ error: 'Invalid Google token' }); }
    if (typeof profile?.sub !== 'string' || !profile.sub || profile.sub.startsWith('guest:') || profile.sub === testGoogleId || !profile.email || !profile.name) return res.status(401).json({ error: 'Incomplete Google profile' });
    const token = randomBytes(32).toString('hex');
    const previous = transaction(() => {
      const old = session(req);
      const now = new Date().toISOString();
      let user = db.prepare('SELECT * FROM users WHERE google_id = ?').get(profile.sub);
      if (!user && old?.user.type === 'guest') {
        db.prepare('UPDATE users SET google_id = ? WHERE id = ?').run(profile.sub, old.user.id);
        user = old.user;
      }
      if (user) {
        db.prepare('UPDATE users SET email = ?, display_name = ?, avatar_url = ?, last_login_at = ? WHERE id = ?').run(profile.email, profile.name, profile.picture || '', now, user.id);
      } else {
        for (;;) {
          try {
            db.prepare('INSERT INTO users (google_id, connect_id, email, display_name, avatar_url, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(profile.sub, newNumber(), profile.email, profile.name, profile.picture || '', now, now);
            break;
          } catch (error) {
            if (error.message.includes('users.connect_id')) continue;
            throw error;
          }
        }
      }
      user = db.prepare('SELECT * FROM users WHERE google_id = ?').get(profile.sub);
      rotate(old, user.id, token, profile.email_verified === true);
      return old;
    });
    sendSession(res, token);
    return previous;
  }
  function sessionView(current) {
    return { user: current?.user || null, canSwitchToTestUser: Boolean(current?.canSwitchToTestUser), canReturnToMyAccount: Boolean(current?.canReturnToMyAccount) };
  }
  function switchAccount(req, res, returning = false) {
    const current = session(req);
    if (!current) { res.status(401).json({ error: 'Please sign in to continue.' }); return null; }
    if (!(returning ? current.canReturnToMyAccount : current.canSwitchToTestUser)) {
      res.status(403).json({ error: 'Account switching is unavailable.' }); return null;
    }
    const targetId = returning ? current.originalUserId : testUser.id;
    const token = randomBytes(32).toString('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(current.tokenHash);
      db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, original_user_id, email_verified) VALUES (?, ?, ?, ?, ?)')
        .run(hash(token), targetId, current.expiresAt, returning ? null : current.user.id, current.emailVerified);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    res.cookie('connect_session', token, { ...cookieOptions, maxAge: Math.max(0, current.expiresAt - Date.now()) })
      .json(sessionView(session({ headers: { cookie: `connect_session=${token}` } })));
    return current;
  }
  function logout(req, res) {
    const current = session(req);
    if (current) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(current.tokenHash);
    res.clearCookie('connect_session', { ...cookieOptions, maxAge: undefined });
    res.status(204).end();
    return current;
  }
  const password = passwordAuth({ db, session, transaction, rotate, sendSession });
  return { db, activeCalls, cleanup, bootstrap, session, sessionView, switchAccount, login, logout, publicUser, password };
}
