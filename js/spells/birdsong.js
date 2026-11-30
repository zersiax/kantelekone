// Spell: Birdsong. The birdsong.fm live stream on the ambience track (no cave reverb, not
// damped by Space). Offline, a synthesised forest plays instead: wind in the trees and
// birds on fixed perches (chaffinch, great tit, willow warbler, song thrush, finch, cuckoo).
import { makeImpulse } from './ir.js';

const STREAM = {
  url: 'https://a1.radio.co/s5c5da6a36/listen',
  gain: 1.6,
  timeoutMs: 10000, // fall back if it hasn't started by then
  retryMs: 4000, // reconnect delay after a drop
};
const LOOKAHEAD = 1.0; // seconds of song scheduled ahead

export class Birdsong {
  constructor(engine) {
    const c = (this.ctx = engine.ctx);
    this.enabled = false;
    this.level = 0.5;
    this.out = c.createGain();
    this.out.gain.value = 0;
    this.out.connect(engine.ambience);

    // birds sing into a little forest air
    this.birdBus = c.createGain();
    this.forest = c.createConvolver();
    this.forest.buffer = makeImpulse(c, { seconds: 2.2, rt60: 1.6, brightness: 0.6, darkenTime: 0.4, early: 6, seed: 3 });
    const forestWet = c.createGain();
    forestWet.gain.value = 0.45;
    this.birdBus.connect(this.out);
    this.birdBus.connect(this.forest).connect(forestWet).connect(this.out);

    this.audio = null; // <audio> element for the live stream, made on first cast
    this.streaming = false; // the stream is (being) connected
    this.attempts = 0;
    this.running = [];
    this.gusts = new Map();
    this.timer = null;
  }

  async enable() {
    if (this.enabled) return;
    this.enabled = true;
    clearTimeout(this.stopTimer);
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(this.level, t, 0.8);
    if (this.running.length || this.timer || this.streaming) return; // still fading out: just come back
    if ((await this.startStream()) !== false || !this.enabled) return;
    this.startForest();
  }

  disable() {
    this.enabled = false;
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setTargetAtTime(0, t, 0.6);
    clearTimeout(this.stopTimer);
    this.stopTimer = setTimeout(() => !this.enabled && this.stopAll(), 4000);
  }

