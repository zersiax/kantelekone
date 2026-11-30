// The instruments: MIDI note numbers per string, lowest first. Small kanteles have no
// levers and play from the concert kantele's samples.

const DIATONIC = [0, 2, 4, 5, 7, 9, 11];
const concertStrings = [];
for (let m = 31; m <= 96; m++) if (DIATONIC.includes(m % 12)) concertStrings.push(m);

export const MODELS = [
  {
    id: 'concert',
    name: 'Konserttikantele (39)',
    subtitle: '39-kielinen konserttikantele',
    strings: concertStrings,
    levers: true,
  },
  {
    id: 'k5-minor',
    flats: true, // spell B♭, not A♯
    name: '5-kielinen, D-molli',
    subtitle: '5-kielinen kantele, D-molli',
    strings: [62, 64, 65, 67, 69],
    levers: false,
  },
  {
    id: 'k5-major',
    name: '5-kielinen, D-duuri',
    subtitle: '5-kielinen kantele, D-duuri',
    strings: [62, 64, 66, 67, 69],
    levers: false,
  },
  {
    id: 'k9-minor',
    flats: true, // spell B♭, not A♯
    name: '9-kielinen, D-molli',
    subtitle: '9-kielinen kantele, D-molli',
    strings: [57, 62, 64, 65, 67, 69, 70, 74, 76],
    levers: false,
  },
  {
    id: 'k9-major',
    name: '9-kielinen, D-duuri',
    subtitle: '9-kielinen kantele, D-duuri',
    strings: [57, 62, 64, 66, 67, 69, 71, 74, 76],
    levers: false,
  },
];

export const DEFAULT_MODEL = 'concert';

export const modelById = (id) => MODELS.find((m) => m.id === id) ?? MODELS[0];

/** MIDI notes of the 39 recorded concert strings (the sample library's string order). */
export const SAMPLE_STRINGS = concertStrings;
