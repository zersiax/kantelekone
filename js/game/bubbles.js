// Thought bubbles of a rune singer losing patience. The more mistakes, the saltier.
// Two vocabularies: "classic" (proper Finnish swearing) and "friendly" (family-safe).

const CLASSIC = [
  { from: 1, words: ['Hups!', 'Oho.', 'Ai.', 'Hmm…', 'Ups!'] },
  { from: 3, words: ['Voi ei!', 'Pahus!', 'Hitsi!', 'Voi kehveli!', 'Höh!', 'Voi rähmä!'] },
  { from: 5, words: ['Hemmetti!', 'Hitto!', 'Helkkari!', 'Kirottu kantele!', 'Hiiteen!', 'Mitä hittoa?!'] },
  { from: 8, words: ['Perkele!', 'Saatana!', 'Jumalauta!', 'Voi helvetti!', 'Herranjumala!'] },
  {
    from: 11,
    words: ['Voi saatanan perkele!', 'Perkeleen perkele!', 'Helvetin helvetti!', 'Voi vittu!', 'Saatanan saatana!', 'Voi helvetin kevät!'],
  },
];

const FRIENDLY = [
  { from: 1, words: ['Hups!', 'Oho.', 'Ai.', 'Hmm…', 'Ups!'] },
  { from: 3, words: ['Voi ei!', 'Pahus!', 'Voi pientä!', 'Höh!', 'Voi rähmä!'] },
  { from: 5, words: ['Voi kehveli!', 'Hitsin pimpula!', 'Voi tavaton!', 'Mitä ihmettä?!', 'Voi kökkö!'] },
  { from: 8, words: ['Voi hyvänen aika!', 'Herttinen sentään!', 'Voi tuhannen tulimmaista!', 'Voi kääk!', 'Kaikkea sitä!'] },
  {
    from: 11,
    words: ['Voi tuhannen tuhatta tulimmaista!', 'Voi pyhä jysäys!', 'Joulupukin parta!', 'Hyvät hyssykät sentään!', 'Voi kuusi kuusta kuusessa!'],
  },
];

const VOCAB = { classic: CLASSIC, friendly: FRIENDLY };
const FINALE = { classic: 'VOI PERKELE!', friendly: 'VOI TUHANNEN TULIMMAISTA!' };

export class Bubbles {
  constructor(container) {
    this.el = document.createElement('div');
    this.el.className = 'bubbles';
    this.el.setAttribute('aria-live', 'polite');
    container.append(this.el);
    this.keepClear = () => []; // screen rects to avoid (set by the game: the hit zone)
    this.mode = 'classic';
    this.reset();
  }

  reset() {
    this.count = 0;
    this.last = '';
    this.el.replaceChildren();
  }

  get tiers() {
    return VOCAB[this.mode] ?? CLASSIC;
  }

  /** 'classic' (swearing) or 'friendly'. */
  setMode(mode) {
    this.mode = mode in VOCAB ? mode : 'classic';
  }

  tierOf(n) {
    let t = 0;
    this.tiers.forEach((tier, k) => {
      if (n >= tier.from) t = k;
    });
    return t;
  }

  /** Another mistake: show the next exclamation. */
  mistake() {
    this.count++;
    const tier = this.tierOf(this.count);
    const words = this.tiers[tier].words.filter((w) => w !== this.last);
    const word = words[Math.floor(Math.random() * words.length)];
    this.last = word;
    this.show(word, tier);
  }

  /** The last word when the working fails. */
  finale() {
    this.show(FINALE[this.mode] ?? FINALE.classic, 4);
  }

  show(word, tier) {
    if (this.el.childElementCount > 5) this.el.firstElementChild.remove();
    const b = document.createElement('div');
    b.className = `bubble tier${tier}`;
    b.style.setProperty('--tilt', `${(Math.random() - 0.5) * (6 + tier * 4)}deg`);
    const text = document.createElement('span');
    text.textContent = word;
    b.append(text);
    for (let k = 0; k < 3; k++) {
      const dot = document.createElement('i');
      dot.className = `trail t${k}`;
      b.append(dot);
    }
    b.addEventListener('animationend', (e) => e.animationName === 'bubble-life' && b.remove());
    b.style.visibility = 'hidden';
    this.el.append(b);
    this.place(b);
    b.style.visibility = '';
  }

  /** Put a bubble somewhere it doesn't hide the hit zone (or the progress bar at the top). */
  place(b) {
    const W = this.el.clientWidth;
    const H = this.el.clientHeight;
    const w = b.offsetWidth + 16; // + room for the tilt and the thought trail
    const h = b.offsetHeight + 34;
    const top = Math.min(90, H * 0.18);
    const avoid = this.keepClear();
    const overlap = (x, y) =>
      avoid.reduce((sum, r) => sum + Math.max(0, Math.min(x + w, r.x1) - Math.max(x, r.x0)) * Math.max(0, Math.min(y + h, r.y1) - Math.max(y, r.y0)), 0);
    let best = null;
    for (let k = 0; k < 24; k++) {
      const x = 6 + Math.random() * Math.max(0, W - w - 12);
      const y = top + Math.random() * Math.max(0, H - h - top - 6);
      const o = overlap(x, y);
      if (!best || o < best.o) best = { x, y, o };
      if (o === 0) break;
    }
    b.style.left = `${best.x}px`;
    b.style.top = `${best.y}px`;
  }
}
