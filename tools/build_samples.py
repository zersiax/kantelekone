"""
Build the kantele sample library from the raw recording.

Pipeline
  1. decode the recording (ffmpeg) to mono float 48 kHz
  2. detect plucks (spectral-flux peaks that also show a clear level jump)
  3. measure f0 per pluck (YIN for the period, refined on the strongest harmonic)
  4. assign each pluck to one of the 39 diatonic strings (G1..C7)
  5. grade every take and dismiss flubs (non-string pitch, unstable pitch,
     double plucks / handling noise, too short a ring, too quiet)
  6. keep the best N takes per string as round-robins, retune each to exact
     A=440 equal temperament and render a +1 semitone (lever) version
  7. write MP3s + samples/manifest.json + samples/report.txt
"""
import json
import subprocess
import sys
from fractions import Fraction
from pathlib import Path

import numpy as np
from scipy.ndimage import maximum_filter
from scipy.signal import resample_poly, stft, butter, sosfiltfilt

SR = 48000
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "samples"
MAX_RR = 4

# Takes rejected by ear, by start time in the recording (seconds, matched within 50 ms)
EXCLUDE = {
    443.21: "speech over the ring",
}

NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
DIATONIC = {0, 2, 4, 5, 7, 9, 11}
# 39 strings: G1 (midi 31) .. C7 (midi 96), C major
STRINGS = [m for m in range(31, 97) if m % 12 in DIATONIC]
assert len(STRINGS) == 39


def note_name(m):
    return f"{NAMES[m % 12]}{m // 12 - 1}"


def file_name(m):
    return note_name(m).replace("#", "s")


def decode(path):
    raw = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(path), "-map", "0:a:0",
         "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
        check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def encode_mp3(y, path):
    pcm = np.clip(y, -1, 1).astype(np.float32).tobytes()
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "f32le", "-ar", str(SR), "-ac", "1",
         "-i", "-", "-c:a", "libmp3lame", "-b:a", "128k", str(path)],
        input=pcm, check=True)


# ---------------------------------------------------------------- detection
HOP = 240  # 5 ms


