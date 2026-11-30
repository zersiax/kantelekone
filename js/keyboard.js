// Computer-keyboard mapping (physical key positions via KeyboardEvent.code, so it works
// on QWERTY, AZERTY, Dvorak... alike). Bass on the bottom row, treble on the number row:
//
//   1 2 3 4 5 6                 -> E6 F6 G6 A6 B6 C7
//   Q W E R T Y U I O P Å ¨     -> G4 .. D6      (US: [ ])
//   A S D F G H J K L Ö Ä       -> C3 .. F4      (Finnish layout shown; US: ; ')
//   Z X C V B N M , . -         -> G1 .. B2      (US: /)
//
//   Shift + 1..7  toggle levers C D E F G A B      Space  damp all strings
//   Shift + 0     reset all levers to natural
//   Shift + E / B toggle the Cave Echo / Birdsong spells (passed in as `shortcuts`)

const ROWS = [
  ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
  ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'],
  ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight'],
  ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'],
];
const CODES = ROWS.flat();
// small kanteles (no levers): the home row, lowest string on A
const SMALL = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote'];

/** The key for each string of the current instrument, as KeyboardEvent.code values. */
export function keyCodes(model) {
  return model && !model.levers ? SMALL.slice(0, model.strings.length) : CODES;
}

// what the punctuation keys print on a Finnish/Swedish keyboard (the fallback labels)
const FINNISH = { Comma: ',', Period: '.', Slash: '-', Semicolon: 'Ö', Quote: 'Ä', BracketLeft: 'Å', BracketRight: '¨' };

/**
 * Labels for the keys, string by string. Uses the user's real keyboard layout when the
 * browser can tell (Keyboard API: Chrome/Edge, https or localhost only), else Finnish.
 */
export async function keyLabels(codes = CODES) {
  let layout = null;
  try {
    layout = await navigator.keyboard?.getLayoutMap?.();
  } catch {}
  return codes.map((c) => {
    const real = layout?.get(c);
    if (real && real.length <= 2) return real.toUpperCase();
    return FINNISH[c] ?? c.replace(/^Key|^Digit/, '');
  });
}

export function bindKeyboard(instrument, { onGesture, shortcuts = {} } = {}) {
  window.addEventListener('keydown', (ev) => {
    const tag = ev.target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    // lever switches have their own Space/Enter handling while focused
    if (ev.target?.getAttribute?.('role') === 'switch' && (ev.code === 'Space' || ev.code === 'Enter')) return;

    if (ev.shiftKey && /^Digit[0-7]$/.test(ev.code)) {
      ev.preventDefault();
      if (ev.repeat) return;
      onGesture?.();
      const n = Number(ev.code.slice(5));
      if (n === 0) instrument.resetLevers();
      else instrument.toggleLever(n - 1);
      return;
    }
    const shortcut = shortcuts[`${ev.shiftKey ? 'Shift+' : ''}${ev.code}`];
    if (shortcut) {
      ev.preventDefault();
      if (ev.repeat) return;
      onGesture?.();
      shortcut();
      return;
    }
    if (ev.code === 'Space') {
      ev.preventDefault();
      instrument.damp();
      return;
    }
    const i = keyCodes(instrument.model).indexOf(ev.code);
    if (i < 0 || ev.shiftKey) return;
    ev.preventDefault();
    if (ev.repeat) return;
    onGesture?.();
    instrument.pluck(i, { velocity: 0.72 * (0.95 + Math.random() * 0.1), position: 0.22, source: 'keyboard' });
  });
}
