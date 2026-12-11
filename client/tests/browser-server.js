import { createAuth } from '../../server/src/auth.js';
import { createHash } from 'node:crypto';
import { unlinkSync } from 'node:fs';
const path = new URL('../test-browser.sqlite', import.meta.url).pathname.replace(/^\/(?:([A-Za-z]:))/, '$1');
for (const suffix of ['', '-wal', '-shm']) { try { unlinkSync(path + suffix); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
const auth = createAuth({ dbPath: path, clientId: 'browser-test' });
for (const [index, name] of ['Alice', 'Bob', 'Charlie', 'Dana', 'Evan'].entries()) {
  const id = index + 1;
  const token = String(id).repeat(64);
  auth.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, `test-${id}`, 10000000 + id, `${id}@example.test`, name, '', new Date().toISOString(), new Date().toISOString());
  for (const value of [token, String(id).repeat(63) + 'a']) auth.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(createHash('sha256').update(value).digest('hex'), id, Date.now() + 3600000);
}
auth.db.close();
process.env.SQLITE_PATH = path;
await import('../../server/src/index.js');
