"""
Build Driftborn's sound effects from recordings: Kenney's CC0 foley (metal, plate, mining, glass, latches, doors)
and the recorded effect samples in the GeneralUser GS soundfont (gunshot, explosion, thunder, jet, burst, siren),
processed into sci-fi sounds. Musical stings are rendered from the soundfont's orchestra with reverb.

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


def loopify(x: np.ndarray, start: float, period: float, xfade: float = 0.25) -> np.ndarray:
    """A seamless loop of `period` seconds cut from a sustained recording: the material just past the end is
    crossfaded (equal power) over the loop's head, so the end flows into the start."""
    a, p, f = int(start * SR), int(period * SR), int(xfade * SR)
    y = x[a:a + p].copy()
    t = np.linspace(0, np.pi / 2, f)
    y[:f] = y[:f] * np.sin(t) + x[a + p:a + p + f] * np.cos(t)
    return y


# ------------------------------------------------------------------------------------------------ effects

def blaster(v: int) -> np.ndarray:
    # A broadband strike (heavy metal + plate, first few ms) sent down the dispersive chain: the highs arrive at
    # once and the lows ~0.1 s later, so it comes out as a falling 'peeew'.
    w = int(0.008 * SR)
    fade = np.hanning(2 * w)[w:]
    strike = imp('metal_heavy', v)[:w] * fade + 0.7 * imp('plate_medium', v + 1)[:w] * fade
    strike = repitch(strike, (0.8, 0.9, 0.72)[v])
    pew = disperse(strike, (200, 180, 220)[v], (-0.93, -0.925, -0.935)[v])
    pew = hpf(pew, 220, 2)
    ring = decay(repitch(imp('metal_light', v + 2), (1.7, 1.5, 1.9)[v]), 0.16)
    snap = decay(hpf(sfnote('0-127', 'C5', 0.5), 1500, 2), 0.03)
    x = layer((pew, 0, 0), (ring, 0, -14), (snap, 0, -18), length=0.3)
    return drive(x, 0.3) * dsp.env(len(x), 0.001, 0.3, 0.0, 1.3)


def cannon(v: int) -> np.ndarray:
    boom = repitch(sfnote('0-127', 'C4', 0.6), (0.62, 0.55)[v])
    thump = repitch(imp('punch_heavy', v), 0.7)
    body = decay(repitch(imp('plate_heavy', v + 1), 0.55), 0.6)
    strike = imp('metal_heavy', v)[:int(0.01 * SR)]
    choom = lpf(disperse(strike, 160, -0.95), 2500, 2)
    blast = decay(lpf(sfnote('9-125', 'C4', 0.6), 3000, 2), 0.5)
    x = layer((boom, 0, 0), (thump, 0, -2), (body, 0.005, -9), (choom, 0, -4), (blast, 0, -8), length=0.9)
    return drive(hpf(x, 45, 2), 0.25) * dsp.env(int(0.9 * SR), 0.001, 0.85, 0.0, 1.8)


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
    rng = np.random.default_rng(10 + v)
    core = decay(repitch(sfnote('3-127', 'C4', 1.5), (0.8, 0.72)[v]), 1.4, 1.6)
    crack = decay(repitch(sfnote('0-127', 'C4', 0.6), 0.5), 0.5)
    metal = decay(repitch(imp('plate_heavy', v + 2), 0.6), 0.7)
    rumble = decay(lpf(repitch(sfnote('2-122', 'C4', 2.0), 0.9), 900, 2), 1.4, 1.4)
    debris = scatter(rng, [imp('metal_light', i) for i in range(5)] + [imp('glass_light', i) for i in range(3)],
                     7, 0.06, 0.7, -14)
    x = layer((core, 0, 0), (crack, 0, -4), (metal, 0.01, -9), (rumble, 0, -5), *debris, length=1.5)
    return drive(hpf(x, 40, 2), 0.3) * dsp.env(int(1.5 * SR), 0.001, 1.45, 0.0, 1.6)


def explode_big(v: int) -> np.ndarray:
    rng = np.random.default_rng(20 + v)
    rumble = decay(lpf(repitch(sfnote('2-122', 'C4', 3.0), 0.7), 1200, 2), 2.6, 1.3)
    core = decay(repitch(sfnote('3-127', 'C4', 2.0), 0.62), 2.0, 1.5)
    thump = repitch(imp('punch_heavy', 3), 0.5)
    groan = decay(repitch(imp('bell_heavy', 2), 0.45), 1.8)
    fire = decay(lpf(repitch(sfnote('9-125', 'C4', 1.0), 0.6), 2500, 2), 1.0)
    debris = scatter(rng, [imp('metal_light', i) for i in range(5)] + [imp('metal_medium', i) for i in range(5)]
                     + [imp('glass_light', i) for i in range(5)], 14, 0.08, 1.6, -13, (0.7, 1.3))
    x = layer((rumble, 0, -2), (core, 0, 0), (thump, 0, -2), (groan, 0.04, -10), (fire, 0.02, -7), *debris, length=2.8)
    return drive(hpf(x, 35, 2), 0.35) * dsp.env(int(2.8 * SR), 0.001, 2.75, 0.0, 1.5)


