import { createAuth } from '../../server/src/auth.js';
import { adminEmail } from '../../server/src/statistics.js';
import { createHash } from 'node:crypto';
import { unlinkSync } from 'node:fs';
const path = new URL('../test-browser.sqlite', import.meta.url).pathname.replace(/^\/(?:([A-Za-z]:))/, '$1');
for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(path + suffix); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
const auth = createAuth({ dbPath: path, clientId: 'browser-test' });
for (const [index, name] of ['Alice', 'Bob', 'Charlie', 'Dana', 'Evan'].entries()) {
  const id = index + 1;
  const token = String(id).repeat(64);
  auth.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, `test-${id}`, 10000000 + id, `${id}@example.test`, name, '', new Date().toISOString(), new Date().toISOString());
  for (const value of [token, String(id).repeat(63) + 'a']) auth.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(createHash('sha256').update(value).digest('hex'), id, Date.now() + 3600000);
}
auth.db.prepare('UPDATE users SET email = ? WHERE id = 1').run(adminEmail);
auth.db.prepare('UPDATE sessions SET email_verified = 1 WHERE user_id = 1').run();
auth.db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, email_verified) VALUES (?, 1, ?, 1)')
  .run(createHash('sha256').update('1'.repeat(62) + 'bb').digest('hex'), Date.now() + 3600000);
auth.db.close();
process.env.SQLITE_PATH = path;
process.env.TEST_USER_OWNER_EMAIL = adminEmail;
await import('../../server/src/index.js');
