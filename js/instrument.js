// The instrument model: strings, levers and pluck events. Input modules call it; audio and
// view listen to it.
import { DEFAULT_MODEL, SAMPLE_STRINGS, modelById } from './models.js';

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const PC_OF_LETTER = [0, 2, 4, 5, 7, 9, 11];
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

/** e.g. 70 -> "A♯4", or "B♭4" with flats (for keys like D minor). */
export function noteName(midi, flats = false) {
  return `${(flats ? FLAT_NAMES : NAMES)[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export class Instrument extends EventTarget {
  constructor(modelId = DEFAULT_MODEL) {
    super();
    this.levers = new Array(7).fill(false); // false = natural, true = raised a semitone
    this.build(modelById(modelId));
  }

  build(model) {
    this.model = model;
    this.levers.fill(false);
    this.strings = model.strings.map((midi, index) => ({
      index,
      midi,
      // levers act on note names; strings of a small kantele just have their fixed pitch
      letter: model.levers ? PC_OF_LETTER.indexOf(midi % 12) : -1,
      name: noteName(midi, model.flats),
    }));
  }

  /** Switch to another instrument (see models.js). Fires 'model'. */
  setModel(id) {
    const model = modelById(id);
    if (model === this.model) return;
    this.damp();
    this.build(model);
    this.dispatchEvent(new CustomEvent('model', { detail: { model } }));
  }

  get hasLevers() {
    return !!this.model.levers;
  }

  /** Which recorded sample plays string i right now: { index, lever } in the concert library. */
  sampleFor(i) {
    if (this.model.id === 'concert') return { index: i, lever: !!this.levers[this.strings[i].letter] };
    const p = this.pitchOf(i);
    const at = SAMPLE_STRINGS.indexOf(p);
    return at >= 0 ? { index: at, lever: false } : { index: SAMPLE_STRINGS.indexOf(p - 1), lever: true };
  }

  /** Sounding MIDI pitch of a string, taking its lever into account. */
  pitchOf(i) {
    const s = this.strings[i];
    return s.midi + (s.letter >= 0 && this.levers[s.letter] ? 1 : 0);
  }

  labelOf(i) {
    return noteName(this.pitchOf(i), this.model.flats);
  }

  /** @param {number} i string index  @param {object} o {velocity 0..1, position 0..1 along string, source} */
  pluck(i, o = {}) {
    if (i < 0 || i >= this.strings.length) return;
    const detail = {
      index: i,
      velocity: Math.max(0.05, Math.min(1, o.velocity ?? 0.75)),
      position: o.position ?? 0.22,
      delay: o.delay ?? 0,
      lever: this.strings[i].letter >= 0 && this.levers[this.strings[i].letter],
      sample: this.sampleFor(i),
      source: o.source ?? 'unknown',
    };
    this.dispatchEvent(new CustomEvent('pluck', { detail }));
  }

  /** opts.mute: damp strings of this name that are still ringing instead of bending them. */
  setLever(letter, on, opts = {}) {
    if (!this.hasLevers) return;
    on = !!on;
    if (this.levers[letter] === on) return;
    this.levers[letter] = on;
    this.dispatchEvent(new CustomEvent('lever', { detail: { letter, on, mute: !!opts.mute, delay: opts.delay ?? 0 } }));
  }

  toggleLever(letter) {
    this.setLever(letter, !this.levers[letter]);
  }

  resetLevers() {
    for (let l = 0; l < 7; l++) this.setLever(l, false);
  }

  /** Damp one string, or all when index is undefined. */
  damp(index) {
    this.dispatchEvent(new CustomEvent('damp', { detail: { index } }));
  }

  /**
   * Play a chromatic MIDI note: sharps use the string below with its lever raised, and
   * notes outside the range fold by octaves. A string that is already set right (including
   * E♯ / B♯ for F and C) is preferred over moving a lever.
   */
  playMidiNote(note, velocity, source = 'midi', opts = {}) {
    if (!this.hasLevers) {
      // small kantele: the string with that pitch, in whichever octave the kantele has it
      const pitches = this.strings.map((s) => s.midi);
      const i = [0, -12, 12, -24, 24, -36, 36].map((d) => pitches.indexOf(note + d)).find((k) => k >= 0);
      if (i != null) this.pluck(i, { velocity, source, ...opts });
      return;
    }
    const lo = this.strings[0].midi;
    const hi = this.strings[this.strings.length - 1].midi + 1; // C#7 = C7 + lever
    while (note < lo) note += 12;
    while (note > hi) note -= 12;
    const options = this.waysToPlay(note);
    if (!options.length) return;
    const ready = options.find((o) => this.levers[this.strings[o.index].letter] === o.lever);
    const pick = ready ?? options[0];
    // demo playback damps the strings before a lever moves
    this.setLever(this.strings[pick.index].letter, pick.lever, { mute: source === 'demo', delay: opts.delay });
    this.pluck(pick.index, { velocity, source, ...opts });
  }

  /** All (string, lever) combinations that sound `note`, the plain one first. */
  waysToPlay(note) {
    if (!this.hasLevers) return this.strings.filter((s) => s.midi === note).map((s) => ({ index: s.index, lever: false }));
    const ways = [];
    const at = (midi) => this.strings.findIndex((s) => s.midi === midi);
    if (PC_OF_LETTER.includes(note % 12)) {
      const i = at(note);
      if (i >= 0) ways.push({ index: i, lever: false });
    }
    // a raised string one semitone below: sharps, and E# = F, B# = C
    const j = at(note - 1);
    if (j >= 0) ways.push({ index: j, lever: true });
    if (!ways.length && note + 12 <= this.strings[this.strings.length - 1].midi + 1) return this.waysToPlay(note + 12);
    return ways;
  }
}
