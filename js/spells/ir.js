// Procedural stereo impulse responses: sparse early reflections + a diffuse noise tail
// whose high frequencies die away faster than the lows.

export function makeImpulse(ctx, { seconds, rt60, brightness = 0.85, darkenTime = 1.2, early = 14, seed = 1 }) {
  const sr = ctx.sampleRate;
  const n = Math.floor(sr * seconds);
  const buf = ctx.createBuffer(2, n, sr);
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      // one-pole lowpass whose cutoff falls over time; compensate part of the energy loss
      const a = 0.06 + (brightness - 0.06) * Math.exp(-t / darkenTime);
      lp += a * (rand() * 2 - 1 - lp);
      const env = Math.exp((-6.91 * t) / rt60) * Math.min(1, t / 0.015);
      d[i] = lp * env * Math.pow((2 - a) / a, 0.25);
    }
    // early reflections, decorrelated between the ears
    for (let k = 0; k < early; k++) {
      const t = 0.006 + rand() * 0.085;
      d[Math.floor(t * sr)] += (rand() < 0.5 ? -1 : 1) * (0.9 - t * 6) * (0.4 + rand() * 0.6);
    }
  }
  return buf;
}
