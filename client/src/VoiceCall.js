const reasons = {
  name: 'Enter your name before calling.',
  limited: 'Too many calls. Try again in a minute.',
  invalid: 'Invalid Connect ID or the invitation has expired.',
  busy: 'This user is already on a call.',
  unavailable: 'This user is unavailable.',
  declined: 'Call declined.',
  timeout: 'The call timed out.',
  ended: 'Call ended.',
  'peer-disconnected': 'The other person disconnected.',
};

export const idleCall = { status: 'Disconnected', peer: null, busy: false, incoming: false, muted: false, startedAt: null, message: '', playbackBlocked: false };
export const isIncomingCall = (state) => Boolean(state.peer && state.busy && state.incoming && state.status === 'Calling');

let latestAudio;
export function audioDiagnostics() {
  return latestAudio ? { ...latestAudio } : undefined;
}

async function reportAudio(call, connected, socket) {
  if (call.reported || !call.setupAt) return;
  call.reported = true;
  const pc = call.pc;
  const result = { callId: call.id, connected, elapsedMs: Date.now() - call.setupAt,
    iceState: pc?.iceConnectionState ?? 'not-started' };
  // Keep only the last anonymous summary in this tab, never the call ID or raw ICE stats.
  const summary = { connected, elapsedMs: Math.max(0, result.elapsedMs), iceState: result.iceState,
    localType: 'unknown', remoteType: 'unknown' };
  latestAudio = summary;
  if (connected) {
    if (socket.connected) socket.emit('call:audio-connected', { callId: call.id });
    try {
      const stats = await pc.getStats();
      const entries = [...stats.values()];
      const transport = entries.find(item => item.type === 'transport' && item.selectedCandidatePairId);
      const pair = stats.get(transport?.selectedCandidatePairId) ||
        entries.find(item => item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded');
      result.localType = stats.get(pair?.localCandidateId)?.candidateType ?? 'unknown';
      result.remoteType = stats.get(pair?.remoteCandidateId)?.candidateType ?? 'unknown';
      const types = ['host', 'srflx', 'prflx', 'relay'];
      if (types.includes(result.localType)) summary.localType = result.localType;
      if (types.includes(result.remoteType)) summary.remoteType = result.remoteType;
    } catch { /* Some browsers do not expose the selected pair. */ }
  }
  console.info('webrtc.audio', result);
}

// One controller per Socket.IO connection, independent of React renders.
export class VoiceCall {
  constructor(socket, audio, onChange, ringtone = null, ringback = null) {
    this.socket = socket;
    this.audio = audio;
    this.onChange = onChange;
    this.ringtone = ringtone;
    this.ringback = ringback;
    this.state = { ...idleCall };
    this.current = null;
    this.seen = new Set();
    this.checking = null;
    this.handlers = {
      'call:incoming': ({ callId, peer }) => {
        if (!socket.connected || this.seen.has(callId)) return;
        this.seen.add(callId);
        if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value);
        if (this.current) {
          socket.emit('call:decline', { callId });
          return;
        }
        this.checking = callId;
        const started = Date.now();
        socket.timeout(5000).emit('call:check', { callId }, (error, remaining) => {
          if (this.checking !== callId) return;
          this.checking = null;
          const ms = remaining - Math.max(0, Date.now() - started);
          if (error || !socket.connected || this.current || !(ms > 0)) {
            console.info('call.ignore', callId);
            return;
          }
          console.info('call.ringtone.start', callId);
          this.begin(callId, peer, true, ms);
        });
      },
      'call:ringing': ({ callId, remaining }) => {
        const call = this.current;
        if (!socket.connected || !call || call.id !== callId || call.incoming || call.accepted ||
            call.ringbackClosed || call.ringbackTimer || !Number.isFinite(remaining)) return;
        const now = Date.now();
        const until = Math.min(call.expiresAt, now + remaining);
        if (until <= now) return;
        this.ringback?.start(until);
        call.ringbackTimer = setTimeout(() => this.stopRingback(call), until - now);
      },
      'call:answering': ({ callId }) => {
        const call = this.current;
        if (call?.id === callId && !call.incoming) this.stopRingback(call);
      },
      'call:accepted': ({ callId }) => {
        const call = this.current;
        if (call?.id === callId && !call.incoming && !call.accepted) {
          this.stopRingback(call);
          call.accepted = true;
          call.setupAt = Date.now();
          this.update({ status: 'Connecting' });
          this.deadline(call, 45000);
          this.offer(call).catch((error) => this.fail(call, error));
        }
      },
      'call:signal': (data) => {
        const call = this.current;
        if (call?.id !== data.callId) return;
        // Serialize SDP and ICE operations; early candidates wait for remote SDP.
        call.signals = call.signals.then(() => this.signal(call, data))
          .catch((error) => this.fail(call, error));
      },
      'call:withdraw': ({ callId }) => {
        this.seen.delete(callId);
        if (this.checking === callId) this.checking = null;
        if (this.current?.id === callId) this.finish('', false);
      },
      'call:ended': ({ callId, reason }) => {
        if (this.checking === callId) this.checking = null;
        if (this.current?.id === callId) this.finish(reason === 'elsewhere' ? '' : reasons[reason] || reasons.ended, false);
      },
      disconnect: () => {
        this.checking = null;
        this.finish('Lost connection to the server.', false);
      },
    };
    for (const [event, handler] of Object.entries(this.handlers)) socket.on(event, handler);
  }

  update(patch) {
    this.state = { ...this.state, ...patch };
    if (isIncomingCall(this.state)) this.ringtone?.start(this.current.expiresAt);
    else this.ringtone?.stop();
    this.onChange(this.state);
  }

  begin(id, peer, incoming, timeout = 35000) {
    const call = { id, peer, incoming, expiresAt: Date.now() + timeout, candidates: [], signals: Promise.resolve() };
    this.current = call;
    this.update({ ...idleCall, peer, incoming, busy: true, status: 'Calling' });
    this.deadline(call, timeout);
    return call;
  }

  deadline(call, ms) {
    clearTimeout(call.timer);
    call.timer = setTimeout(() => {
      if (this.current === call) this.finish('The connection timed out before the call could start.');
    }, ms);
  }

  start(peer) {
    if (this.current || !this.socket.connected) return;
    if (!globalThis.crypto?.randomUUID || !navigator.mediaDevices?.getUserMedia) {
      this.update({ ...idleCall, peer, message: 'Microphone access requires HTTPS or localhost and a browser that supports WebRTC.' });
      return;
    }
    const call = this.begin(crypto.randomUUID(), peer, false);
    this.socket.emit('call:start', { callId: call.id, targetId: peer.id, targetUserId: peer.userId, targetConnectId: peer.directId });
  }

  async accept() {
    const call = this.current;
    if (!call?.incoming || call.accepted) return;
    call.accepted = true;
    call.setupAt = Date.now();
    console.info('call.accept', call.id);
    this.socket.emit('call:answering', { callId: call.id });
    this.update({ status: 'Connecting', incoming: false });
    this.deadline(call, 45000);
    try {
      if (!await this.prepare(call)) return;
      this.socket.emit('call:accept', { callId: call.id });
    } catch (error) { this.fail(call, error); }
  }

  decline() {
    if (!this.current) return;
    this.socket.emit('call:decline', { callId: this.current.id });
    this.finish('Call declined.', false);
  }

  async prepare(call) {
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      throw new Error('Microphone access requires HTTPS or localhost and a browser that supports WebRTC.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    // A user may hang up while the permission prompt is still open.
    if (this.current !== call) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    call.stream = stream;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    call.pc = pc;
    pc.oniceconnectionstatechange = () => console.info('webrtc.ice', call.id, pc.iceConnectionState);
    stream.getTracks().forEach((track) => {
      pc.addTrack(track, stream);
      track.onended = () => {
        if (this.current === call) this.finish('Microphone disconnected.');
      };
    });
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && this.current === call) {
        this.socket.emit('call:signal', { callId: call.id, candidate: candidate.toJSON() });
      }
    };
    pc.ontrack = ({ streams, track }) => {
      if (this.current !== call) return;
      this.audio.srcObject = streams[0] || new MediaStream([track]);
      this.play();
    };
    pc.onconnectionstatechange = () => {
      if (this.current !== call) return;
      if (pc.connectionState === 'connected') {
        reportAudio(call, true, this.socket);
        clearTimeout(call.timer);
        clearTimeout(call.disconnectTimer);
        this.update({ status: 'Connected', message: '', startedAt: this.state.startedAt || Date.now() });
      } else if (pc.connectionState === 'disconnected') {
        this.update({ status: 'Disconnected', message: 'Connection interrupted. Reconnecting…' });
        clearTimeout(call.disconnectTimer);
        call.disconnectTimer = setTimeout(() => {
          if (this.current === call) this.finish('Lost connection to the other person.');
        }, 10000);
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.finish('Could not establish or maintain the audio connection.');
      }
    };
    return true;
  }

  async offer(call) {
    if (!await this.prepare(call)) return;
    const offer = await call.pc.createOffer();
    if (this.current !== call) return;
    await call.pc.setLocalDescription(offer);
    if (this.current === call) this.socket.emit('call:signal', { callId: call.id, description: call.pc.localDescription.toJSON() });
  }

  async signal(call, { description, candidate }) {
    if (this.current !== call) return;
    if (candidate) {
      if (!call.pc?.remoteDescription) call.candidates.push(candidate);
      else await call.pc.addIceCandidate(candidate);
      return;
    }
    if (!description || !call.pc) return;
    await call.pc.setRemoteDescription(description);
    if (this.current !== call) return;
    for (const queued of call.candidates.splice(0)) {
      await call.pc.addIceCandidate(queued);
      if (this.current !== call) return;
    }
    if (description.type === 'offer') {
      const answer = await call.pc.createAnswer();
      if (this.current !== call) return;
      await call.pc.setLocalDescription(answer);
      if (this.current === call) this.socket.emit('call:signal', { callId: call.id, description: call.pc.localDescription.toJSON() });
    }
  }

  mute() {
    if (!this.current?.stream) return;
    const muted = !this.state.muted;
    this.current.stream.getAudioTracks().forEach((track) => { track.enabled = !muted; });
    this.update({ muted });
  }

  async play() {
    const call = this.current;
    try {
      await this.audio.play();
      if (this.current === call) this.update({ playbackBlocked: false });
    } catch {
      if (this.current === call && call) this.update({ playbackBlocked: true });
    }
  }

  fail(call, error) {
    if (this.current !== call) return;
    const message = error.name === 'NotAllowedError' ? 'Microphone access denied. Allow microphone access in your browser settings.'
      : error.name === 'NotFoundError' ? 'No microphone found.'
        : error.name === 'NotReadableError' ? 'The microphone is unavailable or in use by another app.'
          : error.message || 'Could not connect the call.';
    this.finish(message);
  }

  stopRingback(call) {
    if (call !== this.current || call.ringbackClosed) return;
    call.ringbackClosed = true;
    clearTimeout(call.ringbackTimer);
    this.ringback?.stop();
  }

  finish(message, notify = true) {
    this.ringtone?.stop();
    const call = this.current;
    if (!call) return;
    if (!call.incoming) this.stopRingback(call);
    console.info('call.finish', call.id);
    reportAudio(call, false);
    this.current = null;
    if (notify && this.socket.connected) this.socket.emit('call:hangup', {
      callId: call.id, setupFailed: Boolean(call.setupAt && !this.state.startedAt && message),
    });
    clearTimeout(call.timer);
    clearTimeout(call.disconnectTimer);
    if (call.pc) {
      call.pc.onicecandidate = null;
      call.pc.oniceconnectionstatechange = null;
      call.pc.ontrack = null;
      call.pc.onconnectionstatechange = null;
      call.pc.close();
    }
    call.stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
    this.audio.pause();
    this.audio.srcObject = null;
    this.update({ ...idleCall, peer: call.peer, message: message ?? 'Call ended.' });
  }

  dispose() {
    this.checking = null;
    this.finish();
    this.ringtone?.dispose();
    this.ringback?.dispose();
    for (const [event, handler] of Object.entries(this.handlers)) this.socket.off(event, handler);
  }
}