def analyse(x):
    env = np.sqrt(np.convolve(x ** 2, np.ones(HOP) / HOP, mode="same")[::HOP] + 1e-14)
    edb = 20 * np.log10(env)
    _, _, Z = stft(x, fs=SR, nperseg=2048, noverlap=2048 - HOP, boundary=None, padded=False)
    lm = np.log1p(np.abs(Z) * 100)
    flux = np.concatenate([[0], np.maximum(0, np.diff(lm, axis=1)).sum(axis=0)])
    flux = np.concatenate([np.zeros(2048 // 2 // HOP), flux])
    flux = np.pad(flux, (0, max(0, len(edb) - len(flux))))[: len(edb)]
    return edb, flux


def detect_plucks(edb, flux):
    floor = np.percentile(edb, 10)
    peaks = np.where((maximum_filter(flux, size=21) == flux) & (flux > 3))[0]
    plucks = []
    for c in peaks:
        pre = edb[max(0, c - 14): max(1, c - 4)].mean()
        post = edb[c: c + 20].max()
        jump = post - pre
        if jump < 6 or post < floor + 20:
            continue
        if plucks and c - plucks[-1]["fr"] < 16:
            if jump > plucks[-1]["jump"]:
                plucks[-1] = dict(fr=int(c), jump=float(jump))
            continue
        plucks.append(dict(fr=int(c), jump=float(jump)))
    # weaker transients (handling noise, string touches) that cut a take short
    blips = np.where((maximum_filter(flux, size=11) == flux) & (flux > 6))[0]
    return plucks, blips, floor


# ---------------------------------------------------------------- pitch
def yin(seg, fmin=40, fmax=2400, th=0.12):
    seg = seg - seg.mean()
    n = len(seg)
    tmax = min(int(SR / fmin), n // 2)
    w = n - tmax
    tmin = int(SR / fmax)
    L = 1 << int(np.ceil(np.log2(n + w)))
    r = np.fft.irfft(np.fft.rfft(seg, L) * np.conj(np.fft.rfft(seg[:w], L)), L)[:tmax]
    cs = np.concatenate([[0], np.cumsum(seg ** 2)])
    taus = np.arange(tmax)
    d = cs[w] + (cs[taus + w] - cs[taus]) - 2 * r
    d[0] = 0
    cm = np.ones(tmax)
    cm[1:] = d[1:] * np.arange(1, tmax) / np.maximum(np.cumsum(d[1:]), 1e-12)
    below = np.where(cm[tmin:tmax - 1] < th)[0]
    if len(below):
        k = tmin + below[0]
        while k + 1 < tmax and cm[k + 1] < cm[k]:
            k += 1
    else:
        k = tmin + int(np.argmin(cm[tmin:tmax - 1]))
    a, b, c = cm[k - 1], cm[k], cm[k + 1]
    den = a - 2 * b + c
    p = 0.5 * (a - c) / den if den else 0
    return SR / (k + p), 1 - cm[k]


def refine(seg, f0):
    """Refine f0 on the strongest of the first 6 harmonics of a long, padded FFT."""
    S = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), 1 << 20))
    df = SR / (1 << 20)
    best = None
    for h in range(1, 7):
        fc = f0 * h
        if fc > 9000:
            break
        lo, hi = int(fc * 0.985 / df), int(fc * 1.015 / df) + 1
        k = lo + int(np.argmax(S[lo:hi]))
        if best is None or S[k] > best[0]:
            best = (S[k], k, h)
    _, k, h = best
    a, b, c = np.log(S[k - 1:k + 2] + 1e-12)
    p = 0.5 * (a - c) / (a - 2 * b + c)
    return (k + p) * df / h


def cents(f, midi):
    return 1200 * np.log2(f / (440 * 2 ** ((midi - 69) / 12)))


def to_midi(f):
    return 69 + 12 * np.log2(f / 440)


# ---------------------------------------------------------------- main
def main(src):
    x = decode(src)
    # gentle rumble filter (handling thumps); kantele fundamentals start at 49 Hz
    x = sosfiltfilt(butter(2, 32, "highpass", fs=SR, output="sos"), x)
    edb, flux = analyse(x)
    plucks, blips, floor = detect_plucks(edb, flux)

    takes = []
    for i, p in enumerate(plucks):
        c = p["fr"]
        nxt = plucks[i + 1]["fr"] if i + 1 < len(plucks) else len(edb)
        s = c * HOP
        # cut point: next pluck or the next unrelated transient
        cut = nxt
        later = blips[(blips > c + 30) & (blips < nxt)]  # ignore first 150 ms (pluck itself)
        rejects = []
        if len(later):
            cut = int(later[0])
        gap = (cut - c) * HOP / SR

        a = s + int(0.15 * SR)
        b = min(cut * HOP - int(0.03 * SR), s + int(1.2 * SR))
        if b - a < int(0.12 * SR):
            b = a + int(0.12 * SR)
            rejects.append("too short to measure")
        f_yin, conf = yin(x[a:b])
        f0 = refine(x[a:b], f_yin)
        # pitch stability: early vs. late half
        mid = (a + b) // 2
        f_e = refine(x[a:mid], f0) if mid - a > 2048 else f0
        f_l = refine(x[mid:b], f0) if b - mid > 2048 else f0
        drift = 1200 * np.log2(f_l / f_e)

        m_float = to_midi(f0)
        string = min(STRINGS, key=lambda m: abs(m - m_float))
        dev = cents(f0, string)
        peak = float(edb[c: c + 20].max())

        if abs(dev) > 65:
            rejects.append(f"pitch {note_name(int(round(m_float)))} {dev:+.0f}c is not a string")
        # lower YIN confidence threshold for the bass
        if conf < (0.6 if string < 40 else 0.75):
            rejects.append(f"low periodicity {conf:.2f}")
        if abs(drift) > 15:
            rejects.append(f"pitch drift {drift:+.0f}c")
        min_ring = 1.0 if string >= 84 else 1.6
        if gap < min_ring:
            rejects.append(f"rings only {gap:.2f}s before next sound")
        if peak < floor + 32:
            rejects.append(f"too quiet ({peak:.0f} dB)")

        takes.append(dict(t=round(s / SR, 3), start=s, end=cut * HOP, string=string, f0=round(float(f0), 3),
                          cents=round(float(dev), 1), conf=round(float(conf), 3), drift=round(float(drift), 1),
                          peak=round(peak, 1), gap=round(gap, 2), rejects=rejects))

    for t in takes:
        for at, why in EXCLUDE.items():
            if abs(t["t"] - at) < 0.05:
                t["rejects"].append(f"excluded: {why}")

    # a string's takes must agree with each other: reject outliers > 12c from the string median
    by_string = {m: [t for t in takes if t["string"] == m and not t["rejects"]] for m in STRINGS}
    for m, ts in by_string.items():
        if len(ts) >= 3:
            med = np.median([t["cents"] for t in ts])
            for t in ts:
                if abs(t["cents"] - med) > 12:
                    t["rejects"].append(f"{t['cents'] - med:+.0f}c off this string's other takes")

    OUT.mkdir(exist_ok=True)
    for old in OUT.glob("*.mp3"):
        old.unlink()

    manifest = dict(
        source=Path(src).name, sampleRate=SR, tuning="A4=440 Hz, 12-TET",
        lever="each lever raises every string of its note name by one semitone",
        strings=[])
    target_rms_db = -20.0
    for idx, m in enumerate(STRINGS):
        good = [t for t in takes if t["string"] == m and not t["rejects"]]
        # rank: ring length (capped), loudness, low drift
        good.sort(key=lambda t: (-min(t["gap"], 4.0), -t["peak"], abs(t["drift"])))
        keep = good[:MAX_RR]
        for t in good[MAX_RR:]:
            t["rejects"].append("spare (round-robin full)")
        entry = dict(index=idx, midi=m, note=note_name(m), leverMidi=m + 1, leverNote=note_name(m + 1),
                     naturals=[], levered=[], takes=[])
        max_len = float(np.interp(m, [31, 60, 96], [9.0, 6.0, 3.0]))
        for r, t in enumerate(keep):
            t["kept"] = True
            s0 = max(0, t["start"] - int(0.004 * SR))
            e0 = min(t["end"] - int(0.03 * SR), t["start"] + int(max_len * SR))
            y = x[s0:e0].copy()
            # trim tail once it sinks into the noise floor
            env = 20 * np.log10(np.sqrt(np.convolve(y ** 2, np.ones(HOP) / HOP, "same")[::HOP]) + 1e-12)
            pk = int(np.argmax(env))
            quiet = np.where(env[pk:] < floor + 6)[0]
            if len(quiet):
                y = y[: (pk + quiet[0]) * HOP + int(0.05 * SR)]
            # loudness normalise on the first 400 ms of the note
            att = y[: int(0.4 * SR)]
            g = 10 ** ((target_rms_db - 20 * np.log10(np.sqrt((att ** 2).mean()) + 1e-12)) / 20)
            y *= g
            if np.abs(y).max() > 0.95:
                y *= 0.95 / np.abs(y).max()
            # fades
            fi = int(0.002 * SR)
            y[:fi] *= np.linspace(0, 1, fi)
            fo = min(int(0.35 * SR), len(y) // 4)
            y[-fo:] *= np.cos(np.linspace(0, np.pi / 2, fo)) ** 2

            def shift(sig, ratio):
                # playing faster by `ratio` raises pitch by `ratio`; resample to len/ratio
                fr = Fraction(1 / ratio).limit_denominator(2000)
                return resample_poly(sig, fr.numerator, fr.denominator, window=("kaiser", 8.0))

            tune = 2 ** (-t["cents"] / 1200)
            nat = shift(y, tune)
            lev = shift(y, tune * 2 ** (1 / 12))
            fn_n = f"{idx:02d}_{file_name(m)}_rr{r + 1}.mp3"
            fn_l = f"{idx:02d}_{file_name(m)}_lever_{file_name(m + 1)}_rr{r + 1}.mp3"
            encode_mp3(nat, OUT / fn_n)
            encode_mp3(lev, OUT / fn_l)
            entry["naturals"].append(fn_n)
            entry["levered"].append(fn_l)
            entry["takes"].append(dict(sourceTime=t["t"], measuredHz=t["f0"], correctionCents=-t["cents"],
                                       sourcePeakDb=t["peak"],
                                       seconds=round(len(nat) / SR, 2)))
        manifest["strings"].append(entry)

    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")

    # human-readable report
    lines = [f"source: {src}", f"plucks detected: {len(takes)}",
             f"kept: {sum(1 for t in takes if t.get('kept'))}", ""]
    lines.append("per string (kept takes / candidates, measured tuning vs A440):")
    for e in manifest["strings"]:
        cand = [t for t in takes if t["string"] == e["midi"]]
        devs = [-tk["correctionCents"] for tk in e["takes"]]
        lines.append(f"  {e['index']:2d} {e['note']:4s} {len(e['naturals'])} / {len(cand):2d}   "
                     + (f"{np.mean(devs):+6.1f}c" if devs else "   MISSING"))
    lines.append("")
    lines.append("all takes:")
    for t in takes:
        status = "KEEP" if t.get("kept") else "drop"
        why = "; ".join(t["rejects"])
        lines.append(f"  {t['t']:8.2f}s {status} {note_name(t['string']):4s} {t['f0']:8.2f}Hz {t['cents']:+6.1f}c "
                     f"drift{t['drift']:+5.1f} conf{t['conf']:.2f} pk{t['peak']:6.1f} ring{t['gap']:5.2f}s  {why}")
    (OUT / "report.txt").write_text("\n".join(lines), encoding="utf-8")
    print("\n".join(lines[: 45]))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "29 Nov at 14-29.m4a"))
