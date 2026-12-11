"""
Audio toolkit shared by the music and sound-effect renderers: FluidSynth rendering, filters, convolution
reverb, loudness, compression, saturation, limiting, MP3 encoding and analysis plots.

Downloaded sources (soundfont, FluidSynth, foley) live in .audio/ at the project root, which git ignores.
"""
from __future__ import annotations

import os
import subprocess

import numpy as np
import pyloudnorm as pyln
import soundfile as sf
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, '.audio')
SF2 = os.path.join(CACHE, 'sf', 'GeneralUser-GS.sf2')
FLUIDSYNTH = os.path.join(CACHE, 'fluidsynth', 'fluidsynth-v2.6.3-win10-x64-cpp11', 'bin', 'fluidsynth.exe')
BUILD = os.path.join(CACHE, 'build')
SR = 44100


# ------------------------------------------------------------------------------------------------ io

def render_midi(mid: str, wav: str, gain: float = 0.45) -> np.ndarray:
    """Render a MIDI file through the soundfont, dry (the mix adds its own reverb). Returns (n, 2) float32."""
    cmd = [FLUIDSYNTH, '-ni', '-q', '-R', '0', '-C', '0', '-g', str(gain), '-r', str(SR), '-O', 'float', '-T', 'wav',
           '-o', 'synth.polyphony=512', '-F', wav, SF2, mid]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    x, sr = sf.read(wav, dtype='float32', always_2d=True)
    assert sr == SR, sr
    return x


def load(path: str, mono: bool = True) -> np.ndarray:
    x, sr = sf.read(path, dtype='float32', always_2d=True)
    if sr != SR:
        x = signal.resample_poly(x, SR, sr, axis=0).astype(np.float32)
    return x.mean(axis=1) if mono else x


def write_mp3(path: str, x: np.ndarray, quality: float = 0.55) -> None:
    """quality: libsndfile compression level, 0 = best/biggest, 1 = smallest."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    sf.write(path, np.clip(x, -1, 1), SR, format='MP3', compression_level=quality, bitrate_mode='VARIABLE')


def db(x: float) -> float:
    return 20 * np.log10(max(x, 1e-12))


def undb(d: float) -> float:
    return 10 ** (d / 20)


# ------------------------------------------------------------------------------------------------ filters

def _sos(kind: str, f, order: int = 2):
    return signal.butter(order, f, btype=kind, fs=SR, output='sos')


def hpf(x, f, order=2):
    return signal.sosfilt(_sos('highpass', f, order), x, axis=0).astype(np.float32)


def lpf(x, f, order=2):
    return signal.sosfilt(_sos('lowpass', f, order), x, axis=0).astype(np.float32)


def bpf(x, lo, hi, order=2):
    return signal.sosfilt(_sos('bandpass', [lo, hi], order), x, axis=0).astype(np.float32)


def shelf_tilt(x, f=800, gain_db=-3.0):
    """Darken (negative) or brighten (positive) everything above f."""
    hi = hpf(x, f, 1)
    return (x + hi * (undb(gain_db) - 1)).astype(np.float32)


# ------------------------------------------------------------------------------------------------ pitch & time

def repitch(x: np.ndarray, ratio: float) -> np.ndarray:
    """Play back `ratio` times faster (pitch up by ratio, shorter), like varying a tape's speed."""
    n = int(len(x) / ratio)
    src = np.arange(n) * ratio
    return np.interp(src, np.arange(len(x)), x).astype(np.float32) if x.ndim == 1 else \
        np.stack([np.interp(src, np.arange(len(x)), x[:, c]) for c in range(x.shape[1])], axis=1).astype(np.float32)


def sweep(x: np.ndarray, r0: float, r1: float, curve: float = 1.0) -> np.ndarray:
    """Tape-speed sweep from rate r0 to r1 across the clip (pitch glide)."""
    n_out = int(len(x) / ((r0 + r1) / 2))
    t = np.linspace(0, 1, n_out) ** curve
    rate = r0 + (r1 - r0) * t
    pos = np.cumsum(rate)
    pos = pos[pos < len(x) - 1]
    return np.interp(pos, np.arange(len(x)), x).astype(np.float32)


def env(n: int, attack: float = 0.002, release: float | None = None, hold: float | None = None, curve: float = 2.0) -> np.ndarray:
    """Attack ramp, then an exponential-ish fade to silence by the end (or after hold+release seconds)."""
    e = np.ones(n, np.float32)
    a = max(1, int(attack * SR))
    e[:a] = np.linspace(0, 1, a)
    if release is not None:
        h = int((hold or 0) * SR)
        r = max(1, int(release * SR))
        tail = np.linspace(1, 0, r) ** curve
        e[h + a:h + a + r] *= tail[:max(0, min(r, n - h - a))]
        e[h + a + r:] = 0
    return e


def trim(x: np.ndarray, thresh_db: float = -48) -> np.ndarray:
    """Drop leading silence below the threshold."""
    mag = np.abs(x if x.ndim == 1 else x.max(axis=1))
    idx = np.argmax(mag > undb(thresh_db) * mag.max())
    return x[idx:]


