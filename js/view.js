// Canvas view: draws the kantele, animates strings and levers, and turns pointer/touch
// input into plucks, glissandi and lever slides.
import { buildGeometry } from './geometry.js';
import { LETTERS } from './instrument.js';

const HYST = 1.8; // dead zone (instrument units) around a string for glissando crossing
const TARGET_REACH = 0.75; // in Loitsu, a wanted string answers taps this many string gaps away (others: 0.5)
const LEVER_TRAVEL_FRACTION = 0.35; // how far a lever must slide before it switches

export class KanteleView {
  constructor(canvas, instrument, engine) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.inst = instrument;
    this.engine = engine;
    this.g = buildGeometry(instrument.model);
    this.showNames = true;
    this.keyLabels = null; // string index -> key label, when shown
    this.focusLever = -1;
    this.focus = null; // instrument rect to zoom to on small screens (Loitsu), see setFocus
    this.anim = null; // running zoom transition
    this.hover = -1;
    this.pointers = new Map();
    this.flashes = []; // pluck flashes
    this.strState = this.g.strings.map(() => ({ pos: 0.25, plucked: -1e9, energy: 0 }));
    this.leverAnim = this.inst.levers.map((on) => (on ? 1 : 0)); // 0 natural .. 1 sharp
    this.leverDrag = new Array(7).fill(null);
    this.body = document.createElement('canvas');

    instrument.addEventListener('pluck', (e) => {
      const d = e.detail;
      const st = this.strState[d.index];
      st.pos = d.position;
      st.plucked = performance.now() + d.delay * 1000;
      st.vel = d.velocity;
      const s = this.g.strings[d.index];
      this.flashes.push({ x: s.x1 + (this.vibEnd(d.index) - s.x1) * d.position, y: s.y, t: st.plucked, v: d.velocity });
    });

    instrument.addEventListener('model', () => this.rebuild());

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    this.bindPointer();
    const frame = () => {
      this.draw();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ transform
  resize() {
    const box = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.dpr = dpr;
    this.canvas.width = Math.round(box.width * dpr);
    this.canvas.height = Math.round(box.height * dpr);
    this.canvas.style.width = `${box.width}px`;
    this.canvas.style.height = `${box.height}px`;
    this.box = box;
    this.portrait = box.height > box.width * 1.15;
    this.anim = null;
    this.applyFit(this.computeFit());
  }

  /** Another instrument was chosen: new geometry, fresh string state. */
  rebuild() {
    this.g = buildGeometry(this.inst.model);
    this.strState = this.g.strings.map(() => ({ pos: 0.25, plucked: -1e9, energy: 0 }));
    this.flashes = [];
    this.leverAnim = this.inst.levers.map((on) => (on ? 1 : 0));
    this.leverDrag.fill(null);
    this.hover = -1;
    this.focus = null;
    this.labelLayout = null;
    this.resize();
  }

  /** The whole instrument, fitted and centred. */
  fullFit() {
    const { W, H } = this.g;
    const { width: bw, height: bh } = this.box;
    const iw = this.portrait ? H : W;
    const ih = this.portrait ? W : H;
    const s = Math.min(bw / iw, bh / ih);
    return { s, ox: (bw - iw * s) / 2, oy: (bh - ih * s) / 2 };
  }

  /**
   * Where the view should be. Normally the whole instrument; with a focus (the strings
   * a game uses) on a screen where strings would be too close to tell apart and hit,
   * zoom in on those strings, keeping the focus's x0 end (the hit line) on screen.
   */
  computeFit() {
    const full = this.fullFit();
    const f = this.focus;
    const sp = this.g.spacing;
    if (!f || sp * full.s >= 12) return full; // strings already far enough apart
    const { width: bw, height: bh } = this.box;
    const padTop = f.padTop ?? 0; // room for the game's progress bar (landscape)
    const across = this.portrait ? bw : bh - padTop; // screen size across the strings
    const along = this.portrait ? bh : bw; // screen size along the strings
    const s = Math.max(full.s, Math.min(across / (f.y1 - f.y0), 36 / sp));
    const len = f.x1 - f.x0;
    const visible = along / s;
    // instrument x shown at the hit end of the screen (left in landscape, bottom in portrait)
    const xStart = visible >= len ? f.x0 - (visible - len) / 2 : f.x0;
    const yMid = (f.y0 + f.y1) / 2;
    if (this.portrait) {
      // X = ox + y*s, Y = oy + (W - x)*s; the hit end (xStart) at the bottom edge
      return { s, ox: bw / 2 - yMid * s, oy: bh - (this.g.W - xStart) * s };
    }
    return { s, ox: -xStart * s, oy: padTop + (bh - padTop) / 2 - yMid * s };
  }

  applyFit({ s, ox, oy }) {
    this.s = s;
    this.ox = ox;
    this.oy = oy;
    this.renderBody();
  }

  /**
   * Zoom in on part of the instrument on small screens (no effect on big ones), or back
   * out with null. rect: { x0, x1, y0, y1, padTop? } in instrument units; x0 is the end
   * that must stay visible.
   */
  setFocus(rect) {
    this.focus = rect;
    const to = this.computeFit();
    const from = { s: this.s, ox: this.ox, oy: this.oy };
    if (Math.abs(to.s - from.s) < 1e-3 && Math.abs(to.ox - from.ox) < 0.5 && Math.abs(to.oy - from.oy) < 0.5) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) this.applyFit(to);
    else this.anim = { from, to, t0: performance.now(), dur: 650 };
  }

