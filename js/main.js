import { Instrument, LETTERS } from './instrument.js';
import { AudioEngine } from './audio.js';
import { KanteleView } from './view.js';
import { bindKeyboard, keyCodes, keyLabels } from './keyboard.js';
import { MODELS, modelById } from './models.js';
import { bindMidi } from './midi.js';
import { CaveEcho } from './spells/cave-echo.js';
import { Birdsong } from './spells/birdsong.js';
import { NorthernLights } from './spells/northern-lights.js';
import { SongPlayer } from './player.js';
import { loadSong } from './songs.js';
import { RuneGame } from './game/game.js';

const $ = (s) => document.querySelector(s);
const MODEL_KEY = 'kantelekone.model';
const savedModel = (() => {
  try {
    return modelById(localStorage.getItem(MODEL_KEY)).id;
  } catch {
    return undefined;
  }
})();
const inst = new Instrument(savedModel);
const engine = new AudioEngine();
const view = new KanteleView($('#kantele'), inst, engine);
const status = $('#status');

// ---- wiring: the model drives audio and view
inst.addEventListener('pluck', (e) => engine.pluck(e.detail));
inst.addEventListener('damp', (e) => (e.detail.index == null ? engine.dampAll() : engine.release(e.detail.index)));
inst.addEventListener('lever', (e) => {
  const { letter, on, mute, delay } = e.detail;
  const named = inst.strings.filter((s) => s.letter === letter).map((s) => s.index);
  const at = engine.ctx.currentTime + Math.max(0, delay - 0.015);
  if (mute) named.forEach((i) => engine.release(i, at, 0.02));
  else engine.bend(named, on);
  const sw = switches[letter];
  sw.setAttribute('aria-checked', String(on));
  sw.textContent = `${LETTERS[letter]} ${on ? 'ylös' : 'alas'}`;
});

// ---- audio unlock + loading
const gesture = () => engine.resume();
view.onUserGesture = gesture;
let loaded = false;
const start = $('#start');
const loading = engine
  .load('samples', (done, total) => {
    status.textContent = `Ladataan kieliä… ${Math.round((done / total) * 100)}%`;
    $('#start-progress').style.width = `${(done / total) * 100}%`;
  })
  .then(() => {
    loaded = true;
    status.textContent = 'Valmis';
    $('#start-label').textContent = 'Napauta ja soita';
  })
  .catch((err) => {
    console.error(err);
    status.textContent = 'Näytteiden lataus epäonnistui';
  });
start.addEventListener('click', async () => {
  await gesture();
  start.hidden = true;
  if (!loaded) await loading;
  view.canvas.focus();
});

