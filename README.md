# Kantelekone

A playable Koistinen concert kantele in the browser: 39 strings (G1–C7) with 7 note-name levers, sampled from a real instrument. The interface is in Finnish.

**Play it:** https://zersiax.github.io/kantelekone/

## Playing

| | |
|---|---|
| **Touch / mouse** | Tap a string to pluck it, or drag across strings for a glissando. |
| **Levers** | Slide or tap a lever in the lever panel: up raises that note name a semitone in every octave. **Vivut alas** resets them all. |
| **Keyboard** | `Z`-row G1–B2 · `A`-row C3–F4 · `Q`-row G4–D6 · `1–6` E6–C7. `Shift+1…7` levers C…B · `Shift+0` all down · `Space` damps. **Näppäimet** shows the keys on the strings. |
| **MIDI** | **Yhdistä MIDI**: note-on plucks, and sharps switch the matching lever. The sustain pedal and all-notes-off damp the strings. |

On a portrait screen, the instrument is turned so the bass is on the left.

## Instruments

Besides the 39-string concert kantele, there are 5- and 9-string kanteles in D minor and D major. They have no levers and play from the same samples.

## Demo

Choose a song and press **▶ Soita** (`Shift+P`). The kantele plays it itself, moving the levers as it goes, and you can play along.

## Loitsu

**✦ Loitsu** (`Shift+L`, `Esc` stops) is a rune-singing minigame. A shaman drum keeps the beat while runes travel along their strings to the hit line, and you pluck each string as its rune arrives. Notes in time fill the spell's power bar, and mistakes drain it (with increasingly salty thought bubbles). Two rounds are in D; for the third, in E, you raise the F lever. Fill the bar to complete the spell.

- **Difficulty:** Oppipoika (72 BPM), Runonlaulaja (92) or Tietäjä (116).
- **Kiroilu:** Klassinen (real Finnish swearing) or Lempeä (family-friendly).
- On phones, the view zooms in on the strings the game uses.

## Spells of Väinämöinen

| Spell | Key | |
|---|---|---|
| **Luolakaiku** (Cave Echo) | `Shift+E` | A dark stone-hall reverb with echoes off the far walls. |
| **Linnunlaulu** (Birdsong) | `Shift+B` | Live birdsong from [birdsong.fm](https://www.birdsong.fm/) (about 58 MB an hour while on), or a synthesised forest when offline. |
| **Revontulet** (Northern Lights) | `Shift+N` | The background becomes a looping aurora video. |

## Credits

- Samples recorded from my own [Koistinen](https://www.koistinenkantele.com/) concert kantele.
- *Tonttu*: music by Lyyli Wartiovaara-Kallioniemi; lyrics by Viktor Rydberg, Finnish translation by Valter Juva.
- Aurora video: "Aurora Borealis, Northern Lights" by Pixabay user 6696758, [Pixabay Content License](https://pixabay.com/service/license-summary/) ([source](https://pixabay.com/videos/aurora-borealis-northern-lights-90877/)).
- Birdsong: [birdsong.fm](https://www.birdsong.fm/), streamed via radio.co.