def fit(x: np.ndarray, n: int) -> np.ndarray:
    """Pad with silence or cut to exactly n samples."""
    if len(x) >= n:
        return x[:n]
    pad = np.zeros((n - len(x),) + x.shape[1:], np.float32)
    return np.concatenate([x, pad])


def layer(*parts, length: float | None = None) -> np.ndarray:
    """Mix (clip, offset_seconds, gain_db) tuples into one mono clip."""
    end = max(int(o * SR) + len(c) for c, o, _ in parts)
    n = int(length * SR) if length else end
    out = np.zeros(max(n, end), np.float32)
    for c, o, g in parts:
        s = int(o * SR)
        out[s:s + len(c)] += c * undb(g)
    return out[:n] if length else out


# ------------------------------------------------------------------------------------------------ dynamics & colour

def tape(x: np.ndarray, drive: float, bias: float = 0.12) -> np.ndarray:
    """Tape-style saturation: an asymmetric soft knee set relative to the signal's own peaks (so the result does
    not depend on input level), then a gentle top-end roll-off. drive 0.2 = warm, 0.5 = clearly driven."""
    if drive <= 0:
        return x
    p = float(np.percentile(np.abs(x), 99.9)) or 1e-6
    g = (0.35 + 1.2 * drive) / p
    y = np.tanh(g * x + bias) - np.tanh(bias)
    y = hpf(y, 12, 1)  # the bias leaves DC behind
    y = lpf(y, 16500 - 5000 * drive, 1)
    rms_in = np.sqrt(np.mean(x.astype(np.float64) ** 2)) + 1e-12
    rms_out = np.sqrt(np.mean(y.astype(np.float64) ** 2)) + 1e-12
    return (y * (rms_in / rms_out)).astype(np.float32)


