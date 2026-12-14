// Call reservations are synchronous: even simultaneous requests cannot double-book a user.
export function registerCalls(io, users, missed, activeCalls = new Set(), recipient) {
  const calls = new Map();
  const attempts = new Map();
  const sessions = new Map();
  const busy = new Map();

  function end(call, reason) {
    clearTimeout(call.timer);
    calls.delete(call.id);
    if (call.phase === 'ringing' && reason !== 'declined') missed?.record(call.id, call.callerUserId, call.calleeUserId, call.createdAt);
    for (const id of [call.caller, call.callee]) {
      busy.delete(id);
      activeCalls.delete(sessions.get(id));
      io.to(id).emit('call:ended', { callId: call.id, reason });
    }
  }

  return (socket) => {
    sessions.set(socket.id, socket.data?.sessionHash || socket.id);
    const on = (event, handler) => socket.on(event, (payload) => {
      if (payload && typeof payload === 'object') handler(payload);
    });
    const ownCall = (callId) => {
      const call = calls.get(callId);
      return call && busy.get(socket.id) === callId ? call : null;
    };
    on('call:start', ({ callId, targetId, targetUserId, targetConnectId }) => {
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
      const caller = users.get(socket.id);
      if (caller?.type === 'guest' && !socket.data.user.named) return reject('name');
      if (targetConnectId !== undefined) {
        const target = recipient(targetConnectId);
        if (!target || target.id === callerUserId) return reject('invalid');
        targetUserId = target.id;
      }
      if (targetUserId !== undefined) {
        if (!missed?.userExists(targetUserId) || targetUserId === callerUserId) return reject('unavailable');
        targetId = [...users].find(([, user]) => user.userId === targetUserId)?.[0];
        if (!targetId) { missed.record(callId, callerUserId, targetUserId); return reject('unavailable'); }
      }
      if (calls.has(callId) || targetId === socket.id || !users.has(targetId)) return reject('unavailable');
      const calleeUserId = users.get(targetId)?.userId;
      if (users.get(targetId)?.type === 'guest' && !recipient(users.get(targetId).connectId)) return reject('invalid');
      if (callerUserId && callerUserId === calleeUserId) return reject('unavailable');
      if (activeCalls.has(sessions.get(socket.id))) return reject('busy');
      if (busy.has(targetId) || activeCalls.has(sessions.get(targetId))) { missed?.record(callId, callerUserId, calleeUserId); return reject('busy'); }
      const call = { id: callId, caller: socket.id, callee: targetId, phase: 'ringing', callerUserId, calleeUserId, createdAt: Date.now() };
      calls.set(callId, call);
      busy.set(socket.id, callId);
      busy.set(targetId, callId);
      activeCalls.add(sessions.get(call.caller));
      activeCalls.add(sessions.get(call.callee));
      call.timer = setTimeout(() => end(call, 'timeout'), 30000);
      io.to(targetId).emit('call:incoming', { callId, peer: users.get(socket.id) });
    });
    on('call:accept', ({ callId }) => {
      const call = ownCall(callId);
      if (!call || socket.id !== call.callee || call.phase !== 'ringing') return;
      clearTimeout(call.timer);
      call.phase = 'accepted';
      io.to(call.caller).emit('call:accepted', { callId });
    });
    on('call:decline', ({ callId }) => {
      const call = ownCall(callId);
      if (call && socket.id === call.callee && call.phase === 'ringing') end(call, 'declined');
    });
    on('call:hangup', ({ callId }) => {
      const call = ownCall(callId);
      if (call) end(call, 'ended');
    });
    on('call:signal', ({ callId, description, candidate }) => {
      const call = ownCall(callId);
      if (!call || call.phase === 'ringing') return;
      if (description) {
        if (typeof description.sdp !== 'string' || description.sdp.length > 100000) return;
        if (description.type === 'offer' && socket.id === call.caller && call.phase === 'accepted') {
          call.phase = 'offered';
        } else if (description.type === 'answer' && socket.id === call.callee && call.phase === 'offered') {
          call.phase = 'answered';
        } else return;
      } else if (!candidate || typeof candidate.candidate !== 'string' || candidate.candidate.length > 4096) return;
      const peerId = socket.id === call.caller ? call.callee : call.caller;
      io.to(peerId).emit('call:signal', { callId, description, candidate });
    });
    socket.on('disconnect', () => {
      const call = ownCall(busy.get(socket.id));
      if (call) end(call, 'peer-disconnected');
      sessions.delete(socket.id);
    });
  };
}
