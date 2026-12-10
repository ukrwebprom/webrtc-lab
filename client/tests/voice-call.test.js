import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { VoiceCall } from '../src/VoiceCall.js';

class Socket extends EventEmitter {
  connected = true;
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
  const voice = new VoiceCall(socket, audio, () => {});
  t.after(() => {
    voice.dispose();
    Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    globalThis.RTCPeerConnection = oldPeer;
  });
  socket.receive('call:incoming', { callId: 'one', peer: { id: 'alice', name: 'Alice' } });
  return { socket, voice, stream, track, peers, audio };
}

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
  const { voice, stream, track, peers, socket } = setup(t, () => pending);
  const accepting = voice.accept();
  voice.finish();
  resolve(stream);
  await accepting;
  assert.equal(track.stopped, true);
  assert.equal(peers.length, 0);
  assert.equal(socket.sent.some(({ event }) => event === 'call:accept'), false);
});

test('microphone denial releases call reservation and disconnect cleans resources', async (t) => {
  const { voice, socket } = setup(t, async () => { throw new DOMException('Denied', 'NotAllowedError'); });
  await voice.accept();
  assert.equal(voice.current, null);
  assert.match(voice.state.message, /Доступ к микрофону запрещён/);
  assert.ok(socket.sent.some(({ event }) => event === 'call:hangup'));
});