  stepZoom(now) {
    const a = this.anim;
    if (!a) return;
    const k = Math.min(1, (now - a.t0) / a.dur);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; // ease in-out
    // interpolate the scale geometrically
    const s = a.from.s * Math.pow(a.to.s / a.from.s, e);
    this.applyFit({ s, ox: a.from.ox + (a.to.ox - a.from.ox) * e, oy: a.from.oy + (a.to.oy - a.from.oy) * e });
    if (k >= 1) this.anim = null;
  }

  setInstrumentTransform(ctx) {
    const k = this.s * this.dpr;
    // portrait: rotate counter-clockwise so the bass strings end up on the left
    if (this.portrait) ctx.setTransform(0, -k, k, 0, this.ox * this.dpr, (this.oy + this.g.W * this.s) * this.dpr);
    else ctx.setTransform(k, 0, 0, k, this.ox * this.dpr, this.oy * this.dpr);
  }

  toInstrument(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const X = clientX - r.left;
    const Y = clientY - r.top;
    if (this.portrait) return { x: this.g.W - (Y - this.oy) / this.s, y: (X - this.ox) / this.s };
    return { x: (X - this.ox) / this.s, y: (Y - this.oy) / this.s };
  }

  /** End of the vibrating length: the bridge, or the lever blade when raised. */
  vibEnd(i) {
    const s = this.g.strings[i];
    const letter = this.inst.strings[i].letter;
    const a = letter >= 0 ? this.leverAnim[letter] : 0;
    return s.x2 - 10 + (s.bladeX - (s.x2 - 10)) * (a > 0.5 ? 1 : 0);
  }

