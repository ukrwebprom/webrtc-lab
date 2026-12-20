// Isolated Windows smoke test. Leave the normal Vite proxy and SQLite untouched.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const python = fileURLToPath(new URL('.venv/Scripts/python.exe', import.meta.url));
if (!existsSync(python)) throw new Error('Set up bot/.venv first (see bot/README.md)');
const host = '127.0.0.1';
const api = 'http://127.0.0.1:3105';
const token = randomBytes(32).toString('hex');
const children = new Set();
let stopping = false;

function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill();
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

function start(command, args, settings, cwd = root) {
  const child = spawn(command, args, {
    cwd, windowsHide: true, stdio: ['inherit', 'pipe', 'inherit'],
    env: { ...process.env, NODE_ENV: 'development', ...settings },
  });
  children.add(child);
  child.stdout.pipe(process.stdout, { end: false });
  child.on('error', error => { console.error(error.message); stop(1); });
  child.on('exit', code => { children.delete(child); stop(code ?? 1); });
  return child;
}

const server = start(process.execPath, ['server/src/index.js'], {
  HOST: host, PORT: '3105', SQLITE_PATH: ':memory:', CONNECT_BOT_TOKEN: token,
  PUBLIC_BASE_URL: 'http://127.0.0.1:5175', GOOGLE_CLIENT_ID: '', VAPID_PRIVATE_KEY: '',
});
server.stdout.once('data', () => {
  if (stopping) return;
  const bot = start(python, ['bot/service.py'], { CONNECT_SERVER_URL: api, CONNECT_BOT_TOKEN: token });
  bot.stdout.once('data', () => {
    if (stopping) return;
    start(process.execPath, ['node_modules/vite/bin/vite.js', '--host', host, '--port', '5175', '--bypass-lock'], {
      VITE_API_URL: api, VITE_SOCKET_URL: api, CONNECT_BOT_TOKEN: '',
    }, new URL('../client/', import.meta.url));
  });
});
