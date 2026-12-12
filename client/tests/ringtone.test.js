import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ringtone } from '../src/Ringtone.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));
function setup(play) {
  const events = new EventTarget();
  const audio = { currentTime: 0, plays: 0, pauses: 0,
    play() { this.plays++; return play?.() || Promise.resolve(); },
    pause() { this.pauses++; }, removeAttribute(name) { this.removed = name; }, load() { this.loaded = true; } };
  return { audio, events, ringtone: new Ringtone(audio, events) };
}

test('ringtone loops once, retries autoplay denial on gesture and resets on stop', async () => {
  let blocked = true;
  const { ringtone, audio, events } = setup(() => blocked ? Promise.reject(new DOMException('Blocked', 'NotAllowedError')) : Promise.resolve());
  ringtone.start(); ringtone.start();
  await flush();
  assert.equal(audio.plays, 1);
  assert.equal(audio.loop, true);
  blocked = false;
  events.dispatchEvent(new Event('pointerup'));
  await flush();
  assert.equal(audio.plays, 2);
  audio.currentTime = 12;
  ringtone.stop();
  assert.equal(audio.currentTime, 0);
  events.dispatchEvent(new Event('keydown'));
  assert.equal(audio.plays, 2);
  ringtone.dispose();
  ringtone.start();
  events.dispatchEvent(new Event('pointerup'));
  assert.equal(audio.plays, 2);
  assert.equal(audio.removed, 'src');
  assert.equal(audio.loaded, true);
});

test('late play completion cannot restart a cancelled ringtone', async () => {
  let resolve;
  const { ringtone, audio } = setup(() => new Promise((done) => { resolve = done; }));
  ringtone.start();
  ringtone.stop();
  const pauses = audio.pauses;
  resolve();
  await flush();
  assert.ok(audio.pauses > pauses);
  assert.equal(audio.currentTime, 0);
  ringtone.dispose();
});
