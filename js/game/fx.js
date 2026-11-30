// Visuals of the working, drawn on an overlay canvas that shares the kantele view's
// transform: aurora (revontulet) that grows with the power, a vortex in the soundhole,
// runes travelling along their strings to the hit line, sparks, smoke.

const LEAD = 2.4; // seconds a rune is visible before it must be played

export class RiteFx {
  constructor(stage, view) {
    this.view = view;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'rite-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    stage.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.particles = [];
    this.texts = [];
    this.game = null;
    this.dark = 0; // 0..1 how far the night has fallen
    this.flare = 0;
    this.running = false;
    this.last = performance.now();
  }

  attach(game) {
    this.game = game;
    const g = this.view.g;
    const lanes = [...new Set(game.notes.map((n) => n.string))];
    this.lanes = lanes;
    const strings = lanes.map((i) => g.strings[i]);
    this.hitX = Math.max(...strings.map((s) => s.x1)) + 95;
    this.startX = Math.min(...strings.map((s) => s.bladeX)) - 30;
    this.speed = (this.startX - this.hitX) / LEAD;
    this.loop();
  }

  /** Screen rects (CSS px, stage coordinates) the thought bubbles must keep clear of. */
  keepClear() {
    const v = this.view;
    if (!this.game || !this.lanes?.length) return [];
    const g = v.g;
    const px = 1 / v.s;
    const ys = this.lanes.map((i) => g.strings[i].y);
    // the whole rune path, from just behind the hit line to where runes appear
    const a = v.toScreen(this.hitX - 40 * px, Math.min(...ys) - 16 * px);
    const b = v.toScreen(this.startX + 40, Math.max(...ys) + 16 * px);
    return [{ x0: Math.min(a.X, b.X), y0: Math.min(a.Y, b.Y), x1: Math.max(a.X, b.X), y1: Math.max(a.Y, b.Y) }];
  }

  detach() {
    this.game = null;
  }

