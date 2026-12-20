import { timingSafeEqual } from 'node:crypto';

// Outside the 10000000..99999999 allocation range. Never a login or contact.
export const testService = Object.freeze({
  connect_id: '00000001', display_name: 'Connect Test Service', avatar_url: '',
});

export function displayName(name) {
  const normalized = name.normalize('NFKC').replace(/[\s\p{Cf}]/gu, '').toLowerCase();
  return normalized === 'connecttestservice' ? 'Connect user' : name;
}

export function attachTestService(io, token, register) {
  const service = io.of('/test-service');
  const secret = Buffer.from(token || '');
  service.use((socket, next) => {
    const supplied = socket.handshake.auth?.token;
    const bytes = Buffer.from(typeof supplied === 'string' ? supplied : '');
    if (secret.length < 32 || bytes.length !== secret.length || !timingSafeEqual(bytes, secret)) {
      return next(new Error('Unauthorized'));
    }
    next();
  });
  service.on('connection', socket => {
    if (service.sockets.size !== 1) return socket.disconnect(true);
    register(socket, true);
  });
}