  // ------------------------------------------------------------------ static body
  renderBody() {
    const c = this.body;
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    this.setInstrumentTransform(ctx);
    const g = this.g;
    const rnd = mulberry(7);

    // shadow + body
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 14;
    path(ctx, g.body);
    ctx.fillStyle = '#5a3418';
    ctx.fill();
    ctx.restore();

    // frame (dark alder) and inset spruce soundboard
    path(ctx, g.body);
    const frame = ctx.createLinearGradient(0, 0, 0, g.H);
    frame.addColorStop(0, '#6b3d1c');
    frame.addColorStop(1, '#4a2a12');
    ctx.fillStyle = frame;
    ctx.fill();
    const inset = insetPoly(g.body, 14);
    ctx.save();
    path(ctx, inset);
    ctx.clip();
    const board = ctx.createLinearGradient(0, 0, g.W, g.H);
    board.addColorStop(0, '#e6c48a');
    board.addColorStop(0.5, '#ddb877');
    board.addColorStop(1, '#cfa564');
    ctx.fillStyle = board;
    ctx.fillRect(0, 0, g.W, g.H);
    // spruce grain runs along the strings
    for (let k = 0; k < 150; k++) {
      const y = 20 + rnd() * (g.H - 40);
      ctx.strokeStyle = `rgba(120,72,30,${0.05 + rnd() * 0.1})`;
      ctx.lineWidth = 0.4 + rnd() * 1.4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= g.W; x += 40) ctx.lineTo(x, y + Math.sin(x / 170 + k) * 2.5 + (rnd() - 0.5) * 0.8);
      ctx.stroke();
    }
    // soundhole with rosette (small kanteles have none on top)
    const h = g.soundhole ?? { x: -1e4, y: -1e4, r: 1 };
    ctx.fillStyle = '#2a170a';
    ctx.beginPath();
    ctx.arc(h.x, h.y, h.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#7a4a22';
    for (let r = 0; r < 3; r++) {
      ctx.lineWidth = r === 1 ? 3 : 1.2;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r + 6 + r * 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      ctx.fillStyle = k % 2 ? '#8a5428' : '#3e230f';
      ctx.beginPath();
      ctx.arc(h.x + Math.cos(a) * (h.r + 11), h.y + Math.sin(a) * (h.r + 11), 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // hitch-pin rail and tuning-pin rail (diagonal)
    const s0 = g.strings[0];
    const sN = g.strings[g.strings.length - 1];
    ctx.fillStyle = '#3b2210';
    ctx.beginPath();
    ctx.moveTo(s0.x1 - 16, s0.y - 18);
    ctx.lineTo(s0.x1 + 8, s0.y - 18);
    ctx.lineTo(sN.x1 + 8, sN.y + 18);
    ctx.lineTo(sN.x1 - 16, sN.y + 18);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(s0.x2 - 40, s0.y - 18);
    ctx.lineTo(s0.x2 + 26, s0.y - 18);
    ctx.lineTo(sN.x2 + 26, sN.y + 18);
    ctx.lineTo(sN.x2 - 40, sN.y + 18);
    ctx.closePath();
    ctx.fill();
    // bridge
    ctx.strokeStyle = '#1f1208';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(s0.x2 - 10, s0.y - 10);
    ctx.lineTo(sN.x2 - 10, sN.y + 10);
    ctx.stroke();
    // pins
    for (const s of g.strings) {
      pin(ctx, s.x1 - 4, s.y, 2.6, '#c9c2b5');
      pin(ctx, s.x2 + 10, s.y, 3.6, '#b8b1a4');
    }

    // lever mechanism plate
    const L = g.levers;
    if (!L.length) return;
    const px = L[0].x - 34;
    const pw = L[6].x - L[0].x + 68;
    roundRect(ctx, px, 430, pw, 180, 14);
    const plate = ctx.createLinearGradient(0, 430, 0, 610);
    plate.addColorStop(0, '#4a2c15');
    plate.addColorStop(1, '#2f1b0c');
    ctx.fillStyle = plate;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,160,0.18)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,230,190,0.55)';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('▲  YLÖS = SÄVEL NOUSEE', px + pw / 2, 452);
    ctx.fillText('▼  ALAS = PERUSVIRE', px + pw / 2, 600);
    for (const l of L) {
      roundRect(ctx, l.x - 5, l.yTop - 4, 10, l.yBot - l.yTop + 8, 5);
      ctx.fillStyle = '#140b04';
      ctx.fill();
    }
  }