def rock_break(v: int) -> np.ndarray:
    rng = np.random.default_rng(30 + v)
    crack = repitch(imp('mining', v), 0.72)
    split = decay(repitch(imp('plank_medium', v + 1), 0.6), 0.5)
    sub = repitch(imp('wood_heavy', v), 0.8)
    rubble = scatter(rng, [imp('mining', i) for i in range(5)] + [imp('generic_light', i) for i in range(5)],
                     9, 0.05, 0.6, -10, (1.0, 1.6))
    x = layer((crack, 0, 0), (split, 0.02, -4), (sub, 0, -2), *rubble, length=1.1)
    return x * dsp.env(len(x), 0.001, 1.05, 0.0, 1.5)


def pickup_scrap(v: int) -> np.ndarray:
    return layer((decay(repitch(imp('metal_light', v + 1), 1.35), 0.22), 0, 0),
                 (decay(rpg('metal_click'), 0.12), 0.02, -8), length=0.26)


def pickup_ore(v: int) -> np.ndarray:
    return layer((decay(repitch(imp('mining', v + 2), 1.6), 0.16), 0, 0),
                 (decay(repitch(imp('generic_light', v), 1.4), 0.1), 0.03, -6), length=0.22)


def pickup_crystal(v: int) -> np.ndarray:
    return layer((decay(repitch(imp('glass_light', v), 1.5), 0.3), 0, 0),
                 (decay(comb(repitch(imp('glass_medium', v + 2), 2.0), 880, 0.8, 0.5), 0.45), 0.05, -5), length=0.5)


def credits(v: int) -> np.ndarray:
    return drive(decay(repitch(rpg('handle_coins_2' if v else 'handle_coins'), 1.1), 0.45, 1.5), 0.4)


def build_place(v: int) -> np.ndarray:
    return layer((rpg('metal_latch'), 0, -2), (decay(repitch(imp('plate_medium', v), 0.8), 0.35), 0.02, 0),
                 (decay(repitch(imp('punch_medium', v), 0.8), 0.25), 0.02, -3), length=0.42)


def build_remove(v: int) -> np.ndarray:
    return layer((decay(repitch(rpg('door_open_2'), 0.85), 0.45), 0, 0),
                 (decay(repitch(imp('metal_medium', v + 1), 0.7), 0.3), 0.05, -4), length=0.5)


def repair(v: int) -> np.ndarray:
    return layer((decay(repitch(rpg('metal_click'), 0.9), 0.12), 0, 0), (decay(rpg('metal_click'), 0.12), 0.11, -2),
                 (decay(repitch(rpg('metal_latch'), 0.8), 0.2), 0.24, 0),
                 (decay(repitch(imp('plate_light', 1), 0.9), 0.3), 0.26, -8), length=0.6)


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
    return decay(hpf(repitch(rpg('metal_click'), (1.35, 1.2)[v]), 600, 2), 0.07, 1.5)


def ui_open(v: int) -> np.ndarray:
    return layer((decay(hpf(repitch(rpg('cloth_belt'), 1.3), 900, 2), 0.25), 0, -4),
                 (decay(repitch(rpg('metal_latch'), 1.4), 0.1), 0.06, 0), length=0.3)


def comm(v: int) -> np.ndarray:
    squelch = decay(bpf(sfnote('11-127', 'E4', 0.4), 450, 3500, 2), 0.3, 1.2)
    return layer((decay(rpg('metal_click'), 0.08), 0, -4), (drive(squelch, 0.4), 0.01, 0),
                 (decay(rpg('metal_click'), 0.08), 0.3, -8), length=0.4)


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
    return sting([
        ('1-60', 0, [(0, 1.3, 'D3', 96), (0, 1.3, 'A3', 90)], False),
        ('0-47', -4, [(0, 1.5, 'D2', 104)], False),
        ('0-53', -6, [(0.12, 1.6, 'D4', 70), (0.12, 1.6, 'F4', 66), (0.12, 1.6, 'A4', 66)], False),
        ('0-43', -6, [(0, 1.6, 'D2', 90)], False),
    ], 3.0)


