// Plays a song on the instrument through instrument.playMidiNote, scheduled against the
// audio clock.

const LOOKAHEAD = 0.12; // seconds scheduled ahead of the audio clock
const LEAD_IN = 0.4;

export class SongPlayer extends EventTarget {
  constructor(instrument, engine) {
    super();
    this.inst = instrument;
    this.ctx = engine.ctx;
    this.timer = null;
    this.song = null;
  }

  get playing() {
    return this.timer !== null;
  }

  play(song) {
    this.stop();
    if (!song.events.length) throw new Error('Kappaleessa ei ole nuotteja');
    this.song = song;
    this.cursor = 0;
    this.t0 = this.ctx.currentTime + LEAD_IN;
    this.duration = song.events[song.events.length - 1].time + 3;
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
    this.dispatchEvent(new CustomEvent('start', { detail: song }));
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.dispatchEvent(new Event('stop'));
  }

  tick() {
    const now = this.ctx.currentTime;
    const ev = this.song.events;
    while (this.cursor < ev.length && this.t0 + ev[this.cursor].time < now + LOOKAHEAD) {
      const e = ev[this.cursor++];
      // a little human looseness in timing and touch
      const delay = Math.max(0, this.t0 + e.time - now + (Math.random() - 0.5) * 0.012);
      this.inst.playMidiNote(e.midi, e.velocity * (0.94 + Math.random() * 0.12), 'demo', {
        delay,
        position: e.position + (Math.random() - 0.5) * 0.1,
      });
    }
    this.dispatchEvent(new CustomEvent('progress', { detail: Math.min(1, (now - this.t0) / this.duration) }));
    if (now > this.t0 + this.duration) this.stop();
  }
}
