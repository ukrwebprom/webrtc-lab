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
import { adminEmail, createStatistics } from './statistics.js';
import { createFeedback } from './feedback.js';
import { publicOrigin } from './public-url.js';
import { attachTestService, displayName, testService } from './test-service.js';

// Environment variables (including systemd's EnvironmentFile) take precedence.
const production = process.env.NODE_ENV === 'production';
const defaults = fileURLToPath(new URL(production ? '../../deploy/production.env' : '../../.env', import.meta.url));
if (existsSync(defaults)) process.loadEnvFile(defaults);
const publicBaseUrl = publicOrigin(process.env.PUBLIC_BASE_URL, production);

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
const lookup = auth.db.prepare(`SELECT id, connect_id, display_name, avatar_url FROM users
  WHERE connect_id = ? AND (google_id IS NULL OR google_id NOT GLOB 'guest:*' OR EXISTS
  (SELECT 1 FROM sessions WHERE user_id = users.id AND expires_at > ?))`);
function recipient(value) {
  const number = typeof value === 'string' ? value.replace(/\s/g, '') : '';
  if (number === testService.connect_id) return testService;
  return /^[1-9]\d{7}$/.test(number) && lookup.get(Number(number), Date.now());
}
const statistics = createStatistics(auth.db, users);
const registerCallHandlers = registerCalls(io, users, missed, auth.activeCalls, recipient, push, statistics);
attachTestService(io, process.env.CONNECT_BOT_TOKEN, registerCallHandlers);
const presence = createPresence(users, () => contacts.broadcast());
const contacts = createContacts({ auth, io, users, presence });
app.use(express.json({ limit: '24kb' }));
// Parser errors may include fragments of the request body. Never log those for credentials.
app.use(['/api/auth/reserve', '/api/auth/login', '/api/feedback', '/api/admin'], (error, req, res, next) => {
  if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
    return res.status(error.status).json({ error: 'Invalid request.' });
  }
  next(error);
});
// Reject cross-origin state-changing requests; same-origin fetch supplies this header.
app.use(['/api/auth', '/api/contacts', '/api/missed-calls', '/api/push', '/api/feedback', '/api/admin'], (req, res, next) => {
  if (req.method !== 'GET' && req.get('origin') !== `${req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}`) return res.sendStatus(403);
  next();
});
const creations = new Map();
const searches = new Map();
app.get('/api/call/:number', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const current = auth.session(req);
  if (!current) return res.sendStatus(401);
  const id = current.user.id;
  const entry = searches.get(id);
  if (!entry || entry.until <= Date.now()) searches.set(id, { count: 0, until: Date.now() + 60000 });
  if (++searches.get(id).count > 30) return res.sendStatus(429);
  const target = recipient(req.params.number);
  if (!target) return res.sendStatus(404);
  if (target.id === id) return res.sendStatus(409);
  res.json({ connectId: String(target.connect_id), name: target === testService ? target.display_name : displayName(target.display_name), avatarUrl: target.avatar_url });
});
function cleanupGuests() {
  for (const [id, entry] of searches) if (entry.until <= Date.now()) searches.delete(id);
  for (const [ip, window] of creations) if (window.until <= Date.now()) creations.delete(ip);
  for (const socket of io.sockets.sockets.values()) if (!auth.session(socket.request)) socket.disconnect(true);
  if (auth.cleanup()) {
    contacts.broadcast();
    for (const socket of io.sockets.sockets.values()) socket.emit('missed:update', missed.snapshot(socket.data.user.id));
  }
}
cleanupGuests();
setInterval(cleanupGuests, 60000).unref();
function sourceIp(req) {
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
  return local && req.get('x-forwarded-for')?.split(',').pop().trim() || req.ip;
}
app.post('/api/auth/session', (req, res) => {
  res.set('Cache-Control', 'no-store');
  auth.bootstrap(req, res, () => {
    const ip = sourceIp(req);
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
  auth.db.prepare('UPDATE sessions SET guest_named = ? WHERE token_hash = ?').run(name.trim() ? 1 : 0, current.tokenHash);
  auth.db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(display, current.user.id);
  for (const peer of users.values()) if (peer.userId === current.user.id) peer.name = displayName(display);
  contacts.broadcast();
  auth.bootstrap(req, res);
});
app.use('/api/contacts', contacts.router);
app.use('/api/missed-calls', missed.router);
app.use('/api/push', push.router);
const feedback = createFeedback(auth.db, sourceIp);
app.post('/api/feedback', feedback.submit);
const owner = auth.db.prepare(`SELECT 1 FROM users WHERE id=? AND lower(email)=?
  AND google_id IS NOT NULL AND google_id NOT GLOB 'guest:*' AND google_id NOT GLOB 'local:*'`);
app.use(['/admin', '/api/admin'], (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const current = auth.session(req);
  if (current?.emailVerified && !current.originalUserId && current.user.type === 'registered' &&
      owner.get(current.user.id, adminEmail)) return next();
  res.status(current ? 403 : 401);
  if (req.baseUrl === '/admin') {
    return res.send('<meta charset="utf-8"><p>Only the project owner can access this page. <a href="/">Sign in to Connect with Google</a> and return to this page.</p>');
  }
  res.json({ error: 'Access denied' });
});
app.get('/admin', (req, res) => res.sendFile('index.html', { root: clientDist }));
app.use('/api/admin/feedback', feedback.admin);
app.get('/api/admin/statistics', (req, res) => {
  const period = req.query.period ?? 'today';
  const data = typeof period === 'string' && statistics.snapshot(period);
  if (!data) return res.sendStatus(400);
  res.json({ ...data, newFeedback: feedback.unread() });
});
app.get('/api/auth/config', (req, res) => res.set('Cache-Control', 'no-store').json({
  clientId: process.env.GOOGLE_CLIENT_ID || '', publicBaseUrl,
}));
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
for (const action of ['reserve', 'login']) {
  app.post('/api/auth/' + action, async (req, res) => {
    const old = await auth.password(req, res, action === 'reserve', sourceIp(req));
    if (!old) return;
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.sessionHash === old.tokenHash) socket.disconnect(true);
    }
    if (action === 'reserve') contacts.broadcast();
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
  const { id, name, avatarUrl, type, connectId } = socket.data.user;
  users.set(socket.id, { id: socket.id, userId: id, name, avatarUrl, type, connectId });
  if (type === 'registered') statistics.activity([id]);
  socket.use((packet, next) => {
    const current = auth.session(socket.request);
    if (!current) { socket.disconnect(true); return; }
    socket.data.user = current.user;
    next();
  });
  registerCallHandlers(socket);
  socket.emit('missed:update', missed.snapshot(socket.data.user.id));
  socket.on('disconnect', () => { users.delete(socket.id); presence.disconnect(socket.data.user.id); });
  presence.connect(socket.data.user.id);
});
statistics.activity();
setInterval(() => statistics.activity(), 60000).unref();
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.get('/sw.js', (req, res) => res.set('Cache-Control', 'no-store').sendFile('sw.js', { root: clientDist }));
app.get(/^\/call(?:\/.*)?$/, (req, res) => res.sendFile('index.html', { root: clientDist }));
app.use(express.static(clientDist));
server.listen(port, host, () => console.log(`WebRTC Lab server: http://localhost:${port}`));