def quest_done(v: int) -> np.ndarray:
    return sting([
        ('0-61', 0, [(0, 0.34, 'Bb3', 100), (0, 0.34, 'D4', 96), (0, 0.34, 'F4', 96),
                     (0.4, 0.34, 'C4', 104), (0.4, 0.34, 'E4', 100), (0.4, 0.34, 'G4', 100),
                     (0.8, 1.7, 'D4', 112), (0.8, 1.7, 'F#4', 108), (0.8, 1.7, 'A4', 108), (0.8, 1.7, 'D5', 108)], False),
        ('0-60', -4, [(0, 0.34, 'Bb2', 96), (0, 0.34, 'F3', 92), (0.4, 0.34, 'C3', 100), (0.4, 0.34, 'G3', 96),
                      (0.8, 1.7, 'D3', 108), (0.8, 1.7, 'A3', 104)], False),
        ('0-47', -5, [(0, 0.4, 'F2', 92), (0.4, 0.4, 'G2', 96), (0.8, 1.2, 'D2', 118)], False),
        ('0-116', -5, [(0.8, 1.0, 'C2', 112)], False),
        ('0-48', -10, [(0.8, 2.0, 57, 100)], True),
        ('0-52', -7, [(0.8, 1.8, 'D4', 82), (0.8, 1.8, 'F#4', 78), (0.8, 1.8, 'A4', 78)], False),
    ], 3.6)


def blueprint(v: int) -> np.ndarray:
    gliss = [(0.025 * i, 0.4, p, 70 + i) for i, p in enumerate(['D4', 'E4', 'F4', 'G4', 'A4', 'Bb4', 'C5', 'D5', 'E5', 'F5', 'G5', 'A5'])]
    return sting([
        ('0-8', 0, [(0.30, 1.4, 'A5', 84), (0.42, 1.3, 'D6', 84), (0.54, 1.2, 'F6', 84), (0.66, 1.2, 'A6', 88)], False),
        ('0-46', -6, gliss, False),
        ('0-92', -9, [(0.2, 1.8, 'D5', 72), (0.2, 1.8, 'A5', 68)], False),
        ('0-53', -10, [(0.3, 1.6, 'D4', 62), (0.3, 1.6, 'A4', 60)], False),
    ], 3.0, rt=3.0, wet=0.4)


def death(v: int) -> np.ndarray:
    return sting([
        ('0-57', 0, [(0, 2.2, 'D2', 112), (0, 2.2, 'Eb2', 104), (0, 2.2, 'A2', 106)], False),
        ('0-58', -3, [(0, 2.6, 'D1', 112)], False),
        ('0-116', -3, [(0, 1.5, 'C2', 124), (0.28, 1.0, 'G2', 96)], False),
        ('0-47', -6, [(0, 1.0, 'D2', 120)] + [(1.0 + k / 7, 1 / 7, 'D2', 90 - 2 * k) for k in range(10)], False),
        ('0-53', -6, [(0.35, 0.65, 'A4', 74), (0.95, 0.65, 'F4', 70), (1.55, 1.2, 'D4', 66)], False),
        ('2-122', -6, [(0, 3.0, 'C4', 110)], False),
    ], 4.2, rt=3.0, wet=0.36)


def respawn(v: int) -> np.ndarray:
    return sting([
        ('0-119', -2, [(0, 1.36, 'C4', 96)], False),
        ('0-52', 0, [(1.36, 1.6, 'D4', 80), (1.36, 1.6, 'F4', 76), (1.36, 1.6, 'A4', 76), (1.36, 1.6, 'D5', 76)], False),
        ('0-49', -4, [(1.36, 1.8, 'D3', 76), (1.36, 1.8, 'A3', 72), (1.36, 1.8, 'D4', 72)], False),
        ('0-8', -6, [(1.36, 1.2, 'D6', 84), (1.5, 1.2, 'A5', 80)], False),
    ], 3.6)


# ------------------------------------------------------------------------------------------------ catalogue

# name: (builder, variants, target dB for the loudest 150 ms window)
ONESHOTS = {
    'blaster': (blaster, 3, -14), 'cannon': (cannon, 2, -11), 'hit_hull': (hit_hull, 3, -14),
    'hit_shield': (hit_shield, 2, -15), 'hit_rock': (hit_rock, 2, -18), 'explode_small': (explode_small, 2, -10),
    'explode_big': (explode_big, 1, -8), 'rock_break': (rock_break, 2, -12), 'pickup_scrap': (pickup_scrap, 2, -18),
    'pickup_ore': (pickup_ore, 2, -18), 'pickup_crystal': (pickup_crystal, 1, -18), 'credits': (credits, 2, -17),
    'build_place': (build_place, 2, -15), 'build_remove': (build_remove, 1, -16), 'repair': (repair, 1, -16),
    'error': (error, 1, -16), 'dock': (dock, 1, -13), 'undock': (undock, 1, -15), 'click': (click, 2, -22),
    'ui_open': (ui_open, 1, -21), 'comm': (comm, 1, -18), 'alarm': (alarm, 1, -15),
    'quest_start': (quest_start, 1, -13), 'quest_done': (quest_done, 1, -11), 'blueprint': (blueprint, 1, -13),
    'death': (death, 1, -10), 'respawn': (respawn, 1, -14),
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
