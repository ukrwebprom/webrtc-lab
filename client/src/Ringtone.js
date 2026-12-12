// One reusable audio element per call controller; never mixed with remote audio.
export class Ringtone {
  constructor(audio = new Audio('/sounds/ringtone.mp3'), events = document) {
    this.audio = audio;
    this.events = events;
    this.active = false;
    this.disposed = false;
    this.pending = null;
    audio.loop = true;
    audio.preload = 'auto';
    this.retry = () => { if (this.active) this.play(); };
    // Retry blocked playback inside a real user gesture, without changing UI.
    events.addEventListener('pointerup', this.retry);
    events.addEventListener('keydown', this.retry);
  }

  start() {
    if (this.disposed || this.active) return;
    this.active = true;
    this.play();
  }

  play() {
    if (this.pending || !this.active || this.disposed) return;
    const attempt = {};
    this.pending = attempt;
    try {
      Promise.resolve(this.audio.play()).then(() => {
        if (!this.active) this.reset();
      }, () => {
        // Autoplay denial, interrupted loading or a missing file must not break calls.
        // A later user gesture can retry while the incoming call still exists.
      }).finally(() => { if (this.pending === attempt) this.pending = null; });
    } catch { this.pending = null; }
  }

  reset() {
    this.audio.pause();
    this.audio.currentTime = 0;
  }

  stop() {
    this.active = false;
    this.pending = null;
    this.reset();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.events.removeEventListener('pointerup', this.retry);
    this.events.removeEventListener('keydown', this.retry);
    this.audio.removeAttribute('src');
    this.audio.load();
  }
}
