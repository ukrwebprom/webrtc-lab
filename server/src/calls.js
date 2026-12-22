import { testService } from './test-service.js';

// Call reservations are synchronous: even simultaneous requests cannot double-book a user.
export function registerCalls(io, users, missed, activeCalls = new Set(), recipient, push, statistics) {
  const calls = new Map();
  const tests = new Set();
  let testWindow = { until: 0, starts: 0 };
  let bot;
  const attempts = new Map();
  const sessions = new Map();
  const busy = new Map();
  const recent = new Map();
  const log = (event, callId, reason) => console.info(JSON.stringify({ event, callId, reason, at: Date.now() }));
  const visible = new Map();
  const byUser = new Map();
  function confirmDelivery(call) {
    const remaining = call.expiresAt - Date.now();
    if (call.phase !== 'ringing' || call.delivered || remaining <= 0) return;
    call.delivered = true;
    io.to(call.caller).emit('call:ringing', { callId: call.id, remaining });
  }
  function release(id) {
    busy.delete(id);
    activeCalls.delete(sessions.get(id));
  }
  function route(call) {
    if (call.phase !== 'ringing' || Date.now() >= call.expiresAt) return;
    const subscribed = push?.devices(call.calleeUserId) || [];
    const targets = [...users].filter(([id, user]) => sessions.has(id) &&
      (call.calleeUserId ? user.userId === call.calleeUserId : id === call.targetId));
    // Prefer a visible tab. Keep in-app delivery for devices without Web Push.
    targets.sort(([a], [b]) => Number(visible.get(b)) - Number(visible.get(a)));
    for (const [id] of targets) {
      const session = sessions.get(id);
      const canPush = subscribed.some(row => row.session_hash === session);
      if (call.offers.has(id) || call.foreground.has(session) || (!visible.get(id) && canPush)) continue;
      call.foreground.add(session);
      call.offers.add(id);
      busy.set(id, call.id);
      activeCalls.add(session);
      io.to(id).emit('call:incoming', { callId: call.id, peer: users.get(call.caller) });
      // A lost network may leave a seemingly foreground socket until heartbeat timeout.
      if (canPush) {
        setTimeout(() => {
          if (call.phase !== 'ringing' || !call.offers.has(id) || call.confirmed.has(id)) return;
          call.foreground.delete(session);
          push.sendCall(call, call.foreground).catch(() => log('push.failed', call.id));
        }, 2000).unref();
      }
    }
    if (subscribed.length) {
      push.sendCall(call, call.foreground).catch(() => log('push.failed', call.id));
    } else if (!targets.length) end(call, 'peer-disconnected');
  }
  function dismiss(call) {
    if (call.test) return;
    for (const [id, user] of users) {
      if (user.userId && user.userId === call.calleeUserId) io.to(id).emit('call:dismiss', { callId: call.id });
    }
  }

  function end(call, reason, outcome = reason) {
    if (call.phase === 'ended') return;
    statistics?.call('end', call, outcome);
    clearTimeout(call.timer);
    calls.delete(call.id);
    log('call.end', call.id, reason);
    const unanswered = call.phase === 'ringing';
    call.phase = 'ended';
    dismiss(call);
    if (call.test) {
      tests.delete(call);
      bot?.emit('call:ended', { callId: call.id, reason });
      call.offers.clear();
    } else if (unanswered && reason !== 'declined') {
      missed?.record(call.id, call.callerUserId, call.calleeUserId, call.createdAt);
    }
    byUser.delete(call.callerUserId);
    if (!call.test) byUser.delete(call.calleeUserId);
    for (const id of [call.caller, ...call.offers]) {
      release(id);
      io.to(id).emit('call:ended', { callId: call.id, reason });
    }
  }

  return (socket, service = false) => {
    if (service) bot = socket;
    sessions.set(socket.id, socket.data?.sessionHash || socket.id);
    const userId = users.get(socket.id)?.userId;
    visible.set(socket.id, socket.handshake?.auth?.visible !== false);
    const resume = () => {
      const call = byUser.get(userId);
      if (call?.calleeUserId && call.calleeUserId === userId) route(call);
    };
    socket.on('call:visibility', (value, accepting) => {
      visible.set(socket.id, value === true);
      const call = byUser.get(userId);
      if (!value && !accepting && call?.phase === 'ringing' && call.offers.has(socket.id) &&
          (push?.devices(userId).some(row => row.session_hash === sessions.get(socket.id)) ||
           [...sessions].some(([id, session]) => session === sessions.get(socket.id) && visible.get(id)))) {
        call.offers.delete(socket.id);
        call.foreground.delete(sessions.get(socket.id));
        call.confirmed.delete(socket.id);
        release(socket.id);
        socket.emit('call:withdraw', { callId: call.id });
      }
      resume();
    });
    if (!service) resume();
    const on = (event, handler) => socket.on(event, (payload) => {
      if (payload && typeof payload === 'object') handler(payload);
    });
    const ownCall = (callId) => {
      const call = calls.get(callId);
      if (service) return socket === bot && call?.test ? call : null;
      return call && busy.get(socket.id) === callId ? call : null;
    };
    if (!service) socket.on('call:check', (data, reply) => {
      if (typeof reply !== 'function') return;
      const call = ownCall(data?.callId);
      const remaining = call?.offers.has(socket.id) && call.phase === 'ringing'
        ? Math.max(0, call.expiresAt - Date.now()) : 0;
      if (remaining) {
        call.confirmed.add(socket.id);
        call.foreground.add(sessions.get(socket.id));
        confirmDelivery(call);
      }
      reply(remaining);
    });
    function reserve(call) {
      calls.set(call.id, call);
      busy.set(socket.id, call.id);
      if (call.callerUserId) byUser.set(call.callerUserId, call);
      if (call.calleeUserId) byUser.set(call.calleeUserId, call);
      activeCalls.add(sessions.get(socket.id));
      call.timer = setTimeout(() => end(call, 'timeout'), 30000);
      log('call.ringing', call.id);
    }
    if (!service) on('call:start', ({ callId, targetId, targetUserId, targetConnectId }) => {
      if (typeof callId !== 'string' || !callId || callId.length > 100) return;
      const reject = (reason) => socket.emit('call:ended', { callId, reason });
      if (busy.get(socket.id) === callId) return;
      if (busy.has(socket.id)) return reject('busy');
      const callerUserId = users.get(socket.id)?.userId;
      const now = Date.now();
      for (const [id, entry] of attempts) if (entry.until <= now) attempts.delete(id);
      const entry = attempts.get(callerUserId) || { count: 0, until: now + 60000 };
      attempts.set(callerUserId, entry);
      if (++entry.count > 12) return reject('limited');
      for (const [id, until] of recent) if (until <= now) recent.delete(id);
      if (calls.has(callId) || recent.has(callId)) return reject('unavailable');
      recent.set(callId, now + 120000);
      log('call.start', callId);
      const caller = users.get(socket.id);
      if (caller?.type === 'guest' && !socket.data.user.named) return reject('name');
      if (targetConnectId !== undefined) {
        const target = recipient(targetConnectId);
        if (target === testService) {
          if (byUser.has(callerUserId) || activeCalls.has(sessions.get(socket.id))) return reject('busy');
          entry.tests = (entry.tests || 0) + 1;
          if (entry.tests > 3) return reject('limited');
          const call = { id: callId, test: true, caller: socket.id, callerUserId, createdAt: now,
            phase: 'ringing', expiresAt: now + 30000, offers: new Set(), signalCount: 0 };
          statistics?.call('start', call);
          if (!bot) return reject('unavailable');
          if (tests.size >= 4) return reject('busy');
          if (testWindow.until <= now) testWindow = { until: now + 60000, starts: 0 };
          if (++testWindow.starts > 24) return reject('limited');
          reserve(call);
          tests.add(call);
          call.offers.add(bot.id);
          bot.emit('call:incoming', { callId });
          // The service accepts immediately, without the browser's call:check.
          confirmDelivery(call);
          return;
        }
        if (!target || target.id === callerUserId) return reject('invalid');
        targetUserId = target.id;
      }
      if (targetUserId !== undefined) {
        if (!missed?.userExists(targetUserId) || targetUserId === callerUserId) return reject('unavailable');
        targetId = [...users].find(([, user]) => user.userId === targetUserId)?.[0];
        if (!targetId && !push?.devices(targetUserId).length) {
          statistics?.call('missed', { createdAt: now });
          missed.record(callId, callerUserId, targetUserId);
          return reject('unavailable');
        }
      }
      if (targetId === socket.id || (!targetUserId && !users.has(targetId))) return reject('unavailable');
      const calleeUserId = targetUserId ?? users.get(targetId)?.userId;
      if (users.get(targetId)?.type === 'guest' && !recipient(users.get(targetId).connectId)) return reject('invalid');
      if (callerUserId && callerUserId === calleeUserId) return reject('unavailable');
      if (byUser.has(callerUserId) || activeCalls.has(sessions.get(socket.id))) return reject('busy');
      if (byUser.has(calleeUserId) || busy.has(targetId) || activeCalls.has(sessions.get(targetId))) {
        statistics?.call('missed', { createdAt: now });
        missed?.record(callId, callerUserId, calleeUserId);
        return reject('busy');
      }
      const call = { id: callId, caller: socket.id, targetId, offers: new Set(), confirmed: new Set(),
        onPushClaim: confirmDelivery,
        foreground: new Set(), name: caller.name, phase: 'ringing', callerUserId, calleeUserId, createdAt: now, expiresAt: now + 30000 };
      reserve(call);
      statistics?.call('start', call);
      route(call);
    });
    function selectRecipient(callId) {
      const call = ownCall(callId);
      if (!call || !call.offers.has(socket.id) || call.phase !== 'ringing') return;
      if (Date.now() >= call.expiresAt) return end(call, 'timeout');
      call.phase = 'answering';
      io.to(call.caller).emit('call:answering', { callId });
      statistics?.call('accept', call);
      call.callee = socket.id;
      for (const id of call.offers) {
        if (id === socket.id) continue;
        release(id);
        call.offers.delete(id);
        io.to(id).emit('call:ended', { callId, reason: 'elsewhere' });
      }
      dismiss(call);
      log('call.answering', callId);
    }
    // Silence the other devices before the microphone permission prompt.
    on('call:answering', ({ callId }) => selectRecipient(callId));
    on('call:accept', ({ callId }) => {
      selectRecipient(callId);
      const call = ownCall(callId);
      if (!call || call.callee !== socket.id || call.phase !== 'answering') return;
      clearTimeout(call.timer);
      if (call.test) call.timer = setTimeout(() => end(call, 'timeout'), 90000);
      call.phase = 'accepted';
      log('call.accept', callId);
      io.to(call.caller).emit('call:accepted', { callId });
    });
    on('call:decline', ({ callId }) => {
      const call = ownCall(callId);
      if (call && call.offers.has(socket.id) && call.phase === 'ringing') end(call, 'declined');
    });
    on('call:audio-connected', ({ callId }) => {
      const call = ownCall(callId);
      if (call?.phase === 'answered' && (socket.id === call.caller || socket.id === call.callee)) {
        statistics?.call('connected', call);
      }
    });
    on('call:hangup', ({ callId, setupFailed }) => {
      const call = ownCall(callId);
      if (call) end(call, 'ended', setupFailed === true ? 'failed' : 'cancelled');
    });
    on('call:signal', ({ callId, description, candidate }) => {
      const call = ownCall(callId);
      if (!call || call.phase === 'ringing' || call.phase === 'answering') return;
      if (description) {
        if (typeof description.sdp !== 'string' || description.sdp.length > 100000) return;
        if (description.type === 'offer' && socket.id === call.caller && call.phase === 'accepted') {
          call.phase = 'offered';
        } else if (description.type === 'answer' && socket.id === call.callee && call.phase === 'offered') {
          call.phase = 'answered';
        } else return;
      } else if (!candidate || typeof candidate.candidate !== 'string' || candidate.candidate.length > 4096) return;
      const peerId = socket.id === call.caller ? call.callee : call.caller;
      if (call.test && !service) {
        if (++call.signalCount > 64) return end(call, 'limited');
        bot.emit('call:signal', { callId, description, candidate });
        return;
      }
      io.to(peerId).emit('call:signal', { callId, description, candidate });
    });
    socket.on('disconnect', () => {
      if (service) {
        bot = undefined;
        for (const test of tests) end(test, 'peer-disconnected');
      }
      const call = ownCall(busy.get(socket.id));
      visible.delete(socket.id);
      if (call?.phase === 'ringing' && call.offers.delete(socket.id)) {
        call.foreground.delete(sessions.get(socket.id));
        release(socket.id);
        sessions.delete(socket.id);
        route(call);
      } else {
        if (call) end(call, 'peer-disconnected', call.phase === 'ringing' ? 'cancelled' : 'failed');
        sessions.delete(socket.id);
      }
    });
  };
}
