import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { registerCalls } from './calls.js';
import { createAuth } from './auth.js';
import { createContacts } from './contacts.js';
import { createPresence } from './presence.js';
import { createMissedCalls } from './missed-calls.js';
import { createPush } from './push.js';

// Load the repository's local settings regardless of the launch directory.
// Existing environment variables take precedence; production uses systemd's EnvironmentFile.
const localEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (process.env.NODE_ENV !== 'production' && existsSync(localEnv)) process.loadEnvFile(localEnv);

const app = express();
const server = createServer(app);
const io = new Server(server);
const port = process.env.PORT || 3002;
const host = process.env.HOST || '0.0.0.0';
const clientDist = fileURLToPath(new URL('../../client/dist/', import.meta.url));
if (process.env.NODE_ENV === 'production' && !existsSync(new URL('../../client/dist/index.html', import.meta.url))) throw new Error('Client build is missing. Run: npm --prefix client run build');
const auth = createAuth({ dbPath: process.env.SQLITE_PATH || 'connect.sqlite', clientId: process.env.GOOGLE_CLIENT_ID, secure: process.env.NODE_ENV === 'production', testUserOwnerEmail: process.env.TEST_USER_OWNER_EMAIL });
const users = new Map();
const push = createPush({ auth, publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject: process.env.VAPID_SUBJECT });
const missed = createMissedCalls({ auth, io });
const registerCallHandlers = registerCalls(io, users, missed, auth.activeCalls);
const presence = createPresence(users, () => contacts.broadcast());
const contacts = createContacts({ auth, io, users, presence });
app.use(express.json({ limit: '24kb' }));
// Reject cross-origin state-changing requests; same-origin fetch supplies this header.
app.use(['/api/auth', '/api/contacts', '/api/missed-calls', '/api/push'], (req, res, next) => {
  if (req.method !== 'GET' && req.get('origin') !== `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`) return res.sendStatus(403);
  next();
});
const creations = new Map();
function cleanupGuests() {
  for (const [ip, window] of creations) if (window.until <= Date.now()) creations.delete(ip);
  for (const socket of io.sockets.sockets.values()) if (!auth.session(socket.request)) socket.disconnect(true);
  if (auth.cleanup()) {
    contacts.broadcast();
    for (const socket of io.sockets.sockets.values()) socket.emit('missed:update', missed.snapshot(socket.data.user.id));
  }
}
cleanupGuests();
setInterval(cleanupGuests, 60000).unref();
app.post('/api/auth/session', (req, res) => {
  res.set('Cache-Control', 'no-store');
  auth.bootstrap(req, res, () => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
    const ip = local && req.get('x-forwarded-for')?.split(',').pop().trim() || req.ip;
    const window = creations.get(ip) || { count: 0, until: Date.now() + 600000 };
    creations.set(ip, window);
    return ++window.count <= 30;
  });
});
app.post('/api/auth/name', (req, res) => {
  const current = auth.session(req);
  if (!current) return res.sendStatus(401);
  if (current.user.type !== 'guest') return res.sendStatus(403);
  const name = req.body?.name;
  if (typeof name !== 'string' || name.length > 60 || /[\x00-\x1f]/.test(name)) return res.sendStatus(400);
  const display = name.trim() || 'Guest';
  auth.db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(display, current.user.id);
  for (const peer of users.values()) if (peer.userId === current.user.id) peer.name = display;
  contacts.broadcast();
  auth.bootstrap(req, res);
});
app.use('/api/contacts', contacts.router);
app.use('/api/missed-calls', missed.router);
app.use('/api/push', push.router);
app.get('/api/auth/config', (req, res) => res.json({ clientId: process.env.GOOGLE_CLIENT_ID || '' }));
app.get('/api/auth/session', (req, res) => res.set('Cache-Control', 'no-store').json(auth.sessionView(auth.session(req))));
for (const [path, returning] of [['switch-test-user', false], ['return-to-account', true]]) {
  app.post(`/api/auth/${path}`, (req, res) => {
    const previous = auth.switchAccount(req, res, returning);
    if (previous) for (const socket of io.sockets.sockets.values()) {
      if (socket.data.sessionHash === previous.tokenHash) {
        socket.emit('session:changed');
        socket.disconnect(true);
      }
    }
  });
}
app.post('/api/auth/google', async (req, res) => {
  const old = await auth.login(req, res);
  if (old?.tokenHash) for (const socket of io.sockets.sockets.values()) {
    if (socket.data.sessionHash === old.tokenHash) socket.disconnect(true);
  }
});
app.post('/api/auth/logout', (req, res) => {
  const current = auth.logout(req, res);
  if (current) for (const socket of io.sockets.sockets.values()) if (socket.data.sessionHash === current.tokenHash) socket.disconnect(true);
});
io.use((socket, next) => {
  const current = auth.session(socket.request);
  if (!current) return next(new Error('Unauthorized'));
  socket.data.user = current.user;
  socket.data.sessionHash = current.tokenHash;
  socket.data.expiresAt = current.expiresAt;
  next();
});
io.on('connection', (socket) => {
  users.set(socket.id, { id: socket.id, userId: socket.data.user.id, name: socket.data.user.name, avatarUrl: socket.data.user.avatarUrl });
  socket.use((packet, next) => {
    if (!auth.session(socket.request)) { socket.disconnect(true); return; }
    next();
  });
  registerCallHandlers(socket);
  socket.emit('missed:update', missed.snapshot(socket.data.user.id));
  socket.on('disconnect', () => { users.delete(socket.id); presence.disconnect(socket.data.user.id); });
  presence.connect(socket.data.user.id);
});
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.get('/sw.js', (req, res) => res.set('Cache-Control', 'no-store').sendFile('sw.js', { root: clientDist }));
app.use(express.static(clientDist));
server.listen(port, host, () => console.log(`WebRTC Lab server: http://localhost:${port}`));
