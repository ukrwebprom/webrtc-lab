import express from 'express';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { registerCalls } from './calls.js';

const app = express();
const server = createServer(app);
const io = new Server(server);
const port = process.env.PORT || 3002;
const host = process.env.HOST || '0.0.0.0';
const clientDist = fileURLToPath(new URL('../../client/dist/', import.meta.url));
if (process.env.NODE_ENV === 'production' && !existsSync(new URL('../../client/dist/index.html', import.meta.url))) {
  throw new Error('Client build is missing. Run: npm --prefix client run build');
}
const users = new Map();
const registerCallHandlers = registerCalls(io, users);

io.use((socket, next) => {
  const name = socket.handshake.auth?.name;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) {
    return next(new Error('Введите имя длиной от 1 до 40 символов.'));
  }
  socket.data.name = name.trim();
  next();
});

io.on('connection', (socket) => {
  users.set(socket.id, { id: socket.id, name: socket.data.name });
  io.emit('users:update', [...users.values()]);
  registerCallHandlers(socket);
  socket.on('disconnect', () => {
    users.delete(socket.id);
    io.emit('users:update', [...users.values()]);
  });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Absolute path also works when started by systemd or from another directory.
// Socket.IO handles /socket.io on this same HTTP server.
app.use(express.static(clientDist));

server.listen(port, host, () => {
  console.log(`WebRTC Lab server: http://localhost:${port}`);
});
