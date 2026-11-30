// Loitsu: a rune-singing working. Play the rune melody in rhythm to fill the power of
// the spell. Two rounds in D, a third in E; a full bar at the end completes the working.

import { parseNotes } from '../songs.js';
import { noteName } from '../instrument.js';
import { keyLabels } from '../keyboard.js';
import { RiteFx } from './fx.js';
import { Bubbles } from './bubbles.js';
import { GameSounds } from './sounds.js';
import { playYouTubeSegment } from './video.js';

const LOOKAHEAD = 0.3; // seconds of drums scheduled ahead
const PLAYER_SOURCES = new Set(['touch', 'swipe', 'keyboard', 'midi']);
const LETTER_OF_PC = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 };
const LETTER_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const MAX_BIAS = 0.08; // max learned early/late offset (s)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class RuneGame extends EventTarget {
  constructor({ instrument, engine, view, stage, configUrl = 'game/loitsu.json' }) {
    super();
    this.inst = instrument;
    this.engine = engine;
    this.ctx = engine.ctx;
    this.view = view;
    this.configUrl = configUrl;
    this.state = 'idle';
    this.power = 0;
    this.notes = [];
    this.leverPrompt = [];
    this.fx = new RiteFx(stage, view);
    this.bubbles = new Bubbles(stage);
    this.bubbles.keepClear = () => this.fx.keepClear();
    this.sounds = new GameSounds(engine);
    this.buildHud(stage);
    instrument.addEventListener('pluck', (e) => this.onPluck(e.detail));
  }

  get active() {
    return this.state === 'countin' || this.state === 'playing';
  }

  // ------------------------------------------------------------------ setup
  buildHud(stage) {
    this.hud = document.createElement('div');
    this.hud.className = 'rite';
    this.hud.hidden = true;
    this.hud.innerHTML = `
      <div class="rite-hud">
        <span class="rite-round"></span>
        <div class="rite-bar" role="progressbar" aria-label="Loitsun voima" aria-valuemin="0" aria-valuemax="100">
          <div class="rite-fill"></div>
        </div>
      </div>
      <div class="rite-msg" aria-live="assertive"></div>`;
    stage.append(this.hud);
    this.barEl = this.hud.querySelector('.rite-bar');
    this.fillEl = this.hud.querySelector('.rite-fill');
    this.roundEl = this.hud.querySelector('.rite-round');
    this.msgEl = this.hud.querySelector('.rite-msg');
  }

  async loadConfig() {
    this.cfg = await (await fetch(this.configUrl)).json();
    this.difficulty ??= this.cfg.difficulty ?? 0;
    return this.cfg;
  }

  /** The current difficulty step: { name, bpm }. Harder steps are faster. */
  level() {
    const steps = this.cfg.difficulties ?? [{ name: '', bpm: this.cfg.bpm ?? 92 }];
    return steps[Math.max(0, Math.min(steps.length - 1, this.difficulty ?? 0))];
  }

  setDifficulty(i) {
    this.difficulty = i;
  }

  /** Build the timeline: count-in, rounds (with lever bridges), drum beats, messages. */
  build(t0) {
    const cfg = this.cfg;
    const spb = 60 / this.level().bpm;
    const bpb = cfg.beatsPerBar ?? 5;
    const keys = this.keyNames ?? [];
    const notes = [];
    const cues = []; // { time, run() }
    const countIn = cfg.countInBeats ?? bpb;
    let beat = countIn; // advances through the whole working below
    for (let k = 0; k < countIn; k++) {
      const n = countIn - k; // 5, 4, 3, 2, 1
      cues.push({ time: t0 + k * spb, run: () => this.message(String(n), 'count') });
    }
    let levers = new Array(7).fill(false);
    cfg.rounds.forEach((round, r) => {
      const { events, beats } = parseNotes(cfg.melody, { spb, transpose: round.transpose ?? 0, strum: 0 });
      // which levers does this round need?
      const need = new Array(7).fill(false);
      for (const e of events) {
        const pc = e.midi % 12;
        if (!(pc in LETTER_OF_PC)) need[LETTER_OF_PC[(pc + 11) % 12]] = true;
      }
      const changes = need.map((on, l) => (on !== levers[l] ? l : -1)).filter((l) => l >= 0);
      if (round.bridgeBeats || (changes.length && r > 0)) {
        const bridge = round.bridgeBeats ?? bpb;
        const tb = t0 + beat * spb;
        if (changes.length) {
          const words = changes.map((l) => `${LETTER_NAMES[l]}-vipu ${need[l] ? 'ylös' : 'alas'}`).join(', ');
          cues.push({ time: tb, run: () => ((this.leverPrompt = changes), this.message(`${words}!`, 'lever')) });
        }
        beat += bridge;
      }
      const rs = t0 + beat * spb;
      cues.push({
        time: rs - spb,
        run: () => {
          this.roundEl.textContent = `${round.label ?? `Kierros ${r + 1}`} · ${r + 1}/${cfg.rounds.length}`;
          if (r > 0) this.message(round.label ?? `Kierros ${r + 1}`, 'round'); // round 1 starts right after the count-in
        },
      });
      cues.push({
        time: rs - 0.05,
        run: () => {
          // set any levers the player didn't switch
          need.forEach((on, l) => this.inst.setLever(l, on));
          this.leverPrompt = [];
        },
      });
      for (const e of events) {
        const ways = this.inst.waysToPlay(e.midi);
        const way = ways.find((w) => need[this.inst.strings[w.index].letter] === w.lever) ?? ways[0];
        if (!way) continue;
        notes.push({
          time: rs + e.time,
          beats: e.beats,
          midi: e.midi,
          string: way.index,
          lever: way.lever,
          label: noteName(e.midi).replace(/-?\d+$/, ''),
          key: keys[way.index],
          round: r,
          state: 'pending',
        });
      }
      levers = need;
      beat += beats;
    });
    const end = t0 + beat * spb;
    const drums = [];
    for (let k = 0; t0 + k * spb < end; k++) drums.push({ time: t0 + k * spb, accent: k % bpb === 0 });
    notes.sort((a, b) => a.time - b.time);
    return { notes, cues: cues.sort((a, b) => a.time - b.time), drums, end, spb };
  }

  // ------------------------------------------------------------------ run
  async start() {
    if (this.active) return;
    await this.engine.resume();
    if (!this.cfg) await this.loadConfig();
    this.bubbles.reset();
    this.inst.resetLevers();
    this.inst.damp();
    this.latency = this.ctx.outputLatency || this.ctx.baseLatency || 0;
    this.keyNames = await keyLabels();
    const t0 = this.ctx.currentTime + 1.0;
    const plan = this.build(t0);
    Object.assign(this, plan);
    this.t0 = t0;
    this.drumCursor = 0;
    this.cueCursor = 0;
    const sc = this.cfg.scoring;
    this.unit = (1 - sc.start) / (this.notes.length * sc.hitRateToFill);
    this.power = sc.start;
    this.stats = { hits: 0, perfect: 0, near: 0, mistakes: 0, misses: 0 };
    this.bias = 0; // the player's own steady early/late offset, learned as they play
    this.view.tapTargets = (r) => this.targetStrings(r);
    this.state = 'countin';
    this.hud.hidden = false;
    this.hud.classList.remove('won', 'lost');
    this.roundEl.textContent = this.cfg.title ?? 'Loitsu';
    this.updateBar();
    this.message('Laula runo!', 'title');
    this.fx.attach(this);
    this.view.setFocus(this.focusRect());
    this.timer = setInterval(() => this.tick(), 20);
    this.dispatchEvent(new Event('start'));
  }

  stop() {
    if (this.state === 'idle') return;
    this.finish('abort');
  }

  /**
   * The audio-clock time the player is hearing right now: from getOutputTimestamp, else
   * currentTime minus outputLatency; the later of the two when both are known.
   */
  visualTime() {
    const ctx = this.ctx;
    this.latency = ctx.outputLatency || ctx.baseLatency || 0;
    const byLatency = ctx.currentTime - this.latency;
    const ts = ctx.getOutputTimestamp?.();
    if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
      const heard = ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
      // ignore a stale stamp
      if (heard <= ctx.currentTime + 0.02 && heard > ctx.currentTime - 0.6) return Math.min(heard, byLatency);
    }
    return byLatency;
  }

  beatPhase(t) {
    if (!this.spb) return 0;
    const b = (t - this.t0) / this.spb;
    return b < 0 ? 1 : b - Math.floor(b);
  }

  tick() {
    const now = this.ctx.currentTime;
    while (this.drumCursor < this.drums.length && this.drums[this.drumCursor].time < now + LOOKAHEAD) {
      const d = this.drums[this.drumCursor++];
      this.sounds.drum(d.time, d.accent);
    }
    const heard = this.visualTime();
    while (this.cueCursor < this.cues.length && this.cues[this.cueCursor].time <= heard) this.cues[this.cueCursor++].run();
    if (this.state === 'countin' && this.notes.length && heard > this.notes[0].time - 1.2) this.state = 'playing';

    const win = this.lateWindow() + Math.max(0, this.bias);
    for (const n of this.notes) {
      if (n.time > heard) break;
      if (n.state === 'pending' && heard > n.time + win) {
        n.state = 'missed';
        this.stats.misses++;
        this.penalty(this.cfg.scoring.missCost, n);
        if (this.state !== 'playing') return;
      }
    }
    const last = this.notes[this.notes.length - 1];
    if (!last || heard > last.time + win + 0.4) this.finish(this.power >= 0.999 ? 'success' : 'fizzle');
  }

  /** How late a right note may be and still count ("Melkein"); capped at fast tempos. */
  lateWindow() {
    const sc = this.cfg.scoring;
    return Math.min(sc.nearWindow ?? sc.goodWindow, Math.max(sc.goodWindow, (this.spb ?? 1) * 0.6));
  }

  /** Strings the player should be plucking right now (for the view's larger tap targets). */
  targetStrings() {
    if (this.state !== 'playing') return [];
    const t = this.visualTime() - (this.cfg.inputOffset ?? 0) - this.bias;
    const win = this.lateWindow();
    const out = [];
    for (const n of this.notes) {
      if (n.time > t + this.cfg.scoring.goodWindow) break;
      if (n.state === 'pending' && t - n.time <= win) out.push(n.string);
    }
    return out;
  }

  onPluck(d) {
    if (this.state !== 'playing' || !PLAYER_SOURCES.has(d.source)) return;
    const t = this.visualTime() + (d.delay ?? 0) - (this.cfg.inputOffset ?? 0);
    const pitch = this.inst.pitchOf(d.index);
    const sc = this.cfg.scoring;
    const win = this.lateWindow();
    let best = null;
    for (const n of this.notes) {
      if (n.time > t - this.bias + sc.goodWindow) break;
      if (n.state !== 'pending' || n.midi !== pitch) continue;
      const off = t - n.time; // + = late
      const err = Math.abs(off - this.bias);
      if (off - this.bias <= win && (!best || err < best.err)) best = { n, err, off };
    }
    const s = this.view.g.strings[d.index];
    if (best) {
      const { n, err, off } = best;
      n.state = 'hit';
      const grade = err <= sc.perfectWindow ? 'perfect' : err <= sc.goodWindow ? 'good' : 'near';
      this.stats.hits++;
      if (grade === 'perfect') this.stats.perfect++;
      if (grade === 'near') this.stats.near++;
      else this.bias = clamp(this.bias + (off - this.bias) * 0.25, -MAX_BIAS, MAX_BIAS);
      const gain = { perfect: sc.perfectBonus, good: 1, near: sc.nearGain ?? 0 }[grade];
      this.power = Math.min(1, this.power + this.unit * gain);
      const look = {
        perfect: ['Täydellinen!', [255, 236, 150], 22],
        good: ['Hyvä', [170, 235, 255], 12],
        near: ['Melkein', [200, 200, 210], 6],
      }[grade];
      this.fx.burst(this.fx.hitX, s.y, { n: look[2], color: look[1] });
      this.fx.float(this.fx.hitX + 18, s.y - 6, look[0], look[1].join(','));
      this.updateBar();
      return;
    }
    // a mistake only when there is music nearby
    const near = this.notes.some((n) => Math.abs(n.time - t) < 1.0);
    if (!near) return;
    this.stats.mistakes++;
    this.fx.float(this.fx.hitX + 18, s.y - 6, '✗', '255,120,100');
    this.penalty(sc.mistakeCost);
  }

  penalty(cost, note) {
    this.power = Math.max(0, this.power - this.unit * cost);
    this.bubbles.mistake();
    if (note) this.fx.smoke(this.fx.hitX, this.view.g.strings[note.string].y, 2);
    this.barEl.classList.remove('hurt');
    void this.barEl.offsetWidth;
    this.barEl.classList.add('hurt');
    this.updateBar();
    if (this.power <= 0) this.finish('fail');
  }

  updateBar() {
    const pct = Math.round(this.power * 100);
    this.fillEl.style.width = `${pct}%`;
    this.barEl.setAttribute('aria-valuenow', String(pct));
    this.barEl.classList.toggle('full', this.power >= 0.999);
  }

  message(text, kind) {
    const m = document.createElement('div');
    m.className = `rite-word ${kind}`;
    m.textContent = text;
    m.addEventListener('animationend', () => m.remove());
    this.msgEl.replaceChildren(m);
  }

  async finish(outcome) {
    if (!this.active) return;
    clearInterval(this.timer);
    this.state = 'done';
    this.leverPrompt = [];
    this.dispatchEvent(new CustomEvent('finish', { detail: { outcome, stats: this.stats } }));
    const stage = this.hud.parentElement;
    if (outcome === 'success') {
      this.hud.classList.add('won');
      this.message('Loitsu onnistui!', 'win');
      this.fx.success();
      this.sounds.shimmer();
      // a sweeping glissando up every string
      this.inst.strings.forEach((s, i) => this.inst.pluck(i, { velocity: 0.55 + i * 0.008, delay: 0.3 + i * 0.045, position: 0.3, source: 'game' }));
      await wait(3200);
      if (this.cfg.video?.id) {
        this.inst.damp();
        await playYouTubeSegment(this.cfg.video, { title: 'Loitsu onnistui' });
      }
    } else if (outcome === 'fail') {
      this.hud.classList.add('lost');
      this.message('Loitsu epäonnistui!', 'lose');
      this.bubbles.finale();
      this.fx.fail();
      stage.classList.remove('shake');
      void stage.offsetWidth;
      stage.classList.add('shake');
      let len = 0;
      if (this.cfg.failSound) len = await this.sounds.playFile(`game/${this.cfg.failSound}`).catch(() => 0);
      if (!len) len = this.sounds.sadTrombone();
      await wait(len * 1000 + 600);
    } else if (outcome === 'fizzle') {
      this.message('Voima ei riittänyt…', 'lose');
      this.fx.fail();
      await wait(2600);
    }
    this.close();
  }

  /** The part of the kantele the working uses: its strings, from the hit line to where runes appear. */
  focusRect() {
    const g = this.view.g;
    const lanes = this.fx.lanes.map((i) => g.strings[i]);
    const hud = this.barEl.getBoundingClientRect(); // the progress bar at the top
    const stage = this.view.canvas.getBoundingClientRect();
    return {
      x0: Math.min(...lanes.map((s) => s.x1)) - 20,
      x1: this.fx.startX + 40,
      y0: Math.min(...lanes.map((s) => s.y)) - g.spacing * 1.4,
      y1: Math.max(...lanes.map((s) => s.y)) + g.spacing * 1.4,
      padTop: Math.max(0, hud.bottom - stage.top + 4),
    };
  }

  close() {
    this.state = 'idle';
    this.view.tapTargets = null;
    this.view.setFocus(null);
    this.fx.detach();
    this.hud.hidden = true;
    this.dispatchEvent(new Event('end'));
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
