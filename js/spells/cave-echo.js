// Spell: Cave Echo. A big, dark stone-hall reverb plus two slow ping-pong echoes off the
// far walls, mixed in parallel with the dry kantele inside the engine's fx slot.
//
//   fx.input ─┬──────────────────────────────────────────────── fx.output   (dry, untouched)
//             └ send ─ predelay ─┬───────────── convolver ─ hp ─ lp ─ wet ─┘
//                                └ echo L/R (feedback) ─┬─────────┘        │
//                                                        └ echo level ──────┘
import { makeImpulse } from './ir.js';

const TAIL = 8; // seconds the cave keeps ringing after the spell ends

export class CaveEcho {
  constructor(engine) {
    const c = (this.ctx = engine.ctx);
    this.engine = engine;
    this.enabled = false;
    this.amount = 0.6;

    this.send = c.createGain();
    this.send.gain.value = 0;
    this.pre = c.createDelay(0.5);
    this.pre.delayTime.value = 0.05;

    this.conv = c.createConvolver();
    this.conv.buffer = makeImpulse(c, { seconds: 6.5, rt60: 5.2, brightness: 0.7, darkenTime: 0.9, early: 18, seed: 9 });
    this.hp = c.createBiquadFilter();
    this.hp.type = 'highpass';
    this.hp.frequency.value = 110;
    this.lp = c.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 5200;
    this.wet = c.createGain();
    this.wet.gain.value = 1.6;

    // ping-pong wall echoes
    this.echoes = c.createGain();
    this.echoes.gain.value = 0.32;
    this.taps = [
      { time: 0.37, pan: -0.7 },
      { time: 0.53, pan: 0.7 },
    ].map(({ time, pan }) => {
      const d = c.createDelay(2);
      d.delayTime.value = time;
      const fb = c.createGain();
      fb.gain.value = 0.34;
      const tone = c.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 2600;
      const p = c.createStereoPanner();
      p.pan.value = pan;
      d.connect(tone).connect(fb).connect(d);
      tone.connect(p);
      return { d, p };
    });

    this.connected = false;
    this.disconnectTimer = null;
  }

  connect() {
    if (this.connected) return;
    const fx = this.engine.fx;
    fx.input.connect(this.send);
    this.send.connect(this.pre);
    this.pre.connect(this.conv);
    this.conv.connect(this.hp).connect(this.lp).connect(this.wet).connect(fx.output);
    for (const t of this.taps) {
      this.pre.connect(t.d);
      t.p.connect(this.echoes);
      t.p.connect(this.conv); // echoes bloom into the reverb too
    }
    this.echoes.connect(fx.output);
    this.connected = true;
  }

  disconnect() {
    if (!this.connected) return;
    this.engine.fx.input.disconnect(this.send);
    this.wet.disconnect();
    this.echoes.disconnect();
    this.connected = false;
  }

  enable() {
    clearTimeout(this.disconnectTimer);
    this.connect();
    this.enabled = true;
    const t = this.ctx.currentTime;
    this.send.gain.cancelScheduledValues(t);
    this.send.gain.setTargetAtTime(this.amount, t, 0.15);
  }

  /** Stop feeding the cave; what is already ringing dies away naturally. */
  disable() {
    this.enabled = false;
    const t = this.ctx.currentTime;
    this.send.gain.cancelScheduledValues(t);
    this.send.gain.setTargetAtTime(0, t, 0.05);
    clearTimeout(this.disconnectTimer);
    this.disconnectTimer = setTimeout(() => !this.enabled && this.disconnect(), TAIL * 1000);
  }

  setAmount(a) {
    this.amount = a;
    if (this.enabled) this.send.gain.setTargetAtTime(a, this.ctx.currentTime, 0.05);
  }
}
