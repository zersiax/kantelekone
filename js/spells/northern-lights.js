// Spell: Northern Lights (Revontulet). The page background fades to a looping aurora video
// (a still frame with reduced motion). Loaded on first cast, paused while off.

const FADE_MS = 2500; // the .sky opacity transition

export class NorthernLights {
  /** @param {HTMLElement} sky full-page layer behind the app */
  constructor(sky, { video = 'backgrounds/revontulet.mp4', poster = 'backgrounds/revontulet.jpg' } = {}) {
    this.sky = sky;
    this.src = video;
    this.poster = poster;
    this.enabled = false;
    this.loaded = null;
    this.video = null;
    this.stillOnly = matchMedia('(prefers-reduced-motion: reduce)');
    this.stillOnly.addEventListener?.('change', () => this.sync());
  }

  load() {
    this.loaded ??= new Promise((resolve) => {
      const v = document.createElement('video');
      v.className = 'sky-video';
      v.muted = true;
      v.loop = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.poster = this.poster;
      v.addEventListener('loadeddata', () => resolve(true), { once: true });
      v.addEventListener(
        'error',
        () => {
          console.warn(`Northern Lights: could not load ${this.src}, showing the still frame`);
          resolve(true); // the poster still shows
        },
        { once: true },
      );
      v.src = this.src;
      this.video = v;
      this.sky.prepend(v);
    });
    return this.loaded;
  }

  async enable() {
    this.enabled = true;
    await this.load();
    if (!this.enabled) return;
    document.body.classList.add('aurora');
    this.sync();
  }

  disable() {
    this.enabled = false;
    document.body.classList.remove('aurora');
    // pause once faded out
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => this.sync(), FADE_MS);
  }

  /** Play while the spell is on (and motion is welcome), otherwise hold still. */
  sync() {
    const v = this.video;
    if (!v) return;
    if (this.enabled && !this.stillOnly.matches) {
      clearTimeout(this.pauseTimer);
      v.play().catch(() => {}); // a refused autoplay just leaves the still frame
    } else {
      v.pause();
    }
  }

  /** 0..1: how bright the aurora shows through. */
  setAmount(v) {
    this.sky.style.setProperty('--aurora', String(0.25 + 0.75 * v));
  }
}
