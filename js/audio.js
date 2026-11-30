// Sample playback engine.
//   voice: BufferSource -> lowpass (brightness) -> gain -> strings bus
//   strings bus -> body tone (highpass + high shelf, per instrument size) -> [spells slot: fx.input -> fx.output] -> limiter -> master -> destination
//   ambience (separate track, e.g. Birdsong)                     ----> master
// fx.input -> fx.output is the dry path; effect spells (Cave Echo) add parallel wet paths.

const SEMI = Math.pow(2, 1 / 12);
const ENV_HOP = 512; // samples per envelope frame used for visual sync

export class AudioEngine {
  constructor() {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    const c = this.ctx;
    this.bus = c.createGain();
    this.bus.gain.value = 0.55;
    this.fx = { input: c.createGain(), output: c.createGain() };
    this.fx.input.connect(this.fx.output);
    this.limiter = c.createDynamicsCompressor();
    this.limiter.threshold.value = -8;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 12;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.15;
    this.master = c.createGain();
    // body tone (see setTone)
    this.toneHp = c.createBiquadFilter();
    this.toneHp.type = 'highpass';
    this.toneHp.frequency.value = 20;
    this.toneHp.Q.value = 0.6;
    this.toneShelf = c.createBiquadFilter();
    this.toneShelf.type = 'highshelf';
    this.toneShelf.frequency.value = 3200;
    this.toneShelf.gain.value = 0;
    this.bus.connect(this.toneHp).connect(this.toneShelf).connect(this.fx.input);
    this.fx.output.connect(this.limiter).connect(this.master).connect(c.destination);
    this.ambience = c.createGain();
    this.ambience.connect(this.master);

    this.samples = []; // per string: { natural: [Sample], levered: [Sample], last: {natural, levered} }
    this.voices = new Map(); // string index -> voice (a string only vibrates once at a time)
    this.ready = false;
  }