// ---- spells of Väinämöinen
const spells = {
  cave: { spell: new CaveEcho(engine), button: $('#spell-cave'), slider: $('#cave-amount'), set: 'setAmount' },
  birds: { spell: new Birdsong(engine), button: $('#spell-birds'), slider: $('#birds-level'), set: 'setLevel' },
  aurora: { spell: new NorthernLights($('#sky')), button: $('#spell-aurora'), slider: $('#aurora-amount'), set: 'setAmount' },
};
const SAVE_KEY = 'kantelekone.spells';
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(SAVE_KEY)) || {};
  } catch {
    return {};
  }
})();
const save = () => {
  try {
    const state = {};
    for (const [k, s] of Object.entries(spells)) state[k] = { on: s.spell.enabled, value: Number(s.slider.value) };
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {}
};
const setSpell = (key, on) => {
  const s = spells[key];
  on ? s.spell.enable() : s.spell.disable();
  s.button.setAttribute('aria-pressed', String(on));
  save();
};
const toggleSpell = (key) => setSpell(key, !spells[key].spell.enabled);
for (const [key, s] of Object.entries(spells)) {
  if (saved[key]?.value != null) s.slider.value = saved[key].value;
  s.spell[s.set](Number(s.slider.value));
  s.button.addEventListener('click', () => {
    gesture();
    toggleSpell(key);
  });
  s.slider.addEventListener('input', () => {
    s.spell[s.set](Number(s.slider.value));
    save();
  });
}
// spells that were on last time come back once audio is unlocked
start.addEventListener('click', () => {
  for (const key of Object.keys(spells)) if (saved[key]?.on) setSpell(key, true);
});

// ---- demo songs
const player = new SongPlayer(inst, engine);
const songSelect = $('#song');
const playBtn = $('#play');
let songList = [];
fetch('songs/songs.json')
  .then((r) => r.json())
  .then((list) => {
    songList = list;
    for (const s of list) songSelect.append(new Option(s.title, s.id));
  })
  .catch((err) => console.error('songs/songs.json', err));

const togglePlay = async () => {
  if (player.playing) return player.stop();
  const entry = songList.find((s) => s.id === songSelect.value);
  if (!entry) return;
  ensureConcert(entry.title);
  await gesture();
  if (!loaded) await loading;
  try {
    const song = await loadSong(`songs/${entry.file}`, entry.arrange);
    song.title ??= entry.title;
    song.credit ??= entry.credit;
    player.play(song);
  } catch (err) {
    console.warn(err);
    status.textContent = `Kappaleen ${entry.title} soitto epäonnistui: ${err.message}`;
  }
};
playBtn.addEventListener('click', togglePlay);
player.addEventListener('start', (e) => {
  playBtn.textContent = '■ Pysäytä';
  playBtn.setAttribute('aria-pressed', 'true');
  status.textContent = `Soitetaan: ${e.detail.title}${e.detail.credit ? ` · ${e.detail.credit}` : ''}`;
});
player.addEventListener('stop', () => {
  playBtn.textContent = '▶ Soita';
  playBtn.setAttribute('aria-pressed', 'false');
  status.textContent = 'Valmis';
});

// ---- Loitsu minigame
const game = new RuneGame({ instrument: inst, engine, view, stage: $('.stage') });
const gameBtn = $('#loitsu');
const toggleGame = async () => {
  if (game.state !== 'idle') return game.stop();
  player.stop();
  ensureConcert('Loitsu');
  await gesture();
  if (!loaded) await loading;
  view.canvas.focus();
  await game.start().catch((err) => {
    console.error(err);
    status.textContent = `Loitsun aloitus epäonnistui: ${err.message}`;
  });
};
gameBtn.addEventListener('click', toggleGame);

// difficulty slider
const diffSlider = $('#difficulty');
const diffName = $('#difficulty-name');
const DIFF_KEY = 'kantelekone.difficulty';
const showDifficulty = () => {
  const { name, bpm } = game.level();
  diffName.textContent = name;
  diffSlider.setAttribute('aria-valuetext', `${name}, ${bpm} lyöntiä minuutissa`);
  diffSlider.title = `${name} · ${bpm} BPM`;
};
game.loadConfig().then((cfg) => {
  const steps = cfg.difficulties ?? [];
  diffSlider.max = String(Math.max(0, steps.length - 1));
  let stored = null;
  try {
    stored = localStorage.getItem(DIFF_KEY);
  } catch {}
  if (stored != null && Number(stored) < steps.length) game.setDifficulty(Number(stored));
  diffSlider.value = String(game.difficulty);
  showDifficulty();
});
diffSlider.addEventListener('input', () => {
  game.setDifficulty(Number(diffSlider.value));
  showDifficulty();
  try {
    localStorage.setItem(DIFF_KEY, diffSlider.value);
  } catch {}
});
// swearing toggle
const swearBtn = $('#swearing');
const SWEAR_KEY = 'kantelekone.swearing';
const setSwearing = (mode) => {
  game.bubbles.setMode(mode);
  const classic = mode === 'classic';
  swearBtn.setAttribute('aria-checked', String(classic));
  swearBtn.textContent = `Kiroilu: ${classic ? 'Klassinen' : 'Lempeä'}`;
  try {
    localStorage.setItem(SWEAR_KEY, mode);
  } catch {}
};
try {
  setSwearing(localStorage.getItem(SWEAR_KEY) === 'friendly' ? 'friendly' : 'classic');
} catch {
  setSwearing('classic');
}
swearBtn.addEventListener('click', () => setSwearing(game.bubbles.mode === 'classic' ? 'friendly' : 'classic'));

game.addEventListener('start', () => {
  gameBtn.textContent = '■ Lopeta';
  gameBtn.setAttribute('aria-pressed', 'true');
  const { name, bpm } = game.level();
  status.textContent = `Loitsu (${name}, ${bpm} BPM): soita hehkuvat riimut kielillään rummun tahdissa (Esc lopettaa)`;
  diffSlider.disabled = true;
});
game.addEventListener('finish', (e) => {
  const { outcome, stats } = e.detail;
  const words = { success: 'Loitsu onnistui', fail: 'Loitsu epäonnistui', fizzle: 'Voima ei riittänyt', abort: 'Keskeytetty' };
  status.textContent = `${words[outcome]} · ${stats.hits} osumaa (${stats.perfect} täydellistä), ${stats.mistakes} väärää, ${stats.misses} ohi`;
});
game.addEventListener('end', () => {
  gameBtn.textContent = '✦ Loitsu';
  gameBtn.setAttribute('aria-pressed', 'false');
  diffSlider.disabled = false;
});
player.addEventListener('start', () => game.stop());
window.addEventListener('keydown', (e) => e.key === 'Escape' && game.state !== 'idle' && !document.querySelector('.yt-modal') && game.stop());

// ---- compact menu (small screens)
const menuBtn = $('#menu');
const setMenu = (open) => {
  document.body.classList.toggle('menu-open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
  menuBtn.textContent = open ? '✕ Sulje' : '☰ Valikko';
};
menuBtn.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
// starting something hands the screen back to the instrument
player.addEventListener('start', () => setMenu(false));
game.addEventListener('start', () => setMenu(false));
window.addEventListener('keydown', (e) => e.key === 'Escape' && document.body.classList.contains('menu-open') && setMenu(false));

// ---- keyboard
bindKeyboard(inst, {
  onGesture: gesture,
  shortcuts: {
    'Shift+KeyE': () => toggleSpell('cave'),
    'Shift+KeyB': () => toggleSpell('birds'),
    'Shift+KeyN': () => toggleSpell('aurora'),
    'Shift+KeyP': togglePlay,
    'Shift+KeyL': toggleGame,
  },
});

// ---- accessible lever switches (also mirrored on the canvas)
const leverBox = $('#levers');
const switches = LETTERS.map((L, l) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', 'false');
  b.setAttribute('aria-label', `${L}-vipu (korottaa kaikkia ${L}-kieliä puolisävelaskeleella)`);
  b.title = `Shift+${l + 1}`;
  b.textContent = `${L} alas`;
  b.addEventListener('click', () => {
    gesture();
    inst.toggleLever(l);
  });
  b.addEventListener('focus', () => (view.focusLever = l));
  b.addEventListener('blur', () => (view.focusLever = -1));
  leverBox.append(b);
  return b;
});

// ---- instrument choice
const modelSelect = $('#model');
for (const m of MODELS) modelSelect.append(new Option(m.name, m.id));
const canvasLabel = view.canvas.getAttribute('aria-label');
const showModel = () => {
  const m = inst.model;
  modelSelect.value = m.id;
  $('#model-name').textContent = m.subtitle;
  engine.setTone(m.levers ? 'concert' : 'small');
  leverBox.hidden = !m.levers;
  $('#reset').disabled = !m.levers;
  view.canvas.setAttribute(
    'aria-label',
    m.levers ? canvasLabel : `${m.subtitle}. Soita napauttamalla kieltä tai pyyhkäisemällä kielten yli. Näppäimet A, S, D, F… näppäilevät kieliä matalimmasta alkaen; välilyönti vaimentaa.`,
  );
  if (view.keyLabels) keyLabels(keyCodes(m)).then((l) => (view.keyLabels = l));
};
inst.addEventListener('model', () => {
  showModel();
  try {
    localStorage.setItem(MODEL_KEY, inst.model.id);
  } catch {}
});
modelSelect.addEventListener('change', () => {
  gesture();
  inst.setModel(modelSelect.value);
});
/** Switch to the concert kantele (Loitsu and the demo songs use it). */
const ensureConcert = (what) => {
  if (inst.hasLevers) return;
  inst.setModel('concert');
  status.textContent = `${what} soitetaan konserttikanteleella`;
};

// ---- toolbar
$('#damp').addEventListener('click', () => inst.damp());
$('#reset').addEventListener('click', () => inst.resetLevers());
const names = $('#names');
names.addEventListener('click', () => {
  view.showNames = !view.showNames;
  names.setAttribute('aria-pressed', String(view.showNames));
});
const keys = $('#keys');
keys.addEventListener('click', async () => {
  const show = !view.keyLabels;
  keys.setAttribute('aria-pressed', String(show));
  view.keyLabels = show ? await keyLabels(keyCodes(inst.model)) : null;
});
const midiBtn = $('#midi');
midiBtn.addEventListener('click', () => {
  gesture();
  midiBtn.disabled = true;
  bindMidi(inst, ({ state, names }) => {
    const text = {
      unsupported: 'Selain ei tue MIDIä',
      denied: 'MIDI-lupa evätty',
      'no-devices': 'MIDI: ei laitteita',
      connected: `MIDI: ${names?.join(', ')}`,
    }[state];
    midiBtn.textContent = text;
    midiBtn.disabled = state !== 'denied';
  });
});

// exposed for the console
window.kantele = { instrument: inst, engine, view, spells: { cave: spells.cave.spell, birds: spells.birds.spell, aurora: spells.aurora.spell }, setSpell, player, loadSong, game };

showModel();
