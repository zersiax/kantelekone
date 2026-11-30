// Song loading. A song becomes a flat, time-sorted list of events:
//   { time (seconds), midi, velocity (0..1), position (pluck point 0..1) }
//
// Two source formats:
//   *.json  hand-entered text notation, one line of tokens per voice
//   *.mid   a Standard MIDI File exported from notation software (MuseScore, Sibelius, …)

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export async function loadSong(url, arrangement) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  if (/\.midi?$/i.test(url)) {
    const events = parseMidiFile(new Uint8Array(await res.arrayBuffer()));
    return { events: arrangement ? arrange(events, arrangement) : events };
  }
  const song = await res.json();
  return { ...song, events: parseTextSong(song) };
}

// ------------------------------------------------------------------ text notation
/**
 * { bpm, transpose?, voices: [{ notes: "D5:1 E5 F5 | G5:2 r:1 D3+A3:2", velocity?, strum?, position? }] }
 * token  = pitch[+pitch…][:beats][@velocity] | r[:beats]
 * pitch  = letter, optional # or b, octave  (C4 = middle C)
 * beats  = quarter notes, fractions allowed (1/2, 0.5, 3/2); defaults to the previous duration
 * |      = bar line, ignored (just for readability)
 */
export function parseTextSong(song) {
  const spb = 60 / (song.bpm ?? 90);
  const events = [];
  for (const voice of song.voices ?? []) {
    events.push(...parseNotes(voice.notes, { ...voice, spb, transpose: song.transpose ?? 0 }).events);
  }
  return events.sort((a, b) => a.time - b.time);
}

/** Parse one voice of text notation. Returns its events and its length in beats. */
export function parseNotes(notes, { spb, transpose = 0, strum = 0.028, velocity = 0.7, position = 0.25 }) {
  const events = [];
  let beat = 0;
  let dur = 1;
  const text = Array.isArray(notes) ? notes.join(' ') : notes ?? '';
  for (const tok of text.split(/\s+/).filter((t) => t && t !== '|')) {
    const m = /^([^:@]+)(?::([\d./]+))?(?:@([\d.]+))?$/.exec(tok);
    if (!m) throw new Error(`Virheellinen merkintä "${tok}"`);
    if (m[2]) dur = fraction(m[2]);
    if (m[1] !== 'r') {
      const pitches = m[1].split('+').map((p) => pitchToMidi(p) + transpose).sort((a, b) => a - b);
      const vel = m[3] ? Number(m[3]) : velocity;
      pitches.forEach((midi, k) =>
        events.push({ time: beat * spb + k * strum, beat, beats: dur, midi, velocity: vel, position }),
      );
    }
    beat += dur;
  }
  return { events, beats: beat };
}

function fraction(s) {
  const [a, b] = s.split('/');
  return b ? Number(a) / Number(b) : Number(a);
}

function pitchToMidi(p) {
  const m = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(p);
  if (!m) throw new Error(`Virheellinen sävel "${p}"`);
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + LETTER_PC[m[1].toUpperCase()] + acc;
}