  async resume() {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  async load(baseUrl, onProgress) {
    const manifest = await (await fetch(`${baseUrl}/manifest.json`)).json();
    const jobs = [];
    for (const s of manifest.strings) {
      const slot = { natural: [], levered: [], last: { natural: -1, levered: -1 }, midi: s.midi };
      this.samples[s.index] = slot;
      s.naturals.forEach((f, r) => jobs.push({ slot: slot.natural, r, url: `${baseUrl}/${f}` }));
      s.levered.forEach((f, r) => jobs.push({ slot: slot.levered, r, url: `${baseUrl}/${f}` }));
    }
    // naturals first
    jobs.sort((a, b) => (a.url.includes('_lever_') ? 1 : 0) - (b.url.includes('_lever_') ? 1 : 0));
    let done = 0;
    const worker = async () => {
      while (jobs.length) {
        const j = jobs.shift();
        try {
          const res = await fetch(j.url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          j.slot[j.r] = analyse(await this.ctx.decodeAudioData(await res.arrayBuffer()));
        } catch (err) {
          // a missing or broken take just drops out of the round-robin
          console.warn(`Skipping sample ${j.url}: ${err.message}`);
        }
        onProgress?.(++done, done + jobs.length);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    for (const slot of this.samples) {
      slot.natural = slot.natural.filter(Boolean);
      slot.levered = slot.levered.filter(Boolean);
    }
    this.ready = true;
    return manifest;
  }

  /** Pick a round-robin take, never the same one twice in a row. */
  pickTake(slot, kind) {
    const list = slot[kind].filter(Boolean); // takes still loading (or missing) are skipped
    if (list.length <= 1) return list[0];
    let r;
    do r = Math.floor(Math.random() * list.length); while (r === slot.last[kind]);
    slot.last[kind] = r;
    return list[r];
  }

  /** 'concert' (flat) or 'small' (thin body, bright ring). */
  setTone(kind) {
    const t = this.ctx.currentTime;
    const small = kind === 'small';
    this.toneHp.frequency.setTargetAtTime(small ? 170 : 20, t, 0.05);
    this.toneShelf.gain.setTargetAtTime(small ? 4 : 0, t, 0.05);
  }

  pluck({ index, velocity, position, lever, sample, delay = 0 }) {
    // `index` is the string being played (its voice); `sample` says which recording sounds it
    const slot = this.samples[sample?.index ?? index];
    if (sample) lever = sample.lever;
    if (!slot || !slot.natural.length) return;
    const c = this.ctx;
    const t = c.currentTime + delay;
    this.release(index, t, 0.012); // re-plucking a ringing string stops its old vibration

    const kind = lever && slot.levered.length ? 'levered' : 'natural';
    const take = this.pickTake(slot, kind);
    if (!take) return;
    const src = c.createBufferSource();
    src.buffer = take.buffer;
    // if levered samples are not loaded yet, bend the natural one up
    const rate = lever && kind === 'natural' ? SEMI : 1;
    src.playbackRate.value = rate;

    // brightness: harder plucks and plucks near the string ends sound brighter
    const posBright = 1 - Math.sin(Math.PI * Math.min(1, Math.max(0, position)));
    const b = Math.min(1, 0.25 + 0.55 * velocity + 0.35 * posBright);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.4;
    lp.frequency.value = Math.min(20000, 900 + 19000 * b * b);

    const g = c.createGain();
    const amp = 0.08 + 0.92 * Math.pow(velocity, 1.5);
    g.gain.value = amp;
    src.connect(lp).connect(g).connect(this.bus);
    src.start(t, take.offset);

    const voice = { src, gain: g, amp, take, kind, start: t - take.offset, baseRate: rate, rate, index, stopped: false };
    src.onended = () => {
      if (this.voices.get(index) === voice) this.voices.delete(index);
      src.disconnect();
      g.disconnect();
    };
    this.voices.set(index, voice);
  }

  release(index, t = this.ctx.currentTime, tau = 0.06) {
    const v = this.voices.get(index);
    if (!v || v.stopped) return;
    v.stopped = true;
    v.stopAt = t;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setTargetAtTime(0, t, tau);
    v.src.stop(t + tau * 8);
    this.voices.delete(index);
  }

  dampAll() {
    for (const i of [...this.voices.keys()]) this.release(i);
  }

  /** Lever moved: ringing strings of that note name bend up (or down) a semitone. */
  bend(stringIndices, on) {
    const t = this.ctx.currentTime;
    for (const i of stringIndices) {
      const v = this.voices.get(i);
      if (!v) continue;
      const target = v.kind === 'levered' ? (on ? 1 : 1 / SEMI) : on ? SEMI : 1;
      v.src.playbackRate.cancelScheduledValues(t);
      v.src.playbackRate.setTargetAtTime(target, t, 0.012);
      // the blade touching the string costs a little energy
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setTargetAtTime(v.amp * 0.7, t, 0.02);
      v.amp *= 0.7;
      v.rate = target;
    }
  }

  /** Current vibration level 0..1 of a string, following the actual sample envelope. */
  level(index) {
    const v = this.voices.get(index);
    if (!v) return 0;
    const el = this.ctx.currentTime - v.start;
    if (el < 0) return 0;
    const env = v.take.env;
    const k = Math.floor((el * v.rate * v.take.buffer.sampleRate) / ENV_HOP);
    return k < env.length ? env[k] * v.amp : 0;
  }
}

/** Precompute start offset (skip encoder padding) and a normalised RMS envelope. */
function analyse(buffer) {
  const d = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  let first = 0;
  while (first < d.length && Math.abs(d[first]) < peak * 0.02) first++;
  const offsetSamples = Math.max(0, first - Math.round(buffer.sampleRate * 0.002));
  const n = Math.ceil(d.length / ENV_HOP);
  const env = new Float32Array(n);
  let max = 1e-9;
  for (let k = 0; k < n; k++) {
    let s = 0;
    const a = k * ENV_HOP;
    const b = Math.min(d.length, a + ENV_HOP);
    for (let i = a; i < b; i++) s += d[i] * d[i];
    env[k] = Math.sqrt(s / (b - a));
    if (k * ENV_HOP < buffer.sampleRate) max = Math.max(max, env[k]);
  }
  for (let k = 0; k < n; k++) env[k] = Math.min(1, env[k] / max);
  return { buffer, offset: offsetSamples / buffer.sampleRate, env };
}