  loop() {
    if (this.running) return;
    this.running = true;
    const frame = (now) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      const target = this.game ? 1 : 0;
      this.dark += (target - this.dark) * Math.min(1, dt * 2.5);
      this.flare *= Math.pow(0.4, dt);
      this.draw(dt, now / 1000);
      if (this.game || this.dark > 0.01 || this.particles.length || this.texts.length) requestAnimationFrame(frame);
      else {
        this.running = false;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
    };
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ effects API
  burst(x, y, { n = 18, color = [255, 214, 120], speed = 90, life = 0.8, size = 2.2 } = {}) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random());
      this.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, life, max: life, color, size, kind: 'spark' });
    }
    this.loop();
  }

  smoke(x, y, n = 14) {
    for (let k = 0; k < n; k++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 30,
        y: y + (Math.random() - 0.5) * 20,
        vx: (Math.random() - 0.5) * 20,
        vy: -15 - Math.random() * 25,
        life: 1.6 + Math.random(),
        max: 2.6,
        color: [70, 66, 60],
        size: 10 + Math.random() * 14,
        kind: 'smoke',
      });
    }
    this.loop();
  }

  float(x, y, text, color = '255,230,160') {
    this.texts.push({ x, y, text, color, t: 0 });
    this.loop();
  }

  success() {
    const h = this.view.g.soundhole;
    this.flare = 1.4;
    for (let k = 0; k < 6; k++) setTimeout(() => this.burst(h.x, h.y, { n: 40, speed: 260, life: 1.6, size: 2.8 }), k * 180);
    for (const i of this.lanes) {
      const s = this.view.g.strings[i];
      this.burst(this.hitX, s.y, { n: 16, speed: 160, color: [160, 255, 200] });
    }
  }

  fail() {
    const g = this.view.g;
    for (const i of this.lanes) this.smoke(this.hitX + Math.random() * 200, g.strings[i].y, 6);
    this.smoke(g.soundhole.x, g.soundhole.y, 20);
  }

  // ------------------------------------------------------------------ drawing
  draw(dt, tsec) {
    const cv = this.canvas;
    const main = this.view.canvas;
    if (cv.width !== main.width || cv.height !== main.height) {
      cv.width = main.width;
      cv.height = main.height;
    }
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    const game = this.game;
    const power = game ? game.power : 0;
    const W = cv.width;
    const H = cv.height;

    // night falls, edges darken
    if (this.dark > 0.01) {
      const vg = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.2, W / 2, H / 2, Math.max(W, H) * 0.75);
      vg.addColorStop(0, `rgba(5,8,20,${0.25 * this.dark})`);
      vg.addColorStop(1, `rgba(3,5,14,${0.78 * this.dark})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, W, H);
      this.aurora(ctx, W, H, tsec, (0.25 + 0.75 * power + this.flare) * this.dark);
    }

    this.view.setInstrumentTransform(ctx);
    const g = this.view.g;
    const px = 1 / this.view.s; // one CSS pixel in instrument units
    // text is drawn upright even when the instrument is turned (portrait)
    const upright = (x, y, fn) => {
      ctx.save();
      ctx.translate(x, y);
      if (this.view.portrait) ctx.rotate(Math.PI / 2);
      fn();
      ctx.restore();
    };

    if (game) {
      const now = game.visualTime();
      // soundhole vortex
      const h = g.soundhole;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let k = 0; k < 60; k++) {
        const a = k * 0.62 + tsec * (0.6 + power * 3);
        const r = ((k * 7.3 + tsec * 18 * (0.4 + power)) % h.r) + 2;
        ctx.fillStyle = `rgba(${120 + 100 * power},${200},${255},${(0.08 + 0.35 * power) * (1 - r / h.r)})`;
        ctx.beginPath();
        ctx.arc(h.x + Math.cos(a) * r, h.y + Math.sin(a) * r, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // lanes and the hit line
      const ys = this.lanes.map((i) => g.strings[i].y);
      const y0 = Math.min(...ys) - 12;
      const y1 = Math.max(...ys) + 12;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const i of this.lanes) {
        const s = g.strings[i];
        const lg = ctx.createLinearGradient(this.hitX, 0, this.startX + 40, 0);
        lg.addColorStop(0, 'rgba(120,220,255,0.28)');
        lg.addColorStop(1, 'rgba(120,220,255,0)');
        ctx.fillStyle = lg;
        ctx.fillRect(this.hitX, s.y - 4, this.startX + 40 - this.hitX, 8);
      }
      const beat = game.beatPhase(now);
      const pulse = 0.5 + 0.5 * Math.pow(1 - beat, 3);
      ctx.strokeStyle = `rgba(170,240,255,${0.45 + 0.45 * pulse})`;
      ctx.lineWidth = 2 + pulse * 2;
      ctx.shadowColor = 'rgba(120,220,255,0.9)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(this.hitX, y0);
      ctx.lineTo(this.hitX, y1);
      ctx.stroke();
      for (const i of this.lanes) {
        ctx.beginPath();
        ctx.arc(this.hitX, g.strings[i].y, 5 + pulse * 1.2, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // lever prompt
      for (const letter of game.leverPrompt) {
        const l = g.levers[letter];
        ctx.save();
        ctx.strokeStyle = `rgba(150,255,190,${0.5 + 0.5 * Math.sin(tsec * 8)})`;
        ctx.lineWidth = 3;
        ctx.shadowColor = '#8fffc0';
        ctx.shadowBlur = 16;
        ctx.strokeRect(l.x - 20, l.yTop - 26, 40, l.yBot - l.yTop + 64);
        ctx.restore();
      }

      // runes (gone once the working has ended)
      for (const n of game.state === "done" ? [] : game.notes) {
        const dtn = n.time - now;
        if (dtn > LEAD + 0.3) break;
        if (n.state === 'hit') continue;
        const s = g.strings[n.string];
        let x = this.hitX + dtn * this.speed;
        let y = s.y;
        let alpha = Math.min(1, (LEAD + 0.3 - dtn) / 0.4);
        let col = n.lever ? [150, 255, 190] : [255, 214, 120];
        if (n.state === 'missed') {
          const since = now - n.time;
          alpha *= Math.max(0, 1 - since / 0.8);
          y += since * since * 60;
          col = [140, 120, 120];
          if (alpha <= 0) continue;
        }
        // at least ~16 px across on screen, but never wider than the gap to the next string
        const r = Math.min(g.spacing * 0.47, Math.max(n.beats >= 1 ? 7.5 : 6.2, 8 * px));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.shadowColor = `rgb(${col})`;
        ctx.shadowBlur = 14;
        ctx.fillStyle = `rgba(${col},0.9)`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        upright(x, y, () => {
          ctx.fillStyle = '#20130a';
          ctx.font = `700 ${Math.min(r * 1.25, Math.max(8.5, 11 * px))}px system-ui, sans-serif`;
          ctx.fillText(n.label, 0, 0.5 * px);
          // the computer key, only when the player asked to see keys
          if (n.key && this.view.keyLabels) {
            const kf = Math.max(7, 10 * px);
            ctx.font = `700 ${kf}px ui-monospace, monospace`;
            ctx.lineWidth = 3 * px;
            ctx.strokeStyle = 'rgba(10,6,2,0.85)';
            ctx.strokeText(n.key, 0, -r - kf * 0.75);
            ctx.fillStyle = `rgba(${col},0.95)`;
            ctx.fillText(n.key, 0, -r - kf * 0.75);
          }
        });
        ctx.restore();
      }
    }

    // particles
    ctx.save();
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'spark') {
        p.vy += 60 * dt;
        p.vx *= 0.98;
      } else {
        p.size += 12 * dt;
      }
      const a = Math.max(0, p.life / p.max);
      ctx.globalCompositeOperation = p.kind === 'spark' ? 'lighter' : 'source-over';
      ctx.fillStyle = `rgba(${p.color},${p.kind === 'spark' ? a : a * 0.45})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (p.kind === 'spark' ? a : 1), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    this.particles = this.particles.filter((p) => p.life > 0);

    // floating judgement words
    for (const t of this.texts) {
      t.t += dt;
      const a = 1 - t.t / 0.9;
      ctx.fillStyle = `rgba(${t.color},${Math.max(0, a)})`;
      ctx.font = `700 ${Math.max(11, 13 * px)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // rise "up the screen" in either orientation
      const rise = t.t * 30 * Math.max(1, 1.4 * px);
      if (this.view.portrait) upright(t.x + rise, t.y, () => ctx.fillText(t.text, 0, 0));
      else upright(t.x, t.y - rise, () => ctx.fillText(t.text, 0, 0));
    }
    this.texts = this.texts.filter((t) => t.t < 0.9);
  }

  aurora(ctx, W, H, t, k) {
    if (k <= 0.01) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const bands = [
      { c: [80, 255, 160], y: 0.03, a: 0.035, f: 1.7, s: 0.25 },
      { c: [120, 200, 255], y: 0.06, a: 0.03, f: 2.3, s: -0.18 },
      { c: [200, 120, 255], y: 0.01, a: 0.025, f: 1.1, s: 0.12 },
    ];
    for (const b of bands) {
      const depth = H * (0.1 + 0.08 * Math.min(1, k));
      ctx.beginPath();
      for (let x = 0; x <= W; x += W / 48) {
        const u = x / W;
        const y = H * b.y + Math.sin(u * Math.PI * 2 * b.f + t * b.s * 6) * H * b.a + Math.sin(u * 17 + t) * H * 0.01;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      for (let x = W; x >= 0; x -= W / 48) {
        const u = x / W;
        const y = H * b.y + Math.sin(u * Math.PI * 2 * b.f + t * b.s * 6) * H * b.a + depth;
        ctx.lineTo(x, y);
      }
      const gr = ctx.createLinearGradient(0, H * b.y - H * b.a, 0, H * b.y + depth);
      gr.addColorStop(0, `rgba(${b.c},${0.2 * Math.min(1.5, k)})`);
      gr.addColorStop(0.4, `rgba(${b.c},${0.06 * Math.min(1.5, k)})`);
      gr.addColorStop(1, `rgba(${b.c},0)`);
      ctx.fillStyle = gr;
      ctx.fill();
    }
    ctx.restore();
  }
}
