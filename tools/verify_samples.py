"""Re-measure every rendered sample and report its deviation from the target pitch (A=440 12-TET)."""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import build_samples as B  # noqa: E402

lib = B.OUT
man = json.loads((lib / "manifest.json").read_text(encoding="utf-8"))
worst = 0
rows = []
for s in man["strings"]:
    for kind, files, target in (("nat", s["naturals"], s["midi"]), ("lev", s["levered"], s["leverMidi"])):
        devs = []
        for fn in files:
            y = B.decode(lib / fn)
            on = int(np.argmax(np.abs(y) > 0.05 * np.abs(y).max()))
            a, b = on + int(0.15 * B.SR), min(len(y), on + int(1.2 * B.SR))
            f, _ = B.yin(y[a:b])
            f = B.refine(y[a:b], f)
            devs.append(B.cents(f, target))
        worst = max(worst, max(abs(d) for d in devs))
        rows.append(f"{s['note']:4s} {kind} -> {B.note_name(target):4s} " + " ".join(f"{d:+5.1f}" for d in devs))
print("\n".join(rows))
print(f"worst deviation: {worst:.1f} cents")
