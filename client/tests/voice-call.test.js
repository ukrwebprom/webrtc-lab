import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { VoiceCall, isIncomingCall } from '../src/VoiceCall.js';

class Socket extends EventEmitter {
  connected = true;
  timeout() { return { emit: (_event, _data, reply) => reply(null, 30000) }; }
  sent = [];
  emit(event, data) { this.sent.push({ event, data }); }
  receive(event, data) { super.emit(event, data); }
}

function setup(t, getUserMedia) {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const oldPeer = globalThis.RTCPeerConnection;
  const peers = [];
  const track = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    mediaDevices: { getUserMedia: getUserMedia || (async (constraints) => {
      assert.equal(constraints.video, false);
      assert.deepEqual(constraints.audio, { echoCancellation: true, noiseSuppression: true, autoGainControl: true });
      return stream;
    }) },
  } });
  globalThis.RTCPeerConnection = class {
    constructor() { peers.push(this); this.candidates = []; }
    addTrack() {}
    async setRemoteDescription(description) { this.remoteDescription = description; }
    async addIceCandidate(candidate) {
      assert.ok(this.remoteDescription, 'must install remote SDP before ICE');
      this.candidates.push(candidate);
    }
    async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
    async setLocalDescription(description) { this.localDescription = { toJSON: () => description }; }
    close() { this.closed = true; }
  };
  const socket = new Socket();
  const audio = { play: async () => {}, pause() {}, srcObject: null };
  const ringtone = { playing: false, starts: 0, start() { this.playing = true; this.starts++; }, stop() { this.playing = false; }, dispose() { this.disposed = true; } };
  const ringback = { ...ringtone };
  const voice = new VoiceCall(socket, audio, (state) => {
    assert.equal(ringtone.playing, isIncomingCall(state), 'dialog visibility and ringtone use the same incoming state');
  }, ringtone, ringback);
  t.after(() => {
    voice.dispose();
    Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    globalThis.RTCPeerConnection = oldPeer;
  });
  socket.receive('call:incoming', { callId: 'one', peer: { id: 'alice', name: 'Alice' } });
  return { socket, voice, stream, track, peers, audio, ringtone, ringback };
}

test('ringback requires delivery for the current outgoing call and stops before microphone access', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { voice, socket, ringback } = setup(t, () => new Promise(() => {}));
  const ringing = callId => socket.receive('call:ringing', { callId, remaining: 500 });
  ringing('one');
  assert.equal(ringback.starts, 0);
  voice.decline();
  let previous = 'one';
  for (const event of ['call:answering', 'call:accepted', 'timeout', 'cancel', 'call:ended', 'disconnect']) {
    voice.start({ id: 'bob' });
    const callId = voice.current.id;
    const count = ringback.starts;
    ringing(previous);
    assert.equal(ringback.playing, false);
    ringing(callId);
    ringing(callId);
    assert.equal(ringback.starts, count + 1);
    assert.equal(ringback.playing, true);
    if (event === 'timeout') t.mock.timers.tick(500);
    else if (event === 'cancel') voice.finish();
    else socket.receive(event, { callId, reason: 'declined' });
    assert.equal(ringback.playing, false);
    ringing(callId);
    assert.equal(ringback.starts, count + 1);
    voice.finish();
    previous = callId;
  }
  voice.dispose();
  assert.equal(ringback.disposed, true);
});

test('delayed and duplicate incoming events cannot restart the ringtone', t => {
  const { voice, socket, ringtone } = setup(t);
  socket.receive('call:incoming', { callId: 'one' });
  assert.equal(ringtone.starts, 1);
  voice.decline();
  let confirm;
  socket.timeout = () => ({ emit: (_, data, reply) => { confirm = reply; } });
  for (const event of ['disconnect', 'call:ended']) {
    socket.receive('call:incoming', { callId: event, peer: {} });
    socket.receive(event, { callId: event });
    confirm(null, 20000);
  }
  socket.receive('call:incoming', { callId: 'expired', peer: {} });
  confirm(null, 0);
  assert.equal(ringtone.starts, 1);
  assert.equal(voice.current, null);
});

test('early ICE is queued, drained after SDP and stale signals are ignored', async (t) => {
  const { socket, voice, peers, track } = setup(t);
  const candidate = { candidate: 'early', sdpMid: '0' };
  socket.receive('call:signal', { callId: 'one', candidate });
  await voice.current.signals;
  await voice.accept();
  assert.equal(peers[0].candidates.length, 0);
  socket.receive('call:signal', { callId: 'one', description: { type: 'offer', sdp: 'offer' } });
  await voice.current.signals;
  assert.deepEqual(peers[0].candidates, [candidate]);
  assert.ok(socket.sent.some(({ event, data }) => event === 'call:signal' && data.description?.type === 'answer'));
  voice.mute();
  assert.equal(track.enabled, false);
  voice.finish();
  socket.receive('call:signal', { callId: 'one', candidate });
  assert.equal(voice.state.status, 'Disconnected');
  assert.equal(track.stopped, true);
  assert.equal(peers[0].closed, true);
});

test('hangup during permission prompt stops the stream when it eventually arrives', async (t) => {
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  const { voice, stream, track, peers, socket, ringtone } = setup(t, () => pending);
  assert.equal(ringtone.playing, true);
  const accepting = voice.accept();
  assert.equal(ringtone.playing, false);
  voice.finish();
  resolve(stream);
  await accepting;
  assert.equal(track.stopped, true);
  assert.equal(peers.length, 0);
  assert.equal(socket.sent.some(({ event }) => event === 'call:accept'), false);
});

test('incoming ringtone stops on decline, cancellation, disconnect and disposal; outgoing calls never use it', (t) => {
  const { voice, socket, ringtone } = setup(t);
  socket.receive('call:incoming', { callId: 'duplicate', peer: { id: 'bob' } });
  assert.equal(ringtone.starts, 1);
  voice.decline();
  assert.equal(ringtone.playing, false);
  for (const event of ['call:ended', 'disconnect']) {
    socket.receive('call:incoming', { callId: event, peer: { id: 'alice' } });
    assert.equal(ringtone.playing, true);
    socket.receive(event, { callId: event, reason: 'ended' });
    assert.equal(ringtone.playing, false);
  }
  voice.start({ id: 'alice', name: 'Alice' });
  assert.equal(ringtone.playing, false);
  voice.finish();
  socket.receive('call:incoming', { callId: 'last', peer: { id: 'alice' } });
  voice.dispose();
  assert.equal(ringtone.playing, false);
  assert.equal(ringtone.disposed, true);
});

test('microphone denial releases call reservation and disconnect cleans resources', async (t) => {
  const { voice, socket } = setup(t, async () => { throw new DOMException('Denied', 'NotAllowedError'); });
  await voice.accept();
  assert.equal(voice.current, null);
  assert.match(voice.state.message, /Microphone access denied/);
  assert.ok(socket.sent.some(({ event }) => event === 'call:hangup'));
});
