// Synthesised game sounds: shaman frame drum, failure "sad trombone", success shimmer.

export class GameSounds {
  constructor(engine) {
    this.engine = engine;
    this.ctx = engine.ctx;
    this.out = this.ctx.createGain();
    this.out.gain.value = 0.9;
    this.out.connect(engine.bus);
    this.noise = makeNoise(this.ctx, 1);
  }

  /** Noitarumpu: a deep skin thump with a little slap. accent = first beat of the bar. */
  drum(t, accent = false) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.frequency.setValueAtTime(accent ? 95 : 80, t);
    o.frequency.exponentialRampToValueAtTime(accent ? 44 : 52, t + 0.18);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(accent ? 0.9 : 0.55, t + 0.004);
    g.gain.setTargetAtTime(0, t + 0.02, accent ? 0.16 : 0.1);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 1);

    const n = c.createBufferSource();
    n.buffer = this.noise;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = accent ? 900 : 1300;
    bp.Q.value = 0.8;
    const ng = c.createGain();
    ng.gain.setValueAtTime(accent ? 0.35 : 0.2, t);
    ng.gain.setTargetAtTime(0, t + 0.005, 0.025);
    n.connect(bp).connect(ng).connect(this.out);
    n.start(t, Math.random() * 0.5);
    n.stop(t + 0.2);
  }

  /** Wah, wah, wah, waaaah. */
  sadTrombone(t = this.ctx.currentTime + 0.05) {
    const c = this.ctx;
    const notes = [
      [293.66, 0.38],
      [277.18, 0.38],
      [261.63, 0.38],
      [246.94, 1.5],
    ];
    let x = t;
    notes.forEach(([f, d], k) => {
      const last = k === notes.length - 1;
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 1.02, x);
      o.frequency.exponentialRampToValueAtTime(f, x + 0.06);
      if (last) {
        const lfo = c.createOscillator();
        lfo.frequency.value = 5.5;
        const depth = c.createGain();
        depth.gain.setValueAtTime(0, x);
        depth.gain.linearRampToValueAtTime(f * 0.03, x + 0.6);
        lfo.connect(depth).connect(o.frequency);
        lfo.start(x);
        lfo.stop(x + d + 0.1);
        o.frequency.linearRampToValueAtTime(f * 0.94, x + d);
      }
      // the "wah": a plunger mute is a lowpass that opens and closes
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 6;
      lp.frequency.setValueAtTime(300, x);
      lp.frequency.exponentialRampToValueAtTime(1800, x + 0.12);
      lp.frequency.exponentialRampToValueAtTime(last ? 700 : 400, x + d);
      const g = c.createGain();
      g.gain.setValueAtTime(0, x);
      g.gain.linearRampToValueAtTime(0.22, x + 0.04);
      g.gain.setValueAtTime(0.22, x + d - 0.08);
      g.gain.linearRampToValueAtTime(0, x + d);
      o.connect(lp).connect(g).connect(this.out);
      o.start(x);
      o.stop(x + d + 0.05);
      x += d + 0.04;
    });
    return x - t;
  }

  /** A rising, sparkling sweep for the moment the working takes hold. */
  shimmer(t = this.ctx.currentTime) {
    const c = this.ctx;
    const n = c.createBufferSource();
    n.buffer = this.noise;
    n.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 4;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(7000, t + 2.2);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.25, t + 1.6);
    g.gain.linearRampToValueAtTime(0, t + 2.6);
    n.connect(bp).connect(g).connect(this.out);
    n.start(t);
    n.stop(t + 2.7);
  }

  async playFile(url) {
    const buf = await this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.connect(this.out);
    s.start();
    return buf.duration;
  }
}

function makeNoise(ctx, seconds) {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
