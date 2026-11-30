// Instrument geometry in "instrument units" (landscape: bass strings on top).

export const W = 1040;
export const H = 640;

const N = 39;
const Y0 = 58;
const DY = 13.9;

export function buildGeometry(model) {
  if (model && !model.levers) return buildSmallGeometry(model.strings.length);
  const strings = [];
  for (let i = 0; i < N; i++) {
    const y = Y0 + i * DY;
    strings.push({
      i,
      x1: 74 + i * 2.2, // hitch pin end (straight edge)
      x2: 930 - i * 16, // tuning pin end (diagonal edge)
      y,
      bladeX: 930 - i * 16 - 26, // sharpening blade of the lever mechanism
      wound: i < 12, // bass strings are copper-wound
    });
  }
  const diag = (y) => 930 - ((y - Y0) / DY) * 16 + 42;
  const body = [
    [34, 26],
    [diag(26), 26],
    [diag(H - 22), H - 22],
    [34, H - 22],
  ];
  // the 7 lever slides sit in the open triangle beyond the diagonal
  const levers = [];
  const lx0 = 702;
  const ldx = 46;
  for (let l = 0; l < 7; l++) {
    levers.push({ letter: l, x: lx0 + l * ldx, yTop: 470, yBot: 556, w: 26 });
  }
  return { W, H, strings, spacing: DY, body, levers, soundhole: { x: 330, y: 300, r: 46 } };
}

/** A small kantele (5–15 strings): a wing-shaped body, no levers, no soundhole on top. */
function buildSmallGeometry(n) {
  const dy = n <= 5 ? 40 : 32; // string spacing
  const y0 = 64;
  const h = Math.round(y0 * 2 + (n - 1) * dy);
  const w = 900;
  const slant = n <= 5 ? 46 : 30; // how much shorter each higher string is
  const strings = [];
  for (let i = 0; i < n; i++) {
    const x2 = 700 - i * slant;
    strings.push({ i, x1: 110, x2, y: y0 + i * dy, bladeX: x2 - 10, wound: false });
  }
  const top = 18;
  const bottom = h - 18;
  const xTop = strings[0].x2 + 60;
  // the wing sweeps out past the tuning pins to a point on the treble side
  const xBottom = xTop + 120;
  const body = [
    [40, top + 10],
    [64, top],
    [xTop, top],
    [xBottom, bottom],
    [64, bottom],
    [40, bottom - 10],
  ];
  return { W: w, H: h, strings, spacing: dy, body, levers: [], soundhole: null, small: true };
}
