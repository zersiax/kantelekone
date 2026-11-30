// Web MIDI input. Note-on plucks; sharps switch the matching lever. Note-off is ignored. Releasing the sustain pedal (CC64) or
// "all notes off" (CC120/123) damps the strings.

export async function bindMidi(instrument, onStatus) {
  if (!navigator.requestMIDIAccess) {
    onStatus({ state: 'unsupported' });
    return;
  }
  let access;
  try {
    access = await navigator.requestMIDIAccess({ sysex: false });
  } catch (err) {
    onStatus({ state: 'denied', error: err });
    return;
  }
  const attach = () => {
    const names = [];
    for (const input of access.inputs.values()) {
      input.onmidimessage = onMessage;
      if (input.state === 'connected') names.push(input.name);
    }
    onStatus({ state: names.length ? 'connected' : 'no-devices', names });
  };
  let pedal = false;
  function onMessage({ data }) {
    const [st, d1, d2] = data;
    const type = st & 0xf0;
    if (type === 0x90 && d2 > 0) {
      instrument.playMidiNote(d1, d2 / 127, 'midi');
    } else if (type === 0xb0) {
      if (d1 === 64) {
        const down = d2 >= 64;
        if (pedal && !down) instrument.damp();
        pedal = down;
      } else if (d1 === 120 || d1 === 123) {
        instrument.damp();
      }
    }
  }
  access.onstatechange = attach;
  attach();
}
