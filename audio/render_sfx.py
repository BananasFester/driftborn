"""
Build Driftborn's sound effects from recordings: Kenney's CC0 foley (metal, plate, mining, glass, latches, doors)
and the recorded effect samples in the GeneralUser GS soundfont (gunshot, explosion, thunder, jet, burst, siren,
radio interference, engine, creaking door), processed into sci-fi sounds.

The palette is dark and gritty: heavy metal, hydraulics, relays and radio static, driven and crushed. Weapons and
explosions skip the crush and are layered like film sound instead (see the effects section). Story stings are low
brass, guitars and war drums on open fifths (no third, so never a cheery major fanfare), mixed with that same
foley. No bells, celesta, harp or coin jingles.

Output: public/audio/sfx.json  {"loops": {name: seconds}, "clips": {"name.variant": base64 mono MP3}}
Analysis: .audio/build/sfx/report.txt and waveforms.png

Usage (from the project root):  .audio/venv/Scripts/python -I audio/render_sfx.py
"""
from __future__ import annotations

import base64
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402
from scipy import signal  # noqa: E402

import compose  # noqa: E402
import dsp  # noqa: E402
from dsp import SR, bpf, hpf, layer, lpf, repitch, trim  # noqa: E402

IMPACT = os.path.join(dsp.CACHE, 'kenney-impact', 'addons', 'kenney impact sounds')
RPG = os.path.join(dsp.CACHE, 'kenney-rpg', 'addons', 'kenney rpg audio')
SRC = os.path.join(dsp.BUILD, 'sfxsrc')
OUT = os.path.join(dsp.BUILD, 'sfx')
PACK = os.path.join(dsp.ROOT, 'public', 'audio', 'sfx.json')
LOOP_MARGIN = 0.4  # seconds of the loop's start repeated after its end (see the runtime's loop window)


# ------------------------------------------------------------------------------------------------ sources

def imp(kind: str, i: int = 0) -> np.ndarray:
    return trim(dsp.load(os.path.join(IMPACT, f'impact_{kind}_{i % 5:03d}.ogg')))


def rpg(name: str) -> np.ndarray:
    return trim(dsp.load(os.path.join(RPG, f'{name}.ogg')))


_sf_cache: dict = {}


def sfnote(program: str, note: str = 'C4', dur: float = 1.0, vel: int = 110) -> np.ndarray:
    """One note of a soundfont preset (recorded effect samples live there too), mono, leading silence trimmed."""
    key = (program, note, dur, vel)
    if key not in _sf_cache:
        os.makedirs(SRC, exist_ok=True)
        base = os.path.join(SRC, f'{program}_{note}_{dur}_{vel}'.replace('#', 's'))
        song = compose.Song('sfx', 'sfx', 60)
        song.section('a', 'C | C | C | C')
        bank, prog = (int(x) for x in program.split('-'))
        t = compose.Track('n', bank, prog, 'fx')
        t.note(0, dur, note, vel)
        compose.write_midi(song, t, base + '.mid')
        x = dsp.render_midi(base + '.mid', base + '.wav').mean(axis=1)
        _sf_cache[key] = trim(x, -60)
    return _sf_cache[key].copy()


def seg(x: np.ndarray, start: float, length: float, fade_in: float = 0.003, fade_out: float = 0.03) -> np.ndarray:
    y = dsp.fit(x[int(start * SR):], int(length * SR)).copy()
    a, b = max(1, int(fade_in * SR)), max(1, int(fade_out * SR))
    y[:a] *= np.linspace(0, 1, a)
    y[-b:] *= np.linspace(1, 0, b)
    return y


def decay(x: np.ndarray, seconds: float, curve: float = 2.0) -> np.ndarray:
    """Fade to silence over `seconds` (shortens long recordings)."""
    n = min(len(x), int(seconds * SR))
    return x[:n] * np.linspace(1, 0, n) ** curve


# ------------------------------------------------------------------------------------------------ processing

_ap_cache: dict = {}


def disperse(x: np.ndarray, stages: int, a: float) -> np.ndarray:
    """A chain of first-order all-pass filters, like sound travelling down a long steel spring or cable.
    a < 0 delays the lows: a sharp strike comes out as a falling 'peeew' (the struck-guy-wire blaster)."""
    key = (stages, a)
    if key not in _ap_cache:
        span = stages * (1 + abs(a)) / (1 - abs(a))
        h = np.zeros(int(span * 1.6) + 2048)
        h[0] = 1.0
        for _ in range(stages):
            h = signal.lfilter([a, 1.0], [1.0, a], h)
        _ap_cache[key] = h.astype(np.float32)
    return signal.fftconvolve(x, _ap_cache[key]).astype(np.float32)


def comb(x: np.ndarray, freq: float, fb: float = 0.75, wet: float = 0.6) -> np.ndarray:
    """Feedback comb: a metallic resonance at `freq` (and its harmonics)."""
    d = max(1, int(SR / freq))
    y = signal.lfilter([1.0], np.r_[1.0, np.zeros(d - 1), -fb], x).astype(np.float32)
    return x * (1 - wet) + y * wet * (1 - fb)


def drive(x: np.ndarray, amount: float) -> np.ndarray:
    k = 1 + amount * 8
    return (np.tanh(x * k / (np.abs(x).max() + 1e-9)) * (np.abs(x).max() + 1e-9) / np.tanh(k)).astype(np.float32)


def room(x: np.ndarray, rt: float = 0.8, wet: float = 0.2, seed: int = 3) -> np.ndarray:
    ir = dsp.impulse(rt, predelay=0.008, seed=seed)[:, 0]
    w = signal.fftconvolve(x, ir).astype(np.float32)
    w *= np.sqrt(np.sum(x ** 2) / (np.sum(w ** 2) + 1e-12))
    return dsp.fit(x, len(w)) + w * wet


def scatter(rng, pieces: list, n: int, t0: float, t1: float, gain_db: float, pitch: tuple = (0.9, 1.4)) -> list:
    """Debris: n randomly chosen short pieces at random times between t0 and t1, getting quieter."""
    out = []
    for i in range(n):
        p = pieces[rng.integers(len(pieces))]
        t = rng.uniform(t0, t1)
        out.append((decay(repitch(p, rng.uniform(*pitch)), 0.25), t, gain_db - 10 * (t - t0) / max(1e-3, t1 - t0) - rng.uniform(0, 4)))
    return out


def nz(x: np.ndarray) -> np.ndarray:
    """Scale to a peak of 1. The soundfont's effect samples render some 20 dB below Kenney's foley, so sources are
    normalised before layering and layer gains mean what they say."""
    return (x / (float(np.abs(x).max()) + 1e-9)).astype(np.float32)


def static(dur: float = 2.0) -> np.ndarray:
    """Radio interference (the soundfont's recorded 'Interference' effect), peak-normalised."""
    return nz(sfnote('11-127', 'C4', dur))


def hiss(note: str = 'C5', dur: float = 0.8) -> np.ndarray:
    """Compressed air: the soundfont's 'Burst Noise', peak-normalised."""
    return nz(sfnote('9-125', note, dur))


def tick() -> np.ndarray:
    """A relay tick (Kenney's metal click, which is recorded quietly), peak-normalised."""
    return nz(rpg('metal_click'))


def radio(x: np.ndarray, lo: float = 450, hi: float = 3200, amount: float = 0.5) -> np.ndarray:
    """Squeezed through a comm channel: band-limited and overdriven."""
    return drive(bpf(x, lo, hi, 2), amount)


def grit(x: np.ndarray, mix: float = 0.25, bits: int = 5, hold: int = 3) -> np.ndarray:
    """Parallel lo-fi crunch: the sound's mid band, bit-crushed and decimated, mixed back in under the original."""
    band = bpf(x, 300, 4500, 2)
    peak = float(np.abs(band).max()) + 1e-9
    crunch = lpf(dsp.crush(band / peak, bits, hold) * peak, 7000, 2)
    return (x + crunch * mix).astype(np.float32)