  setLevel(v) {
    this.level = v;
    if (this.enabled) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1);
  }

  stopAll() {
    this.stopStream();
    clearInterval(this.timer);
    this.timer = null;
    for (const id of this.gusts.values()) clearTimeout(id);
    this.gusts.clear();
    for (const n of this.running) {
      try {
        n.stop();
      } catch {}
    }
    this.running = [];
  }

  // ------------------------------------------------------------------ live stream
  /**
   * Connect the birdsong.fm stream. Resolves true once it plays, false if it can't (use a
   * fallback), null if this attempt was superseded by a stop or a newer attempt (do nothing).
   */
  startStream() {
    const c = this.ctx;
    if (!this.audio) {
      const a = (this.audio = new Audio());
      a.crossOrigin = 'anonymous';
      a.preload = 'none';
      const trim = c.createGain();
      trim.gain.value = STREAM.gain;
      c.createMediaElementSource(a).connect(trim).connect(this.out);
      const dropped = () => this.streamDropped();
      a.addEventListener('error', dropped);
      a.addEventListener('ended', dropped);
    }
    const a = this.audio;
    const attempt = ++this.attempts; // a newer attempt or a stop makes this one stale
    this.streaming = true;
    this.live = false;
    return new Promise((resolve) => {
      let timer;
      const done = (ok) => {
        clearTimeout(timer);
        a.removeEventListener('playing', onPlaying);
        a.removeEventListener('error', onError);
        if (attempt !== this.attempts) return resolve(null);
        if (ok) this.live = true;
        else {
          console.warn('Birdsong: the birdsong.fm stream is unavailable, using the fallback');
          this.stopStream();
        }
        resolve(ok);
      };
      const onPlaying = () => done(true);
      const onError = () => done(false);
      a.addEventListener('playing', onPlaying);
      a.addEventListener('error', onError);
      timer = setTimeout(() => done(false), STREAM.timeoutMs);
      a.src = STREAM.url;
      a.play().catch(() => done(false));
    });
  }

  /** The stream broke off mid-play (network): reconnect while the spell is still on. */
  streamDropped() {
    if (!this.live || !this.enabled) return;
    this.live = false;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(async () => {
      if (!this.enabled || !this.streaming) return;
      this.streaming = false;
      if ((await this.startStream()) === false && this.enabled && !this.running.length) this.startForest();
    }, STREAM.retryMs);
  }

  /** Close the connection. */
  stopStream() {
    this.attempts++;
    clearTimeout(this.retryTimer);
    this.streaming = false;
    this.live = false;
    const a = this.audio;
    if (!a) return;
    a.pause();
    a.removeAttribute('src');
    a.load();
  }

  // ------------------------------------------------------------------ synthesised forest
  startForest() {
    const c = this.ctx;
    // wind in the canopy: two independent pink-noise layers, gusting, left and right
    const noise = pinkNoise(c, 8);
    for (const pan of [-0.6, 0.6]) {
      const src = c.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 700;
      const leaves = c.createBiquadFilter();
      leaves.type = 'bandpass';
      leaves.frequency.value = 3500;
      leaves.Q.value = 0.6;
      const lg = c.createGain();
      lg.gain.value = 0.12;
      const g = c.createGain();
      g.gain.value = 0.04;
      const p = c.createStereoPanner();
      p.pan.value = pan;
      src.connect(lp).connect(g);
      src.connect(leaves).connect(lg).connect(g);
      g.connect(p).connect(this.out);
      src.start(c.currentTime, Math.random() * 6); // different place in the loop per side
      this.running.push(src);
      this.gust(g.gain, lp.frequency);
    }

    // the birds on their perches
    const now = c.currentTime;
    const cast = [
      ['chaffinch', -0.55, 1.0],
      ['chaffinch', 0.7, 2.2],
      ['greatTit', 0.35, 1.3],
      ['willowWarbler', -0.2, 1.6],
      ['thrush', 0.85, 1.9],
      ['twitter', -0.8, 1.2],
      ['cuckoo', -0.35, 5.0],
    ];
    this.birds = cast.map(([species, pan, dist], k) => {
      const p = c.createStereoPanner();
      p.pan.value = pan;
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 14000 / dist; // air absorbs the highs of far birds
      const g = c.createGain();
      g.gain.value = 1 / dist;
      p.connect(lp).connect(g).connect(this.birdBus);
      return { species, input: p, pitch: 0.94 + Math.random() * 0.12, next: now + 0.5 + k * 0.9 + Math.random() * 3 };
    });
    this.timer = setInterval(() => this.tick(), 250);
    this.tick();
  }

  gust(gain, freq) {
    const t = this.ctx.currentTime;
    const dur = 2 + Math.random() * 5;
    gain.setValueAtTime(gain.value, t);
    freq.setValueAtTime(freq.value, t);
    gain.linearRampToValueAtTime(0.015 + Math.random() * 0.05, t + dur);
    freq.linearRampToValueAtTime(400 + Math.random() * 900, t + dur);
    this.gusts.set(gain, setTimeout(() => this.timer && this.gust(gain, freq), dur * 1000));
  }

  tick() {
    const now = this.ctx.currentTime;
    for (const b of this.birds) {
      while (b.next < now + LOOKAHEAD) {
        if (b.next < now) b.next = now + 0.05;
        const len = SONGS[b.species](this, b, b.next);
        b.next += len + rest(b.species);
      }
    }
  }

  /**
   * One sung note: a sine whose pitch follows `path` ([[0..1 time, Hz], ...]),
   * with an optional trill (frequency modulation) and a touch of second harmonic.
   */
  note(bird, t, dur, path, { amp = 0.25, trill = 0, trillRate = 0, harm = 0.12, attack = 0.006 } = {}) {
    const c = this.ctx;
    const o = c.createOscillator();
    const f = o.frequency;
    f.setValueAtTime(path[0][1] * bird.pitch, t);
    for (let k = 1; k < path.length; k++) f.exponentialRampToValueAtTime(path[k][1] * bird.pitch, t + path[k][0] * dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(amp, t + Math.min(attack, dur * 0.3));
    g.gain.setTargetAtTime(0, t + dur * 0.65, dur * 0.12);
    o.connect(g).connect(bird.input);
    const nodes = [o];
    if (trill) {
      const lfo = c.createOscillator();
      lfo.frequency.value = trillRate;
      const depth = c.createGain();
      depth.gain.value = trill * path[0][1] * bird.pitch;
      lfo.connect(depth).connect(f);
      nodes.push(lfo);
    }
    if (harm) {
      const o2 = c.createOscillator();
      const f2 = o2.frequency;
      f2.setValueAtTime(path[0][1] * bird.pitch * 2, t);
      for (let k = 1; k < path.length; k++) f2.exponentialRampToValueAtTime(path[k][1] * bird.pitch * 2, t + path[k][0] * dur);
      const g2 = c.createGain();
      g2.gain.value = harm;
      o2.connect(g2).connect(g);
      nodes.push(o2);
    }
    for (const n of nodes) {
      n.start(t);
      n.stop(t + dur + 0.08);
    }
    o.onended = () => g.disconnect();
  }
}