def crush(x: np.ndarray, bits: int = 10, hold: int = 2) -> np.ndarray:
    """Bit-depth and sample-rate reduction, for grit."""
    q = 2 ** (bits - 1)
    y = np.round(x * q) / q
    if hold > 1:
        idx = (np.arange(len(y)) // hold) * hold
        y = y[idx]
    return y.astype(np.float32)


def compress(x: np.ndarray, thresh_db: float = -20, ratio: float = 2.0, attack: float = 0.02, release: float = 0.25,
             knee_db: float = 6) -> np.ndarray:
    """Gentle RMS compressor (stereo-linked)."""
    mono = x if x.ndim == 1 else x.mean(axis=1)
    p = mono.astype(np.float64) ** 2
    a = np.exp(-1 / (attack * SR))
    r = np.exp(-1 / (release * SR))
    # Separate attack/release smoothing of the power envelope.
    fast = signal.lfilter([1 - a], [1, -a], p)
    slow = signal.lfilter([1 - r], [1, -r], p)
    level = 10 * np.log10(np.maximum(np.maximum(fast, slow), 1e-12))
    over = level - thresh_db
    gain_db = np.where(over <= -knee_db / 2, 0,
                       np.where(over >= knee_db / 2, -over * (1 - 1 / ratio),
                                -((over + knee_db / 2) ** 2) / (2 * knee_db) * (1 - 1 / ratio)))
    g = (10 ** (gain_db / 20)).astype(np.float32)
    return x * (g if x.ndim == 1 else g[:, None])


def limit(x: np.ndarray, ceiling_db: float = -1.5, lookahead: float = 0.004, release: float = 0.06) -> np.ndarray:
    """Look-ahead peak limiter: gain dips before a peak arrives, holds, then eases back."""
    from scipy.ndimage import maximum_filter1d, minimum_filter1d, uniform_filter1d
    ceil = undb(ceiling_db)
    mag = np.abs(x).max(axis=1) if x.ndim > 1 else np.abs(x)
    la = max(1, int(lookahead * SR))
    want = np.minimum(1.0, ceil / np.maximum(maximum_filter1d(mag, size=2 * la + 1), 1e-9))
    want = minimum_filter1d(want, size=2 * la + 1)  # so smoothing below never lifts a peak's gain
    hold = max(1, int(release * SR))
    want = minimum_filter1d(want, size=hold, origin=(hold - 1) // 2)  # hold after each peak
    g = uniform_filter1d(want, size=2 * la + 1)
    y = x * (g if x.ndim == 1 else g[:, None])
    return np.clip(y, -ceil, ceil).astype(np.float32)


def lufs(x: np.ndarray, block: float = 0.4) -> float:
    meter = pyln.Meter(SR, block_size=block)
    v = meter.integrated_loudness(x.astype(np.float64))
    return float(v) if np.isfinite(v) else -99.0


def to_lufs(x: np.ndarray, target: float, block: float = 0.4) -> np.ndarray:
    return (x * undb(target - lufs(x, block))).astype(np.float32)


def loudest_window(x: np.ndarray, win: float = 0.15) -> float:
    """RMS level (dB) of the loudest `win`-second window: how loud a short effect feels."""
    m = x if x.ndim == 1 else x.mean(axis=1)
    n = max(1, int(win * SR))
    p = np.convolve(m.astype(np.float64) ** 2, np.ones(n) / n, mode='valid')
    return 10 * np.log10(max(p.max(), 1e-12))


# ------------------------------------------------------------------------------------------------ reverb

def impulse(rt: float, predelay: float = 0.018, seed: int = 7, width: float = 1.0, dark: float = 2.0) -> np.ndarray:
    """Stereo impulse response: early reflections plus a two-band tail whose highs die `dark` times faster."""
    rng = np.random.default_rng(seed)
    n = int((rt * 1.3 + predelay) * SR)
    t = np.arange(n) / SR
    ir = np.zeros((n, 2), np.float32)
    pd = int(predelay * SR)
    for c in range(2):
        noise = rng.standard_normal(n).astype(np.float32)
        low = lpf(noise, 1800, 2)
        high = noise - low
        decay = np.exp(-6.9 * t / rt)  # -60 dB at rt
        decay_hi = np.exp(-6.9 * dark * t / rt)
        tail = low * decay + high * decay_hi * 0.6
        tail[:pd] = 0
        fade_in = np.clip((np.arange(n) - pd) / (0.03 * SR), 0, 1)
        ir[:, c] = tail * fade_in * 0.35
        # Early reflections: a few discrete taps.
        for _ in range(9):
            d = pd + int(rng.uniform(0.004, 0.075) * SR)
            ir[d, c] += rng.uniform(0.25, 0.6) * rng.choice([-1, 1])
    if width < 1:
        m = ir.mean(axis=1, keepdims=True)
        ir = m + (ir - m) * width
    return ir / np.sqrt(np.sum(ir ** 2) / 2)


def reverb(x: np.ndarray, ir: np.ndarray) -> np.ndarray:
    """Convolve (mono or stereo) x with a stereo IR. Output is stereo and len(x) + len(ir) - 1 long."""
    if x.ndim == 1:
        x = np.stack([x, x], axis=1)
    return np.stack([signal.fftconvolve(x[:, c], ir[:, c]) for c in range(2)], axis=1).astype(np.float32)


# ------------------------------------------------------------------------------------------------ analysis

def curve(x: np.ndarray, step: float = 6.0, win: float = 3.0) -> list:
    """Short-term loudness (LUFS over `win` s) every `step` seconds."""
    out = []
    meter = pyln.Meter(SR, block_size=min(win, 0.4))
    for s in np.arange(0, len(x) / SR - win, step):
        seg = x[int(s * SR):int((s + win) * SR)]
        v = meter.integrated_loudness(seg.astype(np.float64))
        out.append((round(float(s), 1), round(float(v), 1) if np.isfinite(v) else None))
    return out


def plot_music(x: np.ndarray, png: str, title: str) -> None:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    m = x.mean(axis=1) if x.ndim > 1 else x
    fig, (a1, a2) = plt.subplots(2, 1, figsize=(11, 6), sharex=True)
    c = curve(x, step=1.0, win=3.0)
    a1.plot([s for s, _ in c], [v if v is not None else -60 for _, v in c], color='#5ee0ff')
    a1.set_ylabel('LUFS (3 s)')
    a1.set_ylim(-45, -5)
    a1.grid(alpha=0.3)
    a1.set_title(title)
    f, tt, S = signal.spectrogram(m, SR, nperseg=2048, noverlap=1024)
    a2.pcolormesh(tt, f, 10 * np.log10(S + 1e-12), shading='auto', vmin=-120, vmax=-30, cmap='magma')
    a2.set_yscale('symlog', linthresh=200)
    a2.set_ylim(30, 16000)
    a2.set_ylabel('Hz')
    a2.set_xlabel('s')
    fig.tight_layout()
    fig.savefig(png, dpi=80)
    plt.close(fig)


def plot_clips(clips: dict, png: str, cols: int = 4) -> None:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    names = list(clips)
    rows = (len(names) + cols - 1) // cols
    fig, axes = plt.subplots(rows, cols, figsize=(cols * 3.2, rows * 1.5), squeeze=False)
    for ax, name in zip(axes.flat, names):
        x = clips[name]
        t = np.arange(len(x)) / SR
        ax.plot(t, x, color='#5ee0ff', lw=0.4)
        ax.set_title(f'{name} {len(x) / SR:.2f}s', fontsize=8)
        ax.set_ylim(-1, 1)
        ax.tick_params(labelsize=6)
    for ax in list(axes.flat)[len(names):]:
        ax.axis('off')
    fig.tight_layout()
    fig.savefig(png, dpi=70)
    plt.close(fig)


def centroid(x: np.ndarray) -> float:
    m = x if x.ndim == 1 else x.mean(axis=1)
    spec = np.abs(np.fft.rfft(m * np.hanning(len(m))))
    f = np.fft.rfftfreq(len(m), 1 / SR)
    return float((spec * f).sum() / (spec.sum() + 1e-12))