def glide(x: np.ndarray, r0: float, r1: float, dur: float, curve: float = 1.0) -> np.ndarray:
    """Tape-speed glide from rate r0 to r1 across `dur` seconds of output: a motor spinning up or down."""
    t = np.linspace(0, 1, int(dur * SR)) ** curve
    pos = np.cumsum(r0 + (r1 - r0) * t)
    pos = pos[pos < len(x) - 1]
    return dsp.fit(np.interp(pos, np.arange(len(x)), x).astype(np.float32), int(dur * SR))


def stutter(n: int, rng, on: tuple = (0.02, 0.07), off: tuple = (0.01, 0.05), edge: float = 0.002) -> np.ndarray:
    """A random on/off gate with soft edges: a radio signal breaking up, an arc welder crackling."""
    g = np.zeros(n, np.float32)
    t = 0
    while t < n:
        a, b = int(rng.uniform(*on) * SR), int(rng.uniform(*off) * SR)
        g[t:t + a] = 1
        t += a + b
    k = np.hanning(2 * max(1, int(edge * SR)))
    return np.convolve(g, k / k.sum(), mode='same').astype(np.float32)


def chatter(rng, t0: float, span: float, n: int, gain: float) -> list:
    """Data chatter: n short grains of radio interference, each through its own narrow band, and relay ticks."""
    src = static()
    t1 = tick()
    out = []
    for _ in range(n):
        g = seg(src, rng.uniform(0.1, 1.6), rng.uniform(0.015, 0.045), 0.001, 0.006)
        fc = rng.uniform(800, 2600)
        g = bpf(g, fc / 1.35, fc * 1.35, 2)
        out.append((g / (np.abs(g).max() + 1e-9), t0 + rng.uniform(0, span), gain - rng.uniform(0, 6)))
    for _ in range(n // 2):
        out.append((decay(repitch(t1, rng.uniform(1.2, 1.8)), 0.035), t0 + rng.uniform(0, span), gain - 4 - rng.uniform(0, 5)))
    return out


def loopify(x: np.ndarray, start: float, period: float, xfade: float = 0.25) -> np.ndarray:
    """A seamless loop of `period` seconds cut from a sustained recording: the material just past the end is
    crossfaded (equal power) over the loop's head, so the end flows into the start."""
    a, p, f = int(start * SR), int(period * SR), int(xfade * SR)
    y = x[a:a + p].copy()
    t = np.linspace(0, np.pi / 2, f)
    y[:f] = y[:f] * np.sin(t) + x[a + p:a + p + f] * np.cos(t)
    return y


# ------------------------------------------------------------------------------------------------ effects
#
# The soundfont's own Explosion, Gun Shot, Car-Crash and Punch are low-rate recordings with almost nothing above
# 4 kHz: on their own they sound muffled and retro. They're kept as body only, under broadband recordings (one
# shot of the Machine Gun, the first instant of a crash cymbal, White Noise, Applause, Rain) that carry the crack
# and the crackle. No pitched sweeps and no bit-crushing in weapons and explosions: those make them sound like
# an old arcade game.

def wnoise(dur: float) -> np.ndarray:
    """Broadband noise: a steady stretch of the soundfont's recorded 'White Noise Wave', peak-normalised."""
    return nz(seg(sfnote('12-122', 'C4', 4.5), 0.25, dur, 0.002, 0.01))


def darken(x: np.ndarray, f0: float, f1: float, curve: float = 1.0, order: int = 2) -> np.ndarray:
    """A low-pass closing from f0 to f1 Hz (log scale) across the clip: a blast losing its top end as it spreads."""
    f, t, z = signal.stft(x, SR, nperseg=1024, noverlap=768)
    u = np.clip(t / (len(x) / SR), 0, 1) ** curve
    fc = f0 * (f1 / f0) ** u
    h = 1 / np.sqrt(1 + (f[:, None] / fc[None, :]) ** (2 * order))
    _, y = signal.istft(z * h, SR, nperseg=1024, noverlap=768)
    return dsp.fit(y.astype(np.float32), len(x))


def turbulence(n: int, rng, rate: float = 9.0, depth: float = 0.55) -> np.ndarray:
    """A random swell and sag (a fireball rolling over): a roar multiplied by it is no longer a smooth fade."""
    k = max(2, int(n / SR * rate))
    pts = rng.uniform(1 - depth, 1.0, k + 2)
    e = np.interp(np.linspace(0, k + 1, n), np.arange(k + 2), pts).astype(np.float32)
    w = np.hanning(max(3, int(0.03 * SR)))
    return np.convolve(e, w / w.sum(), mode='same').astype(np.float32)


def crackle(rng, t0: float, t1: float, rate0: float, rate1: float, gain: float) -> list:
    """Burning debris: sparse sharp grains of recorded applause and rain (high-passed), thinning out from rate0 to
    rate1 per second and getting quieter."""
    srcs = (hpf(nz(sfnote('0-126', 'C4', 3.0)), 1800, 2), hpf(nz(sfnote('1-122', 'C4', 3.0)), 2600, 2))
    out, t = [], t0
    while True:
        u = min(1.0, (t - t0) / max(1e-3, t1 - t0))
        t += rng.exponential(1 / (rate0 * (rate1 / rate0) ** u))
        if t >= t1:
            return out
        g = seg(srcs[rng.integers(2)], rng.uniform(1.15, 2.7), rng.uniform(0.003, 0.014), 0.0005, 0.003)
        out.append((g / (np.abs(g).max() + 1e-9), t, gain - 9 * u - rng.uniform(0, 7)))


def crack(v: int, rate: float = 1.0, length: float = 0.07) -> np.ndarray:
    """A blast's first instant: one recorded machine-gun shot, a crash cymbal's attack and a heavy metal strike,
    driven hard. Broadband, so it cuts through where the soundfont's old samples can't."""
    shot = seg(nz(sfnote('1-127', 'C4', 1.0)), 0.0, length, 0.0005, length * 0.4)
    sizzle = hpf(seg(nz(sfnote('11-119', 'C4', 2.0)), 0.0, length + 0.01, 0.0005, length * 0.7), 2500, 2)
    strike = decay(nz(imp('metal_heavy', v)), 0.06)
    x = layer((repitch(shot, rate), 0, 0), (sizzle, 0, -5), (repitch(strike, 0.8 * rate), 0, -3), length=length + 0.05)
    return drive(x, 0.7)


def boom(rate: float = 0.6, v: int = 0) -> np.ndarray:
    """The body blow: taiko and concert bass drum tuned down with a heavy punch, low-passed, then driven so the
    weight still reads on a phone speaker (the drive adds harmonics a small speaker can play)."""
    taiko = repitch(nz(sfnote('0-116', 'C2', 1.5)), rate)
    bass = repitch(nz(sfnote('8-116', 'C2', 1.5)), rate * 1.1)
    punch = repitch(nz(imp('punch_heavy', v)), rate * 1.15)
    x = drive(lpf(layer((taiko, 0, 0), (bass, 0, -2), (punch, 0, -1)), 700, 2), 0.55)
    return hpf(x, 45, 2)  # below that it's inaudible, yet it would count towards the clip's level


def blaster(v: int) -> np.ndarray:
    # A bolt leaving the emitter: a punch and a drum hit for weight, a short broadband crack, the old gunshot as
    # mid-range body, a brief electrical 'kzzt' (radio static, band-passed and sagging like a dying arc, not a
    # clean 'pew'), the emitter's mechanical clack, and a puff of exhaust closing down.
    rng = np.random.default_rng(50 + v)
    n = int(0.3 * SR)
    thump = decay(lpf(repitch(nz(imp('punch_medium', v)), (0.85, 0.8, 0.9)[v]), 1800, 2), 0.12)
    kick = hpf(drive(lpf(decay(repitch(nz(sfnote('0-116', 'C2', 1.5)), (1.0, 0.92, 1.08)[v]), 0.16), 500, 2), 0.5), 80, 2)
    snap = crack(v + 1, (1.1, 1.0, 1.2)[v], 0.035)
    body = decay(lpf(repitch(nz(sfnote('0-127', 'C5', 0.5)), (0.78, 0.74, 0.82)[v]), 2400, 2), 0.18)
    zap = seg(static(), rng.uniform(0.2, 1.5), 0.2, 0.001, 0.02)
    zap = drive(bpf(glide(zap, 1.25, 0.8, 0.07), 700, 3400, 2), 0.6) * dsp.env(int(0.07 * SR), 0.001, 0.07, 0.0, 1.6)
    mech = layer((decay(repitch(nz(imp('metal_light', v + 2)), (1.35, 1.25, 1.45)[v]), 0.03), 0, 0),
                 (decay(repitch(tick(), 1.3), 0.03), 0.004, -4))
    air = darken(wnoise(0.22), 4500, 500) * dsp.env(int(0.22 * SR), 0.002, 0.22, 0.0, 2.4)
    x = layer((thump, 0, 0), (kick, 0, -6), (snap, 0, -6), (body, 0, -3), (zap, 0.003, -11), (mech, 0, -12),
              (air, 0.002, -19))
    x = room(x, 0.35, 0.1, seed=5 + v)
    return drive(hpf(dsp.fit(x, n), 55, 2), 0.45) * dsp.env(n, 0.0005, 0.3, 0.0, 1.7)


def cannon(v: int) -> np.ndarray:
    # A mass driver: a broadband crack over a deep drum-and-punch boom, the hull ringing from the recoil, a blast
    # of air closing down, the breech clanking back, and a few crackles.
    rng = np.random.default_rng(60 + v)
    n = int(0.9 * SR)
    snap = crack(v, (0.85, 0.8)[v])
    low = boom((0.62, 0.56)[v], v)
    body = decay(repitch(nz(imp('plate_heavy', v + 1)), 0.55), 0.6)
    old = decay(lpf(repitch(nz(sfnote('0-127', 'C4', 0.6)), (0.62, 0.55)[v]), 2200, 2), 0.5)
    air = darken(wnoise(0.7), 6000, 380, 0.7) * dsp.env(int(0.7 * SR), 0.002, 0.7, 0.0, 2.0)
    clank = decay(repitch(nz(imp('metal_heavy', v + 2)), 0.62), 0.25)
    x = layer((snap, 0, -2), (low, 0, 0), (body, 0.004, -10), (old, 0, -6), (air, 0.003, -11), (clank, 0.07, -15),
              *crackle(rng, 0.05, 0.5, 30, 6, -24))
    x = room(x, 0.6, 0.12, seed=7 + v)
    return drive(hpf(dsp.fit(x, n), 45, 2), 0.35) * dsp.env(n, 0.0005, 0.9, 0.0, 1.8)


def laser(v: int) -> np.ndarray:
    # A beam pulse burning for half a second: a short snap as it strikes, then an arc (radio interference gated
    # into a fast crackle, band-passed and driven) over the power draw (the soundfont's Starship hum, low and
    # steady) and a hiss of burning air, ending in a sizzle as it cuts out. No sweep: the pitch never moves.
    rng = np.random.default_rng(80 + v)
    n = int(0.62 * SR)
    body = int(0.5 * SR)
    snap = crack(v + 3, (1.35, 1.25)[v], 0.03)
    arc = seg(static(), rng.uniform(0.2, 1.2), 0.55, 0.002, 0.05)
    arc = drive(bpf(arc, 700, 5200, 2), 0.7) * stutter(len(arc), rng, (0.006, 0.02), (0.002, 0.008), 0.001)
    hum = lpf(seg(nz(sfnote('8-125', ('A1', 'G1')[v], 2.0)), 0.3, 0.55, 0.01, 0.06), 1100, 2)
    buzz = comb(bpf(wnoise(0.55), 200, 3000, 2), (98.0, 92.5)[v], 0.8, 0.7)
    burn = darken(wnoise(0.55), 9000, 2500) * dsp.env(int(0.55 * SR), 0.01, 0.5, 0.0, 1.0)
    fizz = decay(hpf(hiss('C5', 0.4), 3000, 2), 0.14, 1.3)
    x = layer((snap, 0, -8), (arc, 0.005, -4), (hum, 0, -6), (buzz, 0.005, -12), (burn, 0.01, -16), (fizz, 0.46, -14),
              *crackle(rng, 0.02, 0.5, 60, 40, -18))
    x = dsp.fit(room(x, 0.3, 0.08, seed=13 + v), n)
    return drive(hpf(x, 60, 2), 0.35) * dsp.env(n, 0.002, 0.16, body / SR - 0.06, 1.4)


def missile(v: int) -> np.ndarray:
    # A missile leaving the rack: the clamp letting go, a hard ignition pop, then the motor's roar (a recorded jet,
    # band-passed) tearing away and losing its top end as it goes, with a crackling exhaust.
    rng = np.random.default_rng(90 + v)
    n = int(1.0 * SR)
    clamp = decay(repitch(nz(rpg('metal_latch')), (0.7, 0.64)[v]), 0.12)
    pop = crack(v, (1.05, 0.95)[v], 0.05)
    thump = decay(lpf(repitch(nz(imp('punch_heavy', v)), 0.9), 1500, 2), 0.2)
    motor = seg(nz(sfnote('7-125', 'C4', 3.0)), (0.6, 0.9)[v], 0.95, 0.004, 0.3)
    motor = darken(bpf(motor, 180, 7000, 2), 8000, 900, 0.8) * dsp.env(len(motor), 0.006, 0.9, 0.0, 1.5)
    blast = darken(seg(hiss('C5', 1.0), 0, 1.0, 0.002, 0.05), 7000, 600, 0.7) * dsp.env(int(1.0 * SR), 0.002, 0.7, 0.0, 2.0)
    x = layer((clamp, 0, -10), (pop, 0.02, -6), (thump, 0.02, -4), (motor, 0.025, 0), (blast[:int(0.8 * SR)], 0.022, -8),
              *crackle(rng, 0.05, 0.6, 50, 8, -18))
    x = dsp.fit(room(x, 0.5, 0.12, seed=17 + v), n)
    return drive(hpf(x, 50, 2), 0.4) * dsp.env(n, 0.0005, 0.85, 0.0, 1.4)


def flak(v: int) -> np.ndarray:
    # A flak gun: a shotgun-like blast (crack and a short body blow), a spray of shrapnel (a dense burst of the
    # crackle grains), the air pushed out, and the spent shell clinking off the hull.
    rng = np.random.default_rng(100 + v)
    n = int(0.6 * SR)
    snap = crack(v, (0.95, 0.88)[v], 0.06)
    low = decay(boom((0.78, 0.72)[v], v), 0.3)
    air = darken(wnoise(0.4), 8000, 700, 0.6) * dsp.env(int(0.4 * SR), 0.001, 0.35, 0.0, 2.2)
    shell = decay(repitch(nz(imp('tin_medium', v + 1)), 1.3), 0.12)
    x = layer((snap, 0, -1), (low, 0, -3), (air, 0.002, -9), (shell, 0.2, -16),
              *crackle(rng, 0.01, 0.22, 220, 40, -9))
    x = dsp.fit(room(x, 0.45, 0.1, seed=19 + v), n)
    return drive(hpf(x, 50, 2), 0.45) * dsp.env(n, 0.0005, 0.55, 0.0, 1.6)


def railgun(v: int) -> np.ndarray:
    # An electromagnetic slam: a violent broadband crack on a deep boom, the soundfont's Filter Snap for the
    # discharge, an electrical tail (interference, band-passed, dying fast), and the rails ringing (a metal strike
    # through a comb tuned low), with the hull taking the recoil.
    rng = np.random.default_rng(110 + v)
    n = int(1.3 * SR)
    snap = crack(v, (0.72, 0.66)[v], 0.09)
    low = boom((0.5, 0.46)[v], v)
    zap = decay(nz(sfnote('11-121', 'C4', 0.6)), 0.25)
    tail = decay(drive(bpf(seg(static(), rng.uniform(0.2, 1.0), 0.5, 0.001, 0.1), 1200, 6500, 2), 0.6), 0.35, 2.4)
    ring = decay(comb(repitch(nz(imp('metal_heavy', v + 1)), 0.7), (146.8, 138.6)[v], 0.9, 0.7), 1.0, 1.6)
    hull = decay(repitch(nz(imp('plate_heavy', v)), 0.5), 0.7)
    air = darken(wnoise(1.0), 9000, 300, 0.6) * dsp.env(int(1.0 * SR), 0.001, 0.9, 0.0, 2.0)
    x = layer((snap, 0, 0), (low, 0, -2), (zap, 0, -8), (tail, 0.004, -9), (ring, 0.01, -14), (hull, 0.006, -9),
              (air, 0.002, -10), *crackle(rng, 0.04, 0.5, 40, 5, -22))
    x = dsp.fit(room(x, 0.9, 0.15, seed=23 + v), n)
    return drive(hpf(x, 40, 2), 0.35) * dsp.env(n, 0.0005, 1.2, 0.0, 1.6)


def pointdef(v: int) -> np.ndarray:
    # Point defense: a short rattle of five tiny cracks a quick 28 ms apart, over the motor's whirr.
    rng = np.random.default_rng(120 + v)
    n = int(0.26 * SR)
    shots = [(crack(v + k, rng.uniform(1.6, 1.9), 0.018), 0.028 * k, -2 - 1.5 * k) for k in range(5)]
    whirr = bpf(seg(nz(sfnote('1-125', 'C4', 1.0)), 0.2, 0.2, 0.005, 0.05), 600, 3500, 2)
    x = layer(*shots, (whirr, 0, -14), *crackle(rng, 0.01, 0.15, 120, 60, -16))
    return drive(hpf(dsp.fit(x, n), 120, 2), 0.4) * dsp.env(n, 0.0005, 0.22, 0.02, 1.6)


def refit(v: int) -> np.ndarray:
    # A shipyard refit: a hydraulic press closing (burst noise, low), heavy clamps, a crackling weld, the power
    # coming up through the module (a steady low hum fading in), and a final locking clunk.
    rng = np.random.default_rng(130 + v)
    press = decay(lpf(hiss('C4', 0.8), 2500, 2), 0.5, 1.2)
    clamp = layer((repitch(nz(rpg('metal_latch')), 0.6), 0, 0), (decay(repitch(nz(imp('plate_heavy', v)), 0.65), 0.4), 0.01, -2))
    weld = seg(static(), rng.uniform(0.3, 1.2), 0.45, 0.01, 0.08)
    weld = drive(bpf(weld, 900, 4800, 2), 0.6) * stutter(len(weld), rng, (0.01, 0.04), (0.005, 0.03), 0.002)
    hum = lpf(seg(nz(sfnote('8-125', 'C2', 2.0)), 0.2, 0.7, 0.3, 0.2), 800, 2)
    lock = layer((decay(repitch(nz(imp('metal_heavy', v + 2)), 0.6), 0.4), 0, 0), (decay(repitch(nz(imp('punch_heavy', v)), 0.7), 0.3), 0, -3))
    x = layer((press, 0, -8), (clamp, 0.12, -2), (weld, 0.3, -8), (hum, 0.45, -10), (lock, 0.95, 0), length=1.5)
    x = room(x, 0.7, 0.14, seed=29 + v)
    return drive(hpf(dsp.fit(x, int(1.5 * SR)), 45, 2), 0.35)


def hit_hull(v: int) -> np.ndarray:
    crunch = decay(repitch(imp(('metal_heavy', 'plate_medium', 'metal_medium')[v], v), (0.78, 0.7, 0.72)[v]), 0.4)
    thump = decay(repitch(imp('punch_medium', v), 0.85), 0.3)
    tink = decay(repitch(imp('glass_light', v + 1), 1.25), 0.2)
    x = layer((crunch, 0, 0), (thump, 0, -3), (tink, 0.03, -16), length=0.42)
    return drive(x, 0.35)


def hit_shield(v: int) -> np.ndarray:
    # Energy absorbing: a struck bell pushed up and through a resonant comb (a hard electric hum), plus a
    # bed of radio-static crackle and a short rising 'fwip'.
    hum = decay(comb(repitch(imp('bell_heavy', v), (1.6, 1.9)[v]), (180, 220)[v], 0.88, 0.85), 0.38, 1.6)
    crackle = drive(bpf(sfnote('11-127', ('C4', 'D4')[v], 0.5), 700, 6000, 2), 0.6)
    crackle = crackle * dsp.env(len(crackle), 0.002, 0.3, 0.0, 1.2)
    fwip = hpf(disperse(imp('metal_light', v + 3)[:int(0.01 * SR)], 120, 0.85), 400, 2)
    x = layer((hum, 0, 0), (crackle, 0, -5), (fwip, 0, -16), length=0.4)
    return drive(x, 0.25) * dsp.env(len(x), 0.001, 0.4, 0.0, 1.4)


def hit_rock(v: int) -> np.ndarray:
    return decay(repitch(imp('mining', v + 1), (0.85, 0.95)[v]), 0.32)


def explode_small(v: int) -> np.ndarray:
    # Crack, then the body blow; the pressure wave closing from a hiss to a rumble; a rolling roar; the old
    # Explosion sample as body only; wreckage clattering away; burning debris crackling out.
    rng = np.random.default_rng(10 + v)
    n = int(1.5 * SR)
    snap = crack(v, (0.9, 0.82)[v])
    low = boom((0.6, 0.54)[v], v)
    core = darken(decay(repitch(nz(sfnote('3-127', 'C4', 1.5)), (0.72, 0.66)[v]), 1.1, 1.8), 5000, 1000)
    blast = darken(wnoise(1.0), 9000, 400, 0.6) * dsp.env(int(1.0 * SR), 0.003, 1.0, 0.0, 2.6)
    roar = lpf(seg(nz(sfnote('2-122', 'C4', 4.0)), (0.1, 0.4)[v], 1.1, 0.01, 0.4), 900, 2)
    roar = roar * turbulence(len(roar), rng) * dsp.env(len(roar), 0.03, 1.1, 0.0, 1.8)
    crunch = decay(lpf(repitch(nz(sfnote('4-125', 'C4', 2.0)), (0.8, 0.74)[v]), 3500, 2), 0.6)
    debris = scatter(rng, [nz(imp('metal_light', i)) for i in range(5)] + [nz(imp('metal_medium', i)) for i in range(5)]
                     + [nz(imp('tin_medium', i)) for i in range(3)], 7, 0.07, 0.9, -12, (0.7, 1.15))
    x = layer((snap, 0, -2), (low, 0, -6), (core, 0.005, 0), (blast, 0.002, -5), (roar, 0.02, -3), (crunch, 0.01, -6),
              *debris, *crackle(rng, 0.06, 1.2, 70, 5, -17))
    x = dsp.fit(room(x, 1.0, 0.15, seed=11 + v), n)
    x = x * 0.5 + drive(x, 0.6) * 0.5
    x = dsp.compress(x / (np.abs(x).max() + 1e-9), -16, 2.5, 0.004, 0.15)
    return dsp.tape(hpf(x, 35, 2), 0.3) * dsp.env(n, 0.0005, 0.6, 0.9, 1.3)


def explode_big(v: int) -> np.ndarray:
    # As explode_small, plus a second detonation 0.2 s in (something inside going up), the structure groaning as
    # it tears, a long rolling roar over a deep jet-like rumble, and heavier wreckage for two seconds.
    rng = np.random.default_rng(20 + v)
    n = int(3.0 * SR)
    snap = crack(v, 0.78)
    snap2 = crack(v + 2, 0.7)
    low = boom(0.5, v)
    low2 = boom(0.56, v + 1)
    core = darken(decay(repitch(nz(sfnote('3-127', 'C4', 2.0)), 0.58), 2.0, 1.4), 4200, 500)
    blast = darken(wnoise(2.2), 8000, 300, 0.55) * dsp.env(int(2.2 * SR), 0.004, 2.2, 0.0, 2.2)
    roar = lpf(seg(nz(sfnote('2-122', 'C4', 4.0)), 0.0, 2.7, 0.02, 0.8), 800, 2)
    roar = roar * turbulence(len(roar), rng, 7, 0.6) * dsp.env(len(roar), 0.06, 2.7, 0.0, 1.2)
    rumble = darken(seg(nz(sfnote('7-125', 'C4', 3.0)), 0.5, 2.4, 0.15, 1.0), 900, 200)
    groan = decay(repitch(nz(sfnote('2-124', 'C4', 1.5)), 0.5), 1.4)
    crunch = decay(lpf(repitch(nz(sfnote('4-125', 'C4', 2.0)), 0.7), 3200, 2), 0.9)
    debris = scatter(rng, [nz(imp('metal_light', i)) for i in range(5)] + [nz(imp('metal_medium', i)) for i in range(5)]
                     + [nz(imp('metal_heavy', i)) for i in range(5)] + [nz(imp('plate_medium', i)) for i in range(3)],
                     14, 0.1, 2.0, -11, (0.6, 1.1))
    x = layer((snap, 0, -2), (low, 0, -4), (snap2, 0.21, -6), (low2, 0.21, -7), (core, 0.01, 0), (blast, 0.003, -5),
              (roar, 0.03, -2), (rumble, 0.15, -9), (groan, 0.32, -12), (crunch, 0.02, -6),
              *debris, *crackle(rng, 0.08, 2.6, 80, 4, -16))
    x = dsp.fit(room(x, 1.8, 0.2, seed=21), n)
    x = x * 0.5 + drive(x, 0.6) * 0.5
    x = dsp.compress(x / (np.abs(x).max() + 1e-9), -22, 3.0, 0.004, 0.25)
    return dsp.tape(hpf(x, 30, 2), 0.3) * dsp.env(n, 0.0005, 0.5, 2.5, 1.0)


def rock_break(v: int) -> np.ndarray:
    rng = np.random.default_rng(30 + v)
    crack = repitch(imp('mining', v), 0.72)
    split = decay(repitch(imp('plank_medium', v + 1), 0.6), 0.5)
    sub = repitch(imp('wood_heavy', v), 0.8)
    rubble = scatter(rng, [imp('mining', i) for i in range(5)] + [imp('generic_light', i) for i in range(5)],
                     9, 0.05, 0.6, -10, (1.0, 1.6))
    x = layer((crack, 0, 0), (split, 0.02, -4), (sub, 0, -2), *rubble, length=1.1)
    return x * dsp.env(len(x), 0.001, 1.05, 0.0, 1.5)


def wreck_break(v: int) -> np.ndarray:
    # A cut-up wreck giving way: the frame groans, plates buckle with a heavy crunch, and the pieces clatter apart.
    rng = np.random.default_rng(70 + v)
    n = int(1.2 * SR)
    groan = decay(repitch(nz(sfnote('2-124', 'C4', 1.2)), (0.62, 0.55)[v]), 0.7)
    crunch = layer((repitch(nz(imp('metal_heavy', v)), 0.7), 0, 0), (decay(repitch(nz(imp('plate_heavy', v + 1)), 0.6), 0.5), 0.015, -2))
    thud = decay(repitch(nz(imp('punch_heavy', v + 2)), 0.6), 0.4)
    clatter = scatter(rng, [nz(imp('metal_light', i)) for i in range(5)] + [nz(imp('metal_medium', i)) for i in range(5)]
                      + [nz(imp('tin_medium', i)) for i in range(3)] + [nz(imp('plate_light', i)) for i in range(3)],
                      10, 0.08, 0.9, -9, (0.75, 1.3))
    x = layer((groan, 0, -8), (crunch, 0.05, 0), (thud, 0.05, -3), *clatter, *crackle(rng, 0.06, 0.6, 25, 4, -22))
    x = dsp.fit(room(x, 0.7, 0.12, seed=31 + v), n)
    return drive(hpf(x, 45, 2), 0.35) * dsp.env(n, 0.001, 0.4, 0.8, 1.0)


def pickup_scrap(v: int) -> np.ndarray:
    return drive(layer((decay(repitch(imp('metal_light', v + 1), 1.2), 0.22), 0, 0),
                       (decay(repitch(rpg('metal_click'), 0.85), 0.1), 0.02, -8), length=0.26), 0.3)


def pickup_ore(v: int) -> np.ndarray:
    return drive(layer((decay(repitch(imp('mining', v + 2), 1.45), 0.16), 0, 0),
                       (decay(repitch(imp('generic_light', v), 1.2), 0.1), 0.03, -6), length=0.22), 0.25)


def pickup_crystal(v: int) -> np.ndarray:
    # A shard knocking into the hold: a dull glass clack with a cold, low ring (a comb tuned to D4), not a chime.
    clack = decay(repitch(imp('glass_medium', v + 1), 0.9), 0.18)
    ring = decay(comb(repitch(imp('glass_light', v), 0.8), 293.66, 0.85, 0.6), 0.45, 1.6)
    tick = decay(repitch(imp('mining', v), 1.3), 0.08)
    return drive(layer((clack, 0, 0), (ring, 0.005, -6), (tick, 0, -8), length=0.5), 0.3)


def credits(v: int) -> np.ndarray:
    # Credits as hardware: a mechanical counter rolls over (accelerating relay ticks), a register drops with a
    # heavy chunk, and a short burst of data confirms the transfer.
    rng = np.random.default_rng(40 + v)
    t1 = tick()
    times = (0.0, 0.045, 0.085, 0.12)
    ticks = [(lpf(decay(repitch(t1, rng.uniform(0.85, 1.05)), 0.04), 5000, 2), t, -5 - 1.2 * k) for k, t in enumerate(times)]
    end = 0.15
    chunk = layer((lpf(repitch(rpg('metal_latch'), (0.7, 0.62)[v]), 4000, 2), 0, 0),
                  (decay(repitch(imp('punch_medium', v), 0.85), 0.15), 0, -4),
                  (decay(repitch(rpg('metal_pot_1'), (1.1, 0.95)[v]), 0.2), 0.005, -12))
    blip = radio(seg(static(), 0.4 + 0.2 * v, 0.06, 0.001, 0.015), 1300, 2600, 0.6)
    x = layer(*ticks, (chunk, end, 0), (blip, end + 0.02, -12), length=end + 0.32)
    return grit(drive(x, 0.3), 0.25)


def build_place(v: int) -> np.ndarray:
    # Bolting a module on: the clamp, three fast rivet-gun hits and a short hiss of sealant.
    rivet = layer((decay(repitch(imp('punch_medium', v), 1.25), 0.06), 0, 0), (decay(repitch(tick(), 0.8), 0.05), 0, -6))
    seal = decay(hpf(hiss('C5', 0.5), 2500, 2), 0.25, 1.2)
    x = layer((repitch(rpg('metal_latch'), 0.8), 0, -2), (decay(repitch(imp('plate_medium', v), 0.75), 0.35), 0.02, 0),
              (rivet, 0.12, -4), (rivet, 0.17, -5), (rivet, 0.22, -6), (seal, 0.27, -16), length=0.6)
    return drive(x, 0.3)


def build_remove(v: int) -> np.ndarray:
    # Unbolting: a ratchet, a groan of bending metal (a creaking door, slowed) and loose bits clattering away.
    rng = np.random.default_rng(70 + v)
    ratchet = [(lpf(decay(repitch(tick(), 0.75), 0.05), 5000, 2), t, -7) for t in (0.0, 0.06, 0.12)]
    groan = decay(repitch(nz(sfnote('2-124', 'C4', 1.0)), 0.6), 0.45)
    clatter = scatter(rng, [imp('metal_light', i) for i in range(5)], 4, 0.25, 0.5, -10)
    x = layer(*ratchet, (groan, 0.1, -6), (decay(repitch(imp('metal_medium', v + 1), 0.7), 0.3), 0.2, -3), *clatter, length=0.7)
    return drive(x, 0.3)


def repair(v: int) -> np.ndarray:
    # Field welding: two ratchet pulls, a crackling arc (radio static gated into bursts), then a clamp.
    rng = np.random.default_rng(60)
    arc = hpf(seg(static(), 0.3, 0.42, 0.005, 0.03), 1200, 2)
    arc = lpf(drive(arc * stutter(len(arc), rng, (0.015, 0.05), (0.005, 0.03)), 0.6), 6000, 2)
    ratchet = lpf(decay(repitch(tick(), 0.8), 0.06), 4500, 2)
    x = layer((ratchet, 0, -7), (ratchet, 0.07, -8), (arc, 0.12, -6), (lpf(repitch(rpg('metal_latch'), 0.7), 4000, 2), 0.58, 0),
              (decay(repitch(imp('plate_light', 1), 0.8), 0.3), 0.6, -8), length=0.9)
    return grit(x, 0.2)


def jettison(v: int) -> np.ndarray:
    # Cargo dumped out of the hold: the hatch thunks open, compressed air blasts it out, and loose bits tumble away.
    rng = np.random.default_rng(80 + v)
    hatch = layer((repitch(imp('metal_heavy', 1), 0.65), 0, 0), (decay(repitch(imp('punch_medium', 1), 0.7), 0.3), 0, -3),
                  (decay(repitch(nz(sfnote('3-124', 'C4', 1.0)), 0.75), 0.4), 0.0, -8))
    blast = bpf(hiss('C4', 1.2), 250, 6000, 2)
    blast = blast * dsp.env(len(blast), 0.01, 0.75, 0.05, 1.6)
    tumble = scatter(rng, [imp('metal_light', i) for i in range(5)] + [imp('mining', i) for i in range(5)], 7, 0.12, 0.6, -12, (0.8, 1.3))
    x = layer((hatch, 0, 0), (blast, 0.03, -6), *tumble, length=1.0)
    return grit(drive(x, 0.3), 0.2)


def error(v: int) -> np.ndarray:
    thunk = decay(lpf(repitch(imp('tin_medium', 1), 0.6), 2500, 2), 0.14)
    buzz = decay(bpf(sfnote('11-127', 'G3', 0.3), 300, 2500, 2), 0.12)
    return layer((thunk, 0, 0), (buzz, 0, -6), (thunk, 0.13, -1), (buzz, 0.13, -7), length=0.34)


def dock(v: int) -> np.ndarray:
    hiss = decay(hpf(sfnote('9-125', 'C5', 0.8), 2000, 2), 0.7, 1.2)
    return layer((rpg('metal_latch'), 0, -2), (decay(repitch(rpg('door_close_3'), 0.62), 0.5), 0.12, 0),
                 (decay(repitch(imp('plate_heavy', 1), 0.55), 0.6), 0.16, -4),
                 (repitch(imp('punch_heavy', 1), 0.6), 0.16, -6), (hiss, 0.22, -12), length=1.1)


def undock(v: int) -> np.ndarray:
    hiss = decay(hpf(sfnote('9-125', 'D5', 0.7), 2000, 2), 0.6, 1.2)
    return layer((repitch(rpg('metal_latch'), 0.9), 0, 0), (hiss, 0.04, -10),
                 (decay(repitch(rpg('door_open_1'), 0.7), 0.5), 0.08, -6), length=0.85)


def click(v: int) -> np.ndarray:
    # A relay: short, dry and a little crunchy.
    return drive(lpf(decay(hpf(repitch(rpg('metal_click'), (1.05, 0.95)[v]), 400, 2), 0.06, 1.5), 6000, 2), 0.35)


def ui_open(v: int) -> np.ndarray:
    # A console waking: a relay clack, a short servo whine (an engine recording sped up) and a tick of static.
    servo = bpf(glide(nz(sfnote('1-125', 'C4', 1.0)), 1.4, 2.4, 0.14), 500, 3000, 2)
    servo = servo * dsp.env(len(servo), 0.01, 0.13, 0.0, 1.4)
    blip = bpf(seg(static(), 0.3, 0.03, 0.001, 0.01), 1000, 3000, 2)
    latch = lpf(decay(repitch(rpg('metal_latch'), 0.75), 0.12), 4500, 2)
    return drive(layer((latch, 0, 0), (servo, 0.02, -9), (blip, 0.0, -18), length=0.3), 0.3)


def comm(v: int) -> np.ndarray:
    squelch = decay(bpf(sfnote('11-127', 'E4', 0.4), 450, 3500, 2), 0.3, 1.2)
    return grit(layer((decay(rpg('metal_click'), 0.08), 0, -4), (drive(squelch, 0.4), 0.01, 0),
                      (decay(rpg('metal_click'), 0.08), 0.3, -8), length=0.4), 0.3)


def alarm(v: int) -> np.ndarray:
    siren = sfnote('5-125', 'C4', 3.0)
    pulse = seg(siren, 0.35, 0.42, 0.01, 0.08)
    pulse = drive(bpf(pulse, 450, 3000, 2), 0.5)
    return layer((pulse, 0, 0), (pulse, 0.5, 0), length=1.0)


# ---- loops

def mining_loop() -> np.ndarray:
    rng = np.random.default_rng(7)
    whine = bpf(repitch(sfnote('1-125', 'C5', 5.0), 1.0), 900, 7000, 2)
    hum = lpf(sfnote('8-125', 'C3', 5.0), 900, 2)
    crackle = np.zeros(int(4.5 * SR), np.float32)
    bits = [imp('mining', i) for i in range(5)] + [imp('glass_light', i) for i in range(5)]
    for _ in range(60):
        b = decay(hpf(repitch(bits[rng.integers(len(bits))], rng.uniform(1.6, 2.6)), 1200, 2), 0.05)
        b = b / (np.abs(b).max() + 1e-9)
        t = int(rng.uniform(0, 4.3) * SR)
        crackle[t:t + len(b)] += b[:len(crackle) - t] * rng.uniform(0.3, 1.0)
    whine = whine / np.sqrt(np.mean(whine ** 2))
    hum = hum / np.sqrt(np.mean(hum ** 2))
    crackle = crackle / np.sqrt(np.mean(crackle ** 2))
    src = layer((whine, 0, 0), (hum, 0, -5), (crackle, 0, -9), length=4.5)
    return loopify(src, 1.2, 2.0)


def engine_loop() -> np.ndarray:
    roar = lpf(repitch(sfnote('7-125', 'C4', 6.0), 0.8), 1600, 2)
    hum = lpf(sfnote('8-125', 'G2', 6.0), 500, 2)
    air = bpf(sfnote('3-122', 'C4', 6.0), 300, 4000, 2)
    grit = bpf(repitch(sfnote('1-125', 'C3', 6.0), 1.0), 500, 2500, 2)
    rms = lambda z: np.sqrt(np.mean(z[int(SR):int(5 * SR)] ** 2))  # noqa: E731
    src = layer((roar / rms(roar), 0, 0), (hum / rms(hum), 0, -6), (air / rms(air), 0, -9),
                (grit / rms(grit), 0, -10), length=6.0)
    return loopify(src, 2.0, 2.5, 0.4)


# ---- musical stings (orchestra from the soundfont, with a hall)

def sting(parts: list, length: float, rt: float = 2.4, wet: float = 0.32) -> np.ndarray:
    """parts: (program, dB, [(time s, dur s, note, vel)], drum?)."""
    song = compose.Song('sting', 'sting', 60)
    song.section('a', 'C | C | C | C')
    n = int(length * SR)
    mix = np.zeros((n, 2), np.float32)
    for i, (program, gain, notes, drum) in enumerate(parts):
        bank, prog = (int(x) for x in program.split('-'))
        t = compose.Track(f'p{i}', bank, prog, 'fx', drum=drum)
        for b, d, p, v in notes:
            t.note(b, d, p, v)
        base = os.path.join(SRC, f'sting_{i}')
        compose.write_midi(song, t, base + '.mid')
        x = dsp.fit(dsp.render_midi(base + '.mid', base + '.wav'), n)
        mix += x * dsp.undb(gain - dsp.lufs(x, 0.1) - 20)
    ir = dsp.impulse(rt, seed=11)
    w = dsp.reverb(mix, ir)[:n]
    w *= dsp.undb(dsp.lufs(mix, 0.1) + dsp.db(wet) - dsp.lufs(w, 0.1))
    y = (mix + w).mean(axis=1)
    f = int(0.4 * SR)
    y[-f:] *= np.linspace(1, 0, f) ** 2
    return y


def quest_start(v: int) -> np.ndarray:
    # New orders: the comm channel opens (a click and a burst of static), then a low, uneasy swell: an open fifth in
    # the trombones, tuba and tremolo strings, with a high tremolo E-flat sinking to D (the score's Phrygian colour).
    music = sting([
        ('0-57', -1, [(0.25, 1.6, 'D3', 92), (0.25, 1.6, 'A3', 88)], False),
        ('0-58', -3, [(0.25, 1.8, 'D2', 100)], False),
        ('0-44', -6, [(0.15, 1.9, 'D2', 96), (0.15, 1.9, 'A2', 92)], False),
        ('0-44', -15, [(0.3, 0.7, 'Eb5', 70), (1.0, 1.0, 'D5', 64)], False),
        ('0-47', -6, [(0.25, 1.2, 'D2', 100)], False),
        ('0-116', -6, [(0.25, 1.2, 'C2', 110)], False),
    ], 2.6, rt=2.4, wet=0.3)
    click = decay(tick(), 0.06)
    burst = radio(seg(static(), 0.2, 0.32, 0.002, 0.08), 450, 3200, 0.6)
    x = layer((music, 0, 0), (click, 0, -8), (burst, 0.01, -9), (click, 0.33, -12), length=2.6)
    return grit(dsp.tape(x, 0.4), 0.2)


def quest_done(v: int) -> np.ndarray:
    # Objective complete, without a fanfare: a short chug on A, then a heavy bolt slams home as the low brass,
    # distorted guitars and war drums land on D. Open fifths only (no third: neither cheery major nor sorry minor),
    # with a hiss and a burst of radio static in the tail.
    music = sting([
        ('0-57', 0, [(0, 0.16, 'A2', 100), (0, 0.16, 'E3', 96),
                     (0.2, 1.8, 'D2', 120), (0.2, 1.8, 'A2', 116), (0.2, 1.8, 'D3', 112)], False),
        ('0-58', -2, [(0, 0.16, 'A1', 100), (0.2, 2.0, 'D1', 120)], False),
        ('0-60', -6, [(0.2, 1.6, 'A3', 96), (0.2, 1.6, 'D4', 92)], False),
        ('0-30', -9, [(0, 0.14, 'A2', 108), (0, 0.14, 'E3', 102),
                      (0.2, 1.4, 'D2', 118), (0.2, 1.4, 'A2', 112), (0.2, 1.4, 'D3', 108)], False),
        ('0-116', -3, [(0, 0.5, 'C2', 100), (0.2, 1.5, 'C2', 127)], False),
        ('8-116', -6, [(0.2, 1.5, 'C2', 120)], False),
        ('0-48', -9, [(0.2, 1.8, 'D2', 100), (0.2, 1.8, 'A2', 96)], False),
        ('0-52', -11, [(0.25, 1.6, 'D3', 84), (0.25, 1.6, 'A3', 80)], False),
    ], 2.8, rt=2.2, wet=0.28)
    bolt = layer((repitch(imp('metal_heavy', 2), 0.62), 0, 0), (repitch(imp('punch_heavy', 1), 0.55), 0, -2),
                 (decay(repitch(nz(sfnote('3-124', 'C4', 1.0)), 0.7), 0.5), 0.01, -8))
    air = decay(hpf(hiss('C5', 0.8), 1800, 2), 0.6, 1.3)
    crackle = radio(decay(static(1.2), 0.7, 1.4), 600, 4000, 0.6)
    x = layer((music, 0, 0), (bolt, 0.2, -4), (air, 0.3, -20), (crackle, 0.22, -21), length=2.8)
    return grit(dsp.tape(x, 0.45), 0.2)


def blueprint(v: int) -> np.ndarray:
    # A schematic comes through: a burst of data chatter (static grains and relay ticks), a lock clunk, then a cold,
    # low bloom of choir and strings over a bowed-metal drone (a struck bell through a comb tuned to D2). No chimes.
    rng = np.random.default_rng(55)
    lock = layer((repitch(rpg('metal_latch'), 0.8), 0, 0), (decay(repitch(imp('punch_medium', 2), 0.7), 0.25), 0, -4))
    drone = decay(comb(repitch(imp('bell_heavy', 1), 0.5), 73.42, 0.93, 0.9), 1.8, 1.4)
    music = sting([
        ('0-52', 0, [(0.55, 1.8, 'D3', 86), (0.55, 1.8, 'A3', 82)], False),
        ('0-49', -3, [(0.55, 1.9, 'D2', 92), (0.55, 1.9, 'A2', 88)], False),
        ('0-60', -7, [(0.6, 1.4, 'A3', 84)], False),
    ], 2.8, rt=2.8, wet=0.34)
    x = layer((music, 0, 0), *chatter(rng, 0.0, 0.5, 14, -9), (lock, 0.52, -3), (drone, 0.55, -9), length=2.8)
    return grit(dsp.tape(x, 0.4), 0.25)


def death(v: int) -> np.ndarray:
    # A clashing low-brass cluster, tuba, taiko and a timpani roll over thunder, while the comm signal breaks up
    # into static and drops out.
    rng = np.random.default_rng(90)
    music = sting([
        ('0-57', 0, [(0, 2.2, 'D2', 112), (0, 2.2, 'Eb2', 104), (0, 2.2, 'A2', 106)], False),
        ('0-58', -3, [(0, 2.6, 'D1', 112)], False),
        ('0-116', -3, [(0, 1.5, 'C2', 124), (0.28, 1.0, 'G2', 96)], False),
        ('0-47', -6, [(0, 1.0, 'D2', 120)] + [(1.0 + k / 7, 1 / 7, 'D2', 90 - 2 * k) for k in range(10)], False),
        ('2-122', -6, [(0, 3.0, 'C4', 110)], False),
    ], 4.2, rt=3.0, wet=0.36)
    lost = seg(static(), 0.1, 1.7, 0.01, 0.01)
    n = len(lost)
    gate = np.ones(n, np.float32)
    gate[int(0.9 * SR):] = stutter(n - int(0.9 * SR), rng, (0.03, 0.09), (0.03, 0.12)) * np.linspace(1, 0.3, n - int(0.9 * SR))
    lost = radio(lost * gate, 500, 3500, 0.7)
    x = layer((music, 0, 0), (lost, 0.15, -16), length=4.2)
    return grit(dsp.tape(x, 0.4), 0.2)


def respawn(v: int) -> np.ndarray:
    # MOTH reprints the ship: machinery spools up (an engine recording swept up in speed, relays clacking), the
    # clamps let go with a deep thud and a hiss, and the low strings and brass settle on an open fifth.
    spool = bpf(glide(nz(sfnote('1-125', 'C4', 2.5)), 0.35, 1.25, 1.15, 1.6), 120, 3000, 2)
    fade = int(0.3 * SR)
    spool[:fade] *= np.linspace(0, 1, fade) ** 2
    spool[-int(0.03 * SR):] *= np.linspace(1, 0, int(0.03 * SR))
    relays = [(lpf(decay(repitch(tick(), r), 0.05), 5000, 2), t, -12) for t, r in ((0.0, 0.9), (0.12, 1.0), (0.5, 1.1), (0.85, 1.2))]
    clamp = layer((repitch(rpg('metal_latch'), 0.75), 0, 0), (decay(repitch(imp('plate_heavy', 2), 0.55), 0.6), 0.01, -3),
                  (repitch(imp('punch_heavy', 2), 0.5), 0, -1))
    air = decay(hpf(hiss('C5', 0.9), 1500, 2), 0.8, 1.2)
    music = sting([
        ('0-49', 0, [(1.15, 2.0, 'D2', 96), (1.15, 2.0, 'A2', 92), (1.15, 2.0, 'D3', 88)], False),
        ('0-57', -3, [(1.15, 1.8, 'D2', 100), (1.15, 1.8, 'A2', 96)], False),
        ('0-52', -8, [(1.2, 1.8, 'D3', 80), (1.2, 1.8, 'A3', 76)], False),
        ('0-116', -4, [(1.15, 1.2, 'C2', 118)], False),
    ], 3.4, rt=2.6, wet=0.3)
    x = layer((music, 0, 0), (spool, 0, -8), *relays, (clamp, 1.15, -3), (air, 1.2, -18), length=3.4)
    return grit(dsp.tape(x, 0.45), 0.2)


# ------------------------------------------------------------------------------------------------ catalogue

# name: (builder, variants, target dB for the loudest 150 ms window)
ONESHOTS = {
    'blaster': (blaster, 3, -14), 'cannon': (cannon, 2, -11), 'hit_hull': (hit_hull, 3, -14),
    'hit_shield': (hit_shield, 2, -15), 'hit_rock': (hit_rock, 2, -18), 'explode_small': (explode_small, 2, -10),
    'explode_big': (explode_big, 1, -8), 'rock_break': (rock_break, 2, -12),
    'wreck_break': (wreck_break, 2, -12), 'pickup_scrap': (pickup_scrap, 2, -18),
    'pickup_ore': (pickup_ore, 2, -18), 'pickup_crystal': (pickup_crystal, 1, -18), 'credits': (credits, 2, -17),
    'build_place': (build_place, 2, -15), 'build_remove': (build_remove, 1, -16), 'repair': (repair, 1, -16),
    'jettison': (jettison, 2, -14),
    'error': (error, 1, -16), 'dock': (dock, 1, -13), 'undock': (undock, 1, -15), 'click': (click, 2, -22),
    'ui_open': (ui_open, 1, -21), 'comm': (comm, 1, -18), 'alarm': (alarm, 1, -15),
    'quest_start': (quest_start, 1, -13), 'quest_done': (quest_done, 1, -12), 'blueprint': (blueprint, 1, -13),
    'death': (death, 1, -10), 'respawn': (respawn, 1, -13),
    'laser': (laser, 2, -15), 'missile': (missile, 2, -14), 'flak': (flak, 2, -12), 'railgun': (railgun, 2, -10),
    'pointdef': (pointdef, 2, -18), 'refit': (refit, 1, -15),
}
LOOPS = {'mining': (mining_loop, -19), 'engine': (engine_loop, -21)}


def finish(x: np.ndarray, target: float) -> np.ndarray:
    x = x.astype(np.float32)
    x = x - float(np.mean(x))
    x = x * dsp.undb(target - dsp.loudest_window(x))
    if np.abs(x).max() > dsp.undb(-3):
        x = dsp.limit(x, -3.0, lookahead=0.002, release=0.03)
    return x


def mp3_b64(x: np.ndarray) -> str:
    buf = io.BytesIO()
    sf.write(buf, np.clip(x, -1, 1), SR, format='MP3', compression_level=0.5, bitrate_mode='VARIABLE')
    return base64.b64encode(buf.getvalue()).decode('ascii')


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    clips, rows, plots = {}, [], {}
    for name, (fn, variants, target) in ONESHOTS.items():
        for v in range(variants):
            x = finish(fn(v), target)
            key = f'{name}.{v}'
            clips[key] = mp3_b64(x)
            plots[key] = x
            rows.append((key, len(x) / SR, dsp.loudest_window(x), dsp.db(float(np.abs(x).max())), dsp.centroid(x)))
    loops = {}
    for name, (fn, target) in LOOPS.items():
        x = fn().astype(np.float32)
        x *= dsp.undb(target - 10 * np.log10(np.mean(x.astype(np.float64) ** 2) + 1e-12))
        n = len(x)  # limit as a circular signal (three copies, keep the middle) so the seam stays seamless
        x = dsp.limit(np.concatenate([x, x, x]), -4.0, lookahead=0.002, release=0.03)[n:2 * n]
        period = len(x) / SR
        clips[f'{name}.0'] = mp3_b64(np.concatenate([x, x[:int(LOOP_MARGIN * SR)]]))
        loops[name] = round(period, 6)
        plots[f'{name} loop'] = x
        rows.append((f'{name}.0 (loop)', period, dsp.loudest_window(x), dsp.db(float(np.abs(x).max())), dsp.centroid(x)))
        step = float(np.abs(x[0] - x[-1]))
        rows.append((f'  seam step {step:.4f} vs median {float(np.median(np.abs(np.diff(x)))):.4f}', 0, 0, 0, 0))
    os.makedirs(os.path.dirname(PACK), exist_ok=True)
    with open(PACK, 'w', encoding='ascii') as fh:
        json.dump({'loops': loops, 'margin': LOOP_MARGIN, 'clips': clips}, fh, separators=(',', ':'))
    lines = [f'{"clip":24} {"sec":>5} {"loud150":>8} {"peak":>6} {"centroid":>8}']
    lines += [f'{a:24} {b:5.2f} {c:8.1f} {d:6.1f} {e:8.0f}' if b else a for a, b, c, d, e in rows]
    lines.append(f'\nsfx.json {os.path.getsize(PACK) / 1e3:.0f} kB, {len(clips)} clips')
    report = '\n'.join(lines)
    open(os.path.join(OUT, 'report.txt'), 'w', encoding='utf-8').write(report + '\n')
    dsp.plot_clips(plots, os.path.join(OUT, 'waveforms.png'), cols=6)
    print(report)


if __name__ == '__main__':
    main()