// ---------------------------------------------------------------- species
const r = (a, b) => a + Math.random() * (b - a);

const SONGS = {
  // accelerating, descending rattle ending in a flourish
  chaffinch(s, b, t) {
    let x = t;
    const n = Math.floor(r(9, 13));
    for (let k = 0; k < n; k++) {
      const hi = 6200 - k * 170;
      s.note(b, x, 0.05, [[0, hi], [1, hi * 0.72]], { amp: 0.16 + k * 0.01 });
      x += 0.13 - (k / n) * 0.07;
    }
    s.note(b, x + 0.04, 0.12, [[0, 3600], [0.4, 5400], [1, 4200]], { amp: 0.26 });
    s.note(b, x + 0.2, 0.22, [[0, 5200], [0.3, 6000], [1, 2600]], { amp: 0.28 });
    return x + 0.45 - t;
  },
  // "ti-tyy, ti-tyy, ti-tyy"
  greatTit(s, b, t) {
    const reps = Math.floor(r(3, 6));
    let x = t;
    for (let k = 0; k < reps; k++) {
      s.note(b, x, 0.07, [[0, 7000], [1, 6500]], { amp: 0.16 });
      s.note(b, x + 0.12, 0.14, [[0, 4500], [1, 4250]], { amp: 0.22 });
      x += 0.4;
    }
    return x - t;
  },
  // soft cascade that slides gently down the scale
  willowWarbler(s, b, t) {
    const n = Math.floor(r(11, 16));
    let x = t;
    for (let k = 0; k < n; k++) {
      const f = 5600 - (k / n) * 2400 + r(-150, 150);
      const swell = Math.sin(Math.PI * Math.min(1, (k + 1) / n)) * 0.18 + 0.05;
      s.note(b, x, 0.09, [[0, f * 0.92], [0.35, f * 1.12], [1, f * 0.88]], { amp: swell, harm: 0.05 });
      x += 0.12;
    }
    return x - t;
  },
  // song thrush: a short motif, repeated two or three times, then another
  thrush(s, b, t) {
    let x = t;
    const phrases = Math.floor(r(2, 4));
    for (let p = 0; p < phrases; p++) {
      const motif = Array.from({ length: Math.floor(r(2, 5)) }, () => ({
        f: r(1900, 4300),
        bend: r(0.75, 1.35),
        dur: r(0.06, 0.16),
        trill: Math.random() < 0.3,
      }));
      const reps = Math.floor(r(2, 4));
      for (let k = 0; k < reps; k++) {
        for (const m of motif) {
          s.note(b, x, m.dur, [[0, m.f], [1, m.f * m.bend]], {
            amp: 0.2,
            harm: 0.2,
            trill: m.trill ? 0.06 : 0,
            trillRate: 38,
          });
          x += m.dur + 0.035;
        }
        x += 0.16;
      }
      x += r(0.5, 1.1);
    }
    return x - t;
  },
  // quick bright chirps
  twitter(s, b, t) {
    let x = t;
    const n = Math.floor(r(5, 11));
    for (let k = 0; k < n; k++) {
      const f = r(3200, 7200);
      const d = r(0.025, 0.06);
      s.note(b, x, d, [[0, f], [1, f * r(0.7, 1.4)]], { amp: r(0.08, 0.16), harm: 0.05 });
      x += d + r(0.03, 0.12);
    }
    return x - t;
  },
  // the distant cuckoo: hollow falling third, a few times over
  cuckoo(s, b, t) {
    const reps = Math.floor(r(3, 7));
    let x = t;
    for (let k = 0; k < reps; k++) {
      s.note(b, x, 0.2, [[0, 700], [1, 680]], { amp: 0.32, harm: 0.03, attack: 0.03 });
      s.note(b, x + 0.3, 0.36, [[0, 575], [1, 555]], { amp: 0.3, harm: 0.03, attack: 0.04 });
      x += 1.05;
    }
    return x - t;
  },
};

function rest(species) {
  return {
    chaffinch: r(5, 11),
    greatTit: r(4, 10),
    willowWarbler: r(5, 12),
    thrush: r(2, 5),
    twitter: r(3, 14),
    cuckoo: r(25, 60),
  }[species];
}

// ---------------------------------------------------------------- helpers
function pinkNoise(ctx, seconds) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  // crossfade the loop seam
  const x = Math.floor(ctx.sampleRate * 0.25);
  for (let i = 0; i < x; i++) {
    const a = i / x;
    d[i] = d[i] * a + d[n - x + i] * (1 - a);
  }
  return buf;
}