  // ------------------------------------------------------------------ frame
  draw() {
    const ctx = this.ctx;
    const g = this.g;
    const now = performance.now();
    this.stepZoom(now);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.body, 0, 0);
    this.setInstrumentTransform(ctx);

    for (let l = 0; l < 7; l++) {
      const target = this.inst.levers[l] ? 1 : 0;
      this.leverAnim[l] += (target - this.leverAnim[l]) * 0.35;
    }

    // strings
    for (const s of g.strings) {
      const st = this.strState[s.i];
      const level = this.engine.level(s.i);
      st.energy = Math.max(level, st.energy * 0.9);
      const e = Math.min(1, st.energy * 1.4);
      const letter = this.inst.strings[s.i].letter;
      const lever = letter >= 0 ? this.leverAnim[letter] : 0;
      const end = this.vibEnd(s.i);
      const wound = s.wound;
      const base = letter === 0 ? [196, 72, 52] : letter === 3 ? [58, 92, 170] : wound ? [176, 128, 66] : [205, 208, 212];

      // shadow on the soundboard
      ctx.strokeStyle = 'rgba(60,30,10,0.35)';
      ctx.lineWidth = wound ? 2.4 : 1.6;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y + 2.2);
      ctx.lineTo(s.x2 + 10, s.y + 2.2);
      ctx.stroke();

      // the non-speaking part beyond the blade/bridge
      ctx.strokeStyle = `rgb(${base.map((c) => c * 0.8).join(',')})`;
      ctx.lineWidth = wound ? 2 : 1.3;
      ctx.beginPath();
      ctx.moveTo(end, s.y);
      ctx.lineTo(s.x2 + 10, s.y);
      ctx.stroke();

      const age = (now - st.plucked) / 1000;
      const amp = age < 0 ? 0 : e * g.spacing * 0.42;
      const len = end - s.x1;
      if (amp > 0.05) {
        const p = Math.min(0.95, Math.max(0.05, st.pos));
        const blend = Math.exp(-age / 0.12);
        const fv = 9 + s.i * 0.41;
        const ph = Math.cos(now * 0.001 * fv * Math.PI * 2);
        const shape = (u) => (1 - blend) * Math.sin(Math.PI * u) + blend * (u < p ? u / p : (1 - u) / (1 - p));
        // motion blur envelope
        ctx.fillStyle = `rgba(255,248,225,${0.12 + 0.25 * e})`;
        ctx.beginPath();
        for (let k = 0; k <= 24; k++) ctx.lineTo(s.x1 + (len * k) / 24, s.y - amp * shape(k / 24));
        for (let k = 24; k >= 0; k--) ctx.lineTo(s.x1 + (len * k) / 24, s.y + amp * shape(k / 24));
        ctx.fill();
        ctx.strokeStyle = `rgb(${base.map((c) => Math.min(255, c + 60 * e)).join(',')})`;
        ctx.lineWidth = (wound ? 2.1 : 1.4) + e * 0.8;
        ctx.beginPath();
        for (let k = 0; k <= 24; k++) ctx.lineTo(s.x1 + (len * k) / 24, s.y + amp * ph * shape(k / 24));
        ctx.stroke();
      } else {
        ctx.strokeStyle = s.i === this.hover ? `rgb(${base.map((c) => Math.min(255, c + 45)).join(',')})` : `rgb(${base.join(',')})`;
        ctx.lineWidth = wound ? 2.1 : 1.4;
        ctx.beginPath();
        ctx.moveTo(s.x1, s.y);
        ctx.lineTo(end, s.y);
        ctx.stroke();
      }