// ------------------------------------------------------------------ Standard MIDI File
export function parseMidiFile(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const str = (n) => String.fromCharCode(...bytes.subarray(p, p + n));
  if (str(4) !== 'MThd') throw new Error('Ei MIDI-tiedosto');
  const hlen = dv.getUint32(4);
  const ntracks = dv.getUint16(10);
  const division = dv.getUint16(12);
  if (division & 0x8000) throw new Error('SMPTE-ajastettuja MIDI-tiedostoja ei tueta');
  p = 8 + hlen;

  const notes = []; // { tick, midi, vel }
  const tempos = [{ tick: 0, uspq: 500000 }];
  for (let t = 0; t < ntracks && p < bytes.length; t++) {
    const id = str(4);
    const len = dv.getUint32(p + 4);
    p += 8;
    const end = p + len;
    if (id !== 'MTrk') {
      p = end;
      continue;
    }
    let tick = 0;
    let status = 0;
    const vlq = () => {
      let v = 0;
      let b;
      do {
        b = bytes[p++];
        v = (v << 7) | (b & 0x7f);
      } while (b & 0x80);
      return v;
    };
    while (p < end) {
      tick += vlq();
      let b = bytes[p];
      if (b & 0x80) {
        status = b;
        p++;
      } // else running status
      const type = status & 0xf0;
      if (status === 0xff) {
        const meta = bytes[p++];
        const l = vlq();
        if (meta === 0x51) tempos.push({ tick, uspq: (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2] });
        p += l;
      } else if (status === 0xf0 || status === 0xf7) {
        p += vlq();
      } else if (type === 0xc0 || type === 0xd0) {
        p += 1;
      } else {
        const d1 = bytes[p++];
        const d2 = bytes[p++];
        const ch = status & 0x0f;
        if (type === 0x90 && d2 > 0 && ch !== 9) notes.push({ tick, midi: d1, vel: d2 / 127, track: t, channel: ch }); // ch 10 = drums
      }
    }
    p = end;
  }
  // ticks -> seconds through the tempo map
  tempos.sort((a, b) => a.tick - b.tick);
  const toSec = (tick) => {
    let sec = 0;
    for (let k = 0; k < tempos.length; k++) {
      const t0 = tempos[k].tick;
      if (t0 >= tick) break;
      const t1 = k + 1 < tempos.length ? Math.min(tempos[k + 1].tick, tick) : tick;
      sec += ((t1 - t0) * tempos[k].uspq) / 1e6 / division; // zero-length segments add nothing
    }
    return sec;
  };
  return notes
    .map((n) => ({ time: toSec(n.tick), midi: n.midi, velocity: n.vel, position: 0.25, track: n.track, channel: n.channel }))
    .sort((a, b) => a.time - b.time || a.midi - b.midi);
}

// ------------------------------------------------------------------ arrangement
/**
 * Re-voice a MIDI file (often written for piano) for the kantele.
 *   parts: [{ track?, channel?, role: 'melody' | 'accompaniment' | 'drop', transpose?, velocity?, position? }]
 *          (first matching part wins; MIDI tracks and channels count from 0)
 *   accompaniment: { maxNotes, bassVelocity, bassBelow, strum, dedupe, belowMelody }
 */
export function arrange(events, { parts = [], accompaniment: a = {} }) {
  const melody = [];
  const acc = [];
  for (const e of events) {
    const p = parts.find((p) => (p.track == null || p.track === e.track) && (p.channel == null || p.channel === e.channel));
    if (!p || p.role === 'drop') continue;
    const x = { ...e, midi: e.midi + (p.transpose ?? 0), velocity: p.velocity ?? e.velocity, position: p.position ?? e.position };
    (p.role === 'melody' ? melody : acc).push(x);
  }
  melody.sort((x, y) => x.time - y.time);
  // the melody note sounding at time t (held until the next melody onset)
  const melodyAt = (t) => {
    let m = null;
    for (const n of melody) {
      if (n.time > t + 0.01) break;
      m = n.midi;
    }
    return m;
  };

  // accompaniment, one chord (notes starting together) at a time
  acc.sort((x, y) => x.time - y.time || x.midi - y.midi);
  const out = [...melody];
  for (let i = 0; i < acc.length; ) {
    let j = i;
    while (j < acc.length && acc[j].time - acc[i].time < 0.012) j++;
    let chord = acc.slice(i, j).sort((x, y) => x.midi - y.midi);
    i = j;
    const t = chord[0].time;
    const bass = chord[0];
    let upper = chord.slice(1);
    const top = melodyAt(t);
    if (a.belowMelody && top != null) upper = upper.filter((n) => n.midi < top - 1); // never above or on the tune
    if (a.dedupe) {
      const seen = new Set([bass.midi % 12]);
      upper = upper.filter((n) => !seen.has(n.midi % 12) && seen.add(n.midi % 12));
    }
    if (a.maxNotes != null) upper = upper.slice(0, a.maxNotes);
    const isBass = a.bassBelow == null || bass.midi < a.bassBelow;
    chord = [{ ...bass, velocity: isBass ? (a.bassVelocity ?? bass.velocity) : bass.velocity }, ...upper];
    chord.forEach((n, k) => out.push({ ...n, time: t + k * (a.strum ?? 0) }));
  }
  return out.sort((x, y) => x.time - y.time || x.midi - y.midi);
}