      // sharpening blade of the lever mechanism
      if (!g.levers.length) {
        st.glow = e;
        continue;
      }
      const ang = -Math.PI / 2 + lever * (Math.PI / 2.6);
      const bx = s.bladeX;
      ctx.fillStyle = lever > 0.5 ? '#d9b45a' : '#6f6a60';
      ctx.beginPath();
      ctx.arc(bx, s.y - 0.5, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = lever > 0.5 ? '#fff1c4' : '#9c968a';
      for (const sgn of [1, -1]) {
        ctx.beginPath();
        ctx.arc(bx + Math.cos(ang) * 4.4 * sgn, s.y + Math.sin(ang) * 4.4 * sgn, 1.3, 0, Math.PI * 2);
        ctx.fill();
      }

      st.glow = e; // used by the labels, drawn later in screen space
    }

    // pluck flashes
    this.flashes = this.flashes.filter((f) => now - f.t < 300);
    for (const f of this.flashes) {
      const a = (now - f.t) / 300;
      if (a < 0) continue;
      ctx.strokeStyle = `rgba(255,244,210,${(1 - a) * 0.8})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(f.x, f.y, 4 + a * 14 * (0.5 + f.v), 0, Math.PI * 2);
      ctx.stroke();
    }

    // levers
    for (const l of g.levers) {
      const drag = this.leverDrag[l.letter];
      const a = drag != null ? drag : this.leverAnim[l.letter];
      const y = l.yBot - a * (l.yBot - l.yTop);
      const on = this.inst.levers[l.letter];
      if (this.focusLever === l.letter) {
        ctx.strokeStyle = '#ffd37a';
        ctx.lineWidth = 2;
        roundRect(ctx, l.x - 20, l.yTop - 26, 40, l.yBot - l.yTop + 64, 8);
        ctx.stroke();
      }
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 2;
      roundRect(ctx, l.x - l.w / 2, y - 9, l.w, 18, 5);
      const brass = ctx.createLinearGradient(0, y - 9, 0, y + 9);
      brass.addColorStop(0, on ? '#ffe39a' : '#d6c7a0');
      brass.addColorStop(1, on ? '#b8862e' : '#8d7f62');
      ctx.fillStyle = brass;
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#2a1a0a';
      ctx.fillRect(l.x - 8, y - 1, 16, 2);
    }

    this.drawLabels(ctx);
  }

  // ------------------------------------------------------------------ labels
  /** Instrument coordinates -> CSS pixels on the canvas. */
  toScreen(x, y) {
    if (this.portrait) return { X: this.ox + y * this.s, Y: this.oy + (this.g.W - x) * this.s };
    return { X: this.ox + x * this.s, Y: this.oy + y * this.s };
  }

  /**
   * Note names, key labels and lever letters, drawn upright in screen pixels so they stay
   * readable when the instrument is scaled down (phones) or turned (portrait). Where the
   * strings are closer together than a label is big, labels slide outward along their
   * string until they no longer collide (with a faint leader line back to the string).
   */
  drawLabels(ctx) {
    if (this.anim) return; // mid-zoom: labels come back once the view settles
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineJoin = 'round';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const font = Math.max(11, Math.min(13, 10 * this.s)); // CSS px
    const nameFont = (bold) => `${bold ? 700 : 600} ${font}px system-ui, sans-serif`;
    const keyFont = () => `700 ${font}px ui-monospace, monospace`;

    const names = this.showNames ? this.g.strings.map((s) => this.inst.labelOf(s.i)) : [];
    const keys = this.keyLabels ?? [];
    const key = `${names.join()}|${keys.join()}|${this.canvas.width}x${this.canvas.height}|${font}|${this.s}|${this.ox}|${this.oy}`;
    if (this.labelLayout?.key !== key) this.labelLayout = { key, spots: this.layoutLabels(ctx, names, keys, font, nameFont, keyFont) };

    const outlined = (text, X, Y, fill) => {
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(24,12,4,0.9)';
      ctx.strokeText(text, X, Y);
      ctx.fillStyle = fill;
      ctx.fillText(text, X, Y);
    };
    for (const sp of this.labelLayout.spots) {
      const glow = this.strState[sp.i].glow ?? 0;
      if (sp.leader) {
        ctx.strokeStyle = 'rgba(255,230,190,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(...sp.leader[0]);
        ctx.lineTo(...sp.leader[1]);
        ctx.stroke();
      }
      if (sp.kind === 'name') {
        ctx.font = nameFont(glow > 0.05);
        outlined(sp.text, sp.X, sp.Y, glow > 0.05 ? `rgba(255,240,200,${0.75 + 0.25 * glow})` : 'rgba(255,232,196,0.78)');
      } else {
        ctx.font = keyFont();
        outlined(sp.text, sp.X, sp.Y, glow > 0.05 ? '#fff4d8' : 'rgba(190,235,255,0.85)');
      }
    }

    // lever letters under each lever
    const lf = Math.max(13, Math.min(16, 15 * this.s));
    ctx.font = `700 ${lf}px system-ui, sans-serif`;
    for (const l of this.g.levers) {
      const on = this.inst.levers[l.letter];
      const p = this.toScreen(l.x, l.yBot + 24);
      outlined(LETTERS[l.letter] + (on ? '♯' : ''), p.X, p.Y, on ? '#ffe39a' : 'rgba(255,235,200,0.85)');
    }
  }

  /** Where each label goes (recomputed only when the labels or the canvas size change). */
  layoutLabels(ctx, names, keys, font, nameFont, keyFont) {
    const g = this.g;
    const W = this.canvas.width / this.dpr;
    const H = this.canvas.height / this.dpr;
    // unit vector along the strings, from the bass end (x1) towards the pins (x2)
    const along = this.portrait ? { x: 0, y: -1 } : { x: 1, y: 0 };
    const h = font * 1.1;
    const spots = [];

    // things labels must not cover: the lever panel, and every label already placed
    const boxes = [];
    const ls = g.levers;
    if (ls.length) {
      const a = this.toScreen(Math.min(...ls.map((l) => l.x)) - 30, ls[0].yTop - 30);
      const b = this.toScreen(Math.max(...ls.map((l) => l.x)) + 30, ls[0].yBot + 40);
      boxes.push({ x0: Math.min(a.X, b.X), y0: Math.min(a.Y, b.Y), x1: Math.max(a.X, b.X), y1: Math.max(a.Y, b.Y) });
    }
    const free = (r) =>
      r.x0 >= 1 && r.y0 >= 1 && r.x1 <= W - 1 && r.y1 <= H - 1 && !boxes.some((o) => r.x0 < o.x1 && r.x1 > o.x0 && r.y0 < o.y1 && r.y1 > o.y0);

    const place = (labels, kind, font, end, dir) => {
      ctx.font = font;
      for (const s of g.strings) {
        const text = labels[s.i];
        if (!text) continue;
        const w = ctx.measureText(text).width + 3;
        const p = this.toScreen(end(s), s.y);
        if (p.X < -4 || p.Y < -4 || p.X > W + 4 || p.Y > H + 4) continue; // zoomed out of view
        const half = (Math.abs(along.x) * w + Math.abs(along.y) * h) / 2; // extent along the string
        let spot = null;
        // slide outward along the string until the label fits; if it never does, try inward
        for (const d of [dir, -dir]) {
          for (let off = 6 + half; off < 96 + half && !spot; off += 2) {
            const X = p.X + along.x * d * off;
            const Y = p.Y + along.y * d * off;
            const r = { x0: X - w / 2, y0: Y - h / 2, x1: X + w / 2, y1: Y + h / 2 };
            if (free(r)) spot = { i: s.i, kind, text, X, Y, r, d, off };
          }
          if (spot) break;
        }
        if (!spot) continue; // no room: no label
        boxes.push(spot.r);
        if (spot.off > 9 + half)
          spot.leader = [
            [p.X + along.x * spot.d * 4, p.Y + along.y * spot.d * 4],
            [spot.X - along.x * spot.d * half, spot.Y - along.y * spot.d * half],
          ];
        spots.push(spot);
      }
    };
    if (names.length) place(names, 'name', nameFont(true), (s) => s.x2 + 12, 1);
    if (keys.length) place(keys, 'key', keyFont(), (s) => s.x1 - 12, -1);
    return spots;
  }

  // ------------------------------------------------------------------ input
  stringAt(p) {
    const g = this.g;
    const i = Math.round((p.y - g.strings[0].y) / g.spacing);
    if (i < 0 || i >= g.strings.length) return -1;
    const s = g.strings[i];
    if (Math.abs(p.y - s.y) > g.spacing * 0.75) return -1;
    if (p.x < s.x1 - 6 || p.x > s.x2 + 6) return -1;
    return i;
  }

  /**
   * Like stringAt, but strings the minigame is asking for right now (tapTargets) reach
   * further: most of the way to their neighbours, and a little past their ends. A tap aimed
   * squarely at a neighbouring string still plays that string.
   */
  tapStringAt(p) {
    const plain = this.stringAt(p);
    const targets = this.tapTargets?.();
    if (!targets?.length) return plain;
    const g = this.g;
    const reach = g.spacing * TARGET_REACH;
    const slack = 14 / this.s; // CSS pixels past the string ends
    let best = -1;
    let bestD = Infinity;
    for (const i of targets) {
      const s = g.strings[i];
      const d = Math.abs(p.y - s.y);
      if (d > reach || d >= bestD || p.x < s.x1 - slack || p.x > s.x2 + slack) continue;
      best = i;
      bestD = d;
    }
    if (best < 0) return plain;
    // a tap right on another string (within the part of the gap the target does not reach) plays that string
    if (plain >= 0 && Math.abs(p.y - g.strings[plain].y) < g.spacing * (1 - TARGET_REACH) && Math.abs(p.y - g.strings[plain].y) < bestD) return plain;
    return best;
  }

  leverAt(p) {
    for (const l of this.g.levers) {
      if (Math.abs(p.x - l.x) <= 22 && p.y >= l.yTop - 24 && p.y <= l.yBot + 36) return l.letter;
    }
    return -1;
  }

  sidesFor(p) {
    return Int8Array.from(this.g.strings, (s) => (p.y - s.y > HYST ? 1 : p.y - s.y < -HYST ? -1 : 0));
  }

  bindPointer() {
    const cv = this.canvas;
    cv.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.onUserGesture?.();
      const p = this.toInstrument(ev.clientX, ev.clientY);
      const lever = this.leverAt(p);
      cv.setPointerCapture(ev.pointerId);
      if (lever >= 0) {
        this.pointers.set(ev.pointerId, { mode: 'lever', lever, y0: p.y, start: this.inst.levers[lever] ? 1 : 0, moved: false });
        return;
      }
      const st = { mode: 'strings', last: { ...p, t: ev.timeStamp }, sides: this.sidesFor(p) };
      const i = this.tapStringAt(p);
      if (i >= 0) {
        st.sides[i] = 0;
        const s = this.g.strings[i];
        this.inst.pluck(i, {
          velocity: tapVelocity(ev),
          position: (p.x - s.x1) / (this.vibEnd(i) - s.x1),
          source: 'touch',
        });
      }
      this.pointers.set(ev.pointerId, st);
    });

    cv.addEventListener('pointermove', (ev) => {
      const st = this.pointers.get(ev.pointerId);
      if (!st) {
        if (ev.pointerType === 'mouse') this.hover = this.stringAt(this.toInstrument(ev.clientX, ev.clientY));
        return;
      }
      const events = ev.getCoalescedEvents ? ev.getCoalescedEvents() : [ev];
      for (const e of events.length ? events : [ev]) this.moveTo(st, e);
    });

    const end = (ev) => {
      const st = this.pointers.get(ev.pointerId);
      if (!st) return;
      if (st.mode === 'lever') {
        const l = st.lever;
        const pos = this.leverDrag[l];
        this.leverDrag[l] = null;
        if (!st.moved) this.inst.toggleLever(l);
        else this.inst.setLever(l, pos > 0.5);
      }
      this.pointers.delete(ev.pointerId);
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => (this.hover = -1));
  }

  moveTo(st, ev) {
    const p = this.toInstrument(ev.clientX, ev.clientY);
    if (st.mode === 'lever') {
      const l = this.g.levers[st.lever];
      const travel = l.yBot - l.yTop;
      const dy = st.y0 - p.y;
      if (Math.abs(dy) > 4) st.moved = true;
      const pos = Math.max(0, Math.min(1, st.start + dy / travel));
      this.leverDrag[st.lever] = pos;
      // switch as soon as the slide passes the threshold, like a detent
      if (pos > 1 - LEVER_TRAVEL_FRACTION && !this.inst.levers[st.lever]) this.inst.setLever(st.lever, true);
      if (pos < LEVER_TRAVEL_FRACTION && this.inst.levers[st.lever]) this.inst.setLever(st.lever, false);
      return;
    }
    const last = st.last;
    const dt = Math.max(1, ev.timeStamp - last.t);
    const speed = Math.hypot(p.x - last.x, p.y - last.y) / dt; // units per ms
    const vel = Math.max(0.3, Math.min(1, 0.38 + speed * 0.32));
    const hits = [];
    this.g.strings.forEach((s, i) => {
      const d = p.y - s.y;
      const side = d > HYST ? 1 : d < -HYST ? -1 : 0;
      if (side === 0) return;
      const prev = st.sides[i];
      st.sides[i] = side;
      if (prev === 0 || prev === side) return;
      const t = (s.y - last.y) / (p.y - last.y || 1e-9);
      const x = last.x + (p.x - last.x) * t;
      if (x < s.x1 - 4 || x > s.x2 + 4) return;
      hits.push({ i, t, x });
    });
    hits.sort((a, b) => a.t - b.t);
    for (const h of hits) {
      const s = this.g.strings[h.i];
      this.inst.pluck(h.i, {
        velocity: vel * (0.94 + Math.random() * 0.12),
        position: (h.x - s.x1) / (this.vibEnd(h.i) - s.x1),
        delay: Math.min(0.03, (h.t * dt) / 1000),
        source: 'swipe',
      });
    }
    st.last = { ...p, t: ev.timeStamp };
  }
}

function tapVelocity(ev) {
  const pr = ev.pressure;
  const real = ev.pointerType !== 'mouse' && pr > 0 && pr !== 0.5 && pr !== 1;
  const v = real ? 0.3 + 0.7 * pr : 0.72;
  return v * (0.95 + Math.random() * 0.1);
}

function path(ctx, pts) {
  ctx.beginPath();
  pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
}

function insetPoly(pts, d) {
  // shrink towards the centroid along each edge normal (convex shapes)
  const n = pts.length;
  const lines = pts.map((a, k) => {
    const b = pts[(k + 1) % n];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L = Math.hypot(dx, dy);
    const nx = -dy / L;
    const ny = dx / L;
    return { a: [a[0] + nx * d, a[1] + ny * d], dx, dy };
  });
  return lines.map((l1, k) => {
    const l0 = lines[(k - 1 + n) % n];
    const den = l0.dx * l1.dy - l0.dy * l1.dx;
    const t = ((l1.a[0] - l0.a[0]) * l1.dy - (l1.a[1] - l0.a[1]) * l1.dx) / den;
    return [l0.a[0] + l0.dx * t, l0.a[1] + l0.dy * t];
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function pin(ctx, x, y, r, col) {
  const gr = ctx.createRadialGradient(x - r * 0.4, y - r * 0.4, 0.2, x, y, r);
  gr.addColorStop(0, '#fff');
  gr.addColorStop(1, col);
  ctx.fillStyle = gr;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function mulberry(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
