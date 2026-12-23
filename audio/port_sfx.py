"""
Sound effects for the Godot version: heavier than render_sfx.py's, from the same recordings and helpers.

Each weapon and blast is built in five layers: a broadband crack, a body, a sub-bass hit, the machinery, and a tail.
Distance, direction and the echo of the place are added while playing (godot/web/public/audio.js), so clips stay dry.

Output: godot/web/public/sfx.json (same format as public/audio/sfx.json)
Analysis: .audio/build/port_sfx/report.txt and waveforms.png

Usage (from the project root):  .audio/venv/Scripts/python -I audio/port_sfx.py
"""
from __future__ import annotations

import json
import os
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402

import compose  # noqa: E402
import dsp  # noqa: E402
import render_sfx as R  # noqa: E402
from dsp import SR, bpf, hpf, layer, lpf, repitch, trim  # noqa: E402
from render_sfx import (boom, comb, crack, crackle, darken, decay, drive, glide, hiss, imp, loopify, nz, room, rpg,  # noqa: E402
                        scatter, seg, static, stutter, tick, turbulence, wnoise)

OUT = os.path.join(dsp.BUILD, 'port_sfx')
PACK = os.path.join(dsp.ROOT, 'godot', 'web', 'public', 'sfx.json')
_cache: dict = {}


def sfnote(program: str, note: str = 'C4', dur: float = 1.0, vel: int = 110) -> np.ndarray:
    """render_sfx.sfnote with a cache on disk, safe to share between processes."""
    key = f'{program}_{note}_{dur}_{vel}'.replace('#', 's')
    if key not in _cache:
        os.makedirs(R.SRC, exist_ok=True)
        path = os.path.join(R.SRC, f'port_{key}.npy')
        if not os.path.exists(path):
            base = os.path.join(R.SRC, f'port_{key}_{os.getpid()}')
            song = compose.Song('sfx', 'sfx', 60)
            song.section('a', 'C | C | C | C')
            bank, prog = (int(x) for x in program.split('-'))
            t = compose.Track('n', bank, prog, 'fx')
            t.note(0, dur, note, vel)
            compose.write_midi(song, t, base + '.mid')
            x = trim(dsp.render_midi(base + '.mid', base + '.wav').mean(axis=1), -60)
            os.remove(base + '.mid')
            os.remove(base + '.wav')
            np.save(base + '.npy', x)
            try:
                os.replace(base + '.npy', path)
            except PermissionError:  # another process got there first and is reading it
                os.remove(base + '.npy')
            _cache[key] = x
            return x.copy()
        _cache[key] = np.load(path)
    return _cache[key].copy()


R.sfnote = sfnote


def rng_of(name: str, v: int):
    return np.random.default_rng(sum(ord(c) * 31 ** i for i, c in enumerate(name)) % 100003 + v)


def sub(rate: float, seconds: float) -> np.ndarray:
    """The hit you feel: two big drums tuned far down, low-passed, with just enough drive to show on small speakers."""
    x = layer((repitch(nz(sfnote('8-116', 'C2', 1.5)), rate), 0, 0), (repitch(nz(sfnote('0-116', 'C2', 1.5)), rate * 0.92), 0, -3))
    return hpf(decay(drive(lpf(x, 200, 3), 0.45), seconds, 1.3), 28, 2)


def tear(v: int, seconds: float, rate: float = 0.6) -> np.ndarray:
    """Plating giving way: a creaking door slowed down and driven, through the ring of a heavy plate."""
    creak = repitch(nz(sfnote('2-124', 'C4', 2.0)), rate)
    x = drive(bpf(comb(creak, 130 + 17 * v, 0.7, 0.4), 160, 4200, 2), 0.75)
    return decay(x, seconds, 1.2)


def grunt(rate: float, seconds: float, v: int = 0) -> np.ndarray:
    """The same blow as `sub`, driven until its harmonics fill 250-1300 Hz: how a phone speaker gets to play it."""
    x = drive(drive(boom(rate, v), 1.0), 0.8)
    return decay(nz(bpf(x, 250, 1300, 2)), seconds, 1.6)


def fall(n: int, *points: tuple) -> np.ndarray:
    """The shape of a hit: (seconds, dB) points, straight lines between them, silent by the end."""
    t = np.arange(n) / SR
    g = 10 ** (np.interp(t, [p[0] for p in points], [p[1] for p in points]) / 20)
    g[:22] *= np.linspace(0, 1, 22)
    f = min(n, int(0.06 * SR))
    g[-f:] *= np.linspace(1, 0, f)
    return g.astype(np.float32)


def glue(x: np.ndarray, n: int, low: float, squeeze: float = -16, ratio: float = 3.0, hot: float = 0.4) -> np.ndarray:
    """Presses the layers into one sound. That flattens it, so every hit is then shaped with `fall`."""
    x = dsp.compress(nz(dsp.fit(x, n)), squeeze, ratio, 0.003, 0.1)
    return nz(drive(hpf(x, low, 2), hot))


# ------------------------------------------------------------------------------------------------ guns

def blaster(v: int) -> np.ndarray:
    rng = rng_of('blaster', v)
    n = int(0.55 * SR)
    r = (1.0, 0.94, 1.05, 0.98)[v]
    snap = crack(v, 1.05 * r, 0.04)
    punch = decay(lpf(drive(repitch(nz(imp('punch_heavy', v)), 0.85 * r), 0.5), 1500, 2), 0.17)
    low = decay(boom(0.74 * r, v), 0.24)
    arc = seg(static(), rng.uniform(0.2, 1.4), 0.15, 0.0005, 0.06)
    arc = drive(comb(bpf(arc, 380, 3600, 2), 110 * r, 0.82, 0.6), 0.7) * dsp.env(len(arc), 0.0005, 0.14, 0.0, 1.8)
    mech = layer((decay(repitch(nz(imp('metal_medium', v + 1)), 1.05 * r), 0.07), 0, 0), (decay(repitch(nz(rpg('metal_latch')), 1.2 * r), 0.08), 0.03, -4))
    air = darken(wnoise(0.45), 7500, 380, 0.6) * dsp.env(int(0.45 * SR), 0.001, 0.42, 0.0, 2.6)
    x = layer((snap, 0, -2), (punch, 0, -1), (low, 0, -1), (sub(0.66 * r, 0.3), 0, -3), (grunt(0.74 * r, 0.16, v), 0, -4), (arc, 0.002, -6), (mech, 0.055, -13), (air, 0.001, -12))
    return glue(room(x, 0.4, 0.1, seed=5 + v), n, 44) * fall(n, (0, 4), (0.012, 0), (0.05, -2), (0.12, -6), (0.25, -16), (0.4, -30), (0.55, -52))


def reaver(v: int) -> np.ndarray:
    # The same class of gun, badly kept: loose metal rattles and the arc spits. You can tell who is firing.
    rng = rng_of('reaver', v)
    n = int(0.55 * SR)
    r = (0.86, 0.8, 0.9)[v]
    snap = crack(v + 2, 1.2 * r, 0.035)
    clang = decay(comb(repitch(nz(imp('metal_heavy', v)), 0.95 * r), 210 * r, 0.8, 0.5), 0.2)
    low = decay(boom(0.8 * r, v + 1), 0.2)
    arc = seg(static(), rng.uniform(0.2, 1.2), 0.24, 0.0005, 0.08)
    arc = drive(bpf(arc, 500, 3000, 2), 0.85) * stutter(len(arc), rng, (0.006, 0.02), (0.003, 0.012), 0.001)
    rattle = scatter(rng, [nz(imp('tin_medium', i)) for i in range(5)], 4, 0.05, 0.3, -17, (0.9, 1.3))
    air = darken(wnoise(0.4), 5000, 400, 0.6) * dsp.env(int(0.4 * SR), 0.001, 0.36, 0.0, 2.4)
    x = layer((snap, 0, -3), (clang, 0, -4), (low, 0, -1), (sub(0.7 * r, 0.25), 0, -4), (grunt(0.8 * r, 0.14, v), 0, -5), (arc, 0.004, -5), (air, 0.001, -13), *rattle)
    return glue(room(x, 0.4, 0.12, seed=15 + v), n, 48, hot=0.55) * fall(n, (0, 4), (0.012, 0), (0.05, -2), (0.13, -6), (0.3, -19), (0.55, -48))


def cannon(v: int) -> np.ndarray:
    rng = rng_of('cannon', v)
    n = int(1.9 * SR)
    r = (1.0, 0.93, 1.05)[v]
    snap = layer((crack(v, 0.82 * r, 0.09), 0, 0), (crack(v + 2, 0.7 * r, 0.07), 0.009, -3))
    low = boom(0.5 * r, v)
    core = darken(decay(repitch(nz(sfnote('3-127', 'C4', 1.5)), 0.62 * r), 0.9, 1.7), 5200, 700)
    hull = decay(repitch(nz(imp('plate_heavy', v + 1)), 0.44 * r), 1.0)
    air = darken(wnoise(1.5), 9000, 260, 0.55) * dsp.env(int(1.5 * SR), 0.001, 1.45, 0.0, 2.3)
    slap = lpf(layer((crack(v + 1, 0.7, 0.06), 0, 0), (boom(0.6, v + 1), 0, -3)), 1500, 2)
    breech = layer((decay(repitch(nz(imp('metal_heavy', v + 2)), 0.6), 0.3), 0, 0), (decay(repitch(nz(rpg('metal_latch')), 0.62), 0.25), 0.11, -2),
                   (decay(lpf(hiss('C4', 0.6), 3000, 2), 0.4, 1.4), 0.05, -9))
    x = layer((snap, 0, 0), (low, 0, 0), (sub(0.4 * r, 0.9), 0, 0), (core, 0.004, -4), (hull, 0.006, -9), (air, 0.002, -8), (slap, 0.17, -13),
              (grunt(0.55 * r, 0.5, v), 0, -4), (breech, 0.34, -7), *crackle(rng, 0.05, 0.8, 45, 5, -22))
    return glue(room(x, 0.9, 0.14, seed=25 + v), n, 32, -18, 3.2, 0.45) * fall(n, (0, 4), (0.015, 0), (0.1, -2), (0.3, -9), (0.6, -16), (1.1, -28), (1.9, -58))


# ------------------------------------------------------------------------------------------------ impacts

def hit(v: int) -> np.ndarray:
    rng = rng_of('hit', v)
    n = int(0.75 * SR)
    r = (1.0, 0.9, 1.08, 0.95)[v]
    crunch = decay(repitch(nz(imp(('metal_heavy', 'plate_heavy', 'metal_heavy', 'plate_medium')[v], v)), 0.66 * r), 0.42)
    thump = decay(drive(repitch(nz(imp('punch_heavy', v)), 0.72 * r), 0.4), 0.22)
    snap = crack(v + 1, 1.3 * r, 0.025)
    spit = scatter(rng, [nz(imp('metal_light', i)) for i in range(5)] + [nz(imp('tin_medium', i)) for i in range(3)], 4, 0.05, 0.4, -15, (0.9, 1.5))
    x = layer((snap, 0, -5), (crunch, 0, 0), (thump, 0, -1), (sub(0.7 * r, 0.22), 0, -6), (grunt(0.8 * r, 0.12, v), 0, -7), *spit, *crackle(rng, 0.01, 0.35, 60, 8, -19))
    return glue(room(x, 0.35, 0.08, seed=35 + v), n, 48) * fall(n, (0, 4), (0.012, 0), (0.05, -2), (0.14, -7), (0.35, -18), (0.75, -48))


def hit_heavy(v: int) -> np.ndarray:
    rng = rng_of('hit_heavy', v)
    n = int(1.4 * SR)
    r = (1.0, 0.92)[v]
    metal = layer((repitch(nz(imp('metal_heavy', v)), 0.5 * r), 0, 0), (repitch(nz(imp('plate_heavy', v + 2)), 0.48 * r), 0.006, -1))
    x = layer((crack(v, 0.9 * r, 0.06), 0, -1), (decay(metal, 0.8), 0, -2), (boom(0.56 * r, v), 0, -1), (sub(0.46 * r, 0.6), 0, -1), (grunt(0.6 * r, 0.35, v), 0, -5),
              (tear(v, 0.6), 0.05, -7), (darken(wnoise(0.9), 7000, 300, 0.6) * dsp.env(int(0.9 * SR), 0.001, 0.85, 0.0, 2.2), 0, -10),
              *scatter(rng, [nz(imp('metal_medium', i)) for i in range(5)] + [nz(imp('metal_light', i)) for i in range(5)], 8, 0.08, 0.9, -13, (0.7, 1.2)),
              *crackle(rng, 0.03, 0.9, 70, 6, -18))
    return glue(room(x, 0.7, 0.12, seed=45 + v), n, 36, -18) * fall(n, (0, 4), (0.015, 0), (0.12, -4), (0.4, -12), (0.8, -23), (1.4, -55))


def shield_hit(v: int) -> np.ndarray:
    # Energy soaking up a round: a soft deep thud, and arcs crawling away over the lattice.
    rng = rng_of('shield', v)
    n = int(0.8 * SR)
    f = (92.5, 98.0, 87.3)[v]
    arcs = seg(static(), rng.uniform(0.1, 1.2), 0.6, 0.001, 0.2)
    arcs = drive(comb(bpf(arcs, 300, 5200, 2), f, 0.9, 0.75), 0.6) * stutter(len(arcs), rng, (0.01, 0.05), (0.004, 0.02), 0.002) * dsp.env(len(arcs), 0.001, 0.55, 0.0, 1.7)
    hum = decay(comb(lpf(wnoise(0.6), 900, 2), f, 0.965, 0.95), 0.55, 1.5)
    thud = decay(lpf(repitch(nz(imp('soft_heavy', v)), 0.6), 700, 2), 0.3)
    x = layer((nz(arcs), 0, 1), (nz(hum), 0, -4), (thud, 0, -3), (sub(0.6, 0.28), 0, -6), (crack(v + 1, 1.5, 0.018), 0, -8))
    return glue(room(x, 0.5, 0.14, seed=55 + v), n, 45, hot=0.3) * fall(n, (0, 3), (0.015, 0), (0.08, -3), (0.25, -11), (0.5, -23), (0.8, -48))


def shield_down(v: int) -> np.ndarray:
    rng = rng_of('down', v)
    n = int(1.7 * SR)
    motor = bpf(glide(nz(sfnote('1-125', 'C4', 2.5)), 1.0, 0.28, 1.2, 0.8), 90, 2600, 2) * dsp.env(int(1.2 * SR), 0.01, 1.15, 0.0, 1.2)
    arcs = seg(static(), 0.2, 1.1, 0.001, 0.2)
    arcs = drive(bpf(arcs, 600, 5000, 2), 0.7) * stutter(len(arcs), rng, (0.01, 0.04), (0.02, 0.09), 0.002) * np.linspace(1, 0.1, len(arcs))
    x = layer((crack(1, 0.9, 0.05), 0, -4), (boom(0.6, 1), 0, -3), (sub(0.5, 0.5), 0, -4), (motor, 0.02, -7), (arcs, 0.03, -8),
              (decay(repitch(nz(rpg('metal_latch')), 0.6), 0.3), 0.5, -12))
    return glue(room(x, 0.7, 0.15, seed=65), n, 40) * fall(n, (0, 3), (0.02, 0), (0.15, -3), (0.5, -7), (1.0, -15), (1.7, -45))


def bump(v: int) -> np.ndarray:
    rng = rng_of('bump', v)
    n = int(1.1 * SR)
    x = layer((decay(repitch(nz(imp('plate_heavy', v)), 0.5), 0.7), 0, 0), (decay(repitch(nz(imp('mining', v)), 0.6), 0.4), 0.004, -3),
              (boom(0.62, v), 0, -2), (sub(0.5, 0.45), 0, -4), (grunt(0.62, 0.25, v), 0, -7), (tear(v, 0.5, 0.5), 0.04, -8),
              *scatter(rng, [nz(imp('mining', i)) for i in range(5)] + [nz(imp('generic_light', i)) for i in range(5)], 6, 0.06, 0.7, -14, (0.8, 1.3)))
    return glue(room(x, 0.6, 0.1, seed=75 + v), n, 38) * fall(n, (0, 3), (0.02, 0), (0.12, -4), (0.35, -13), (0.7, -25), (1.1, -52))


# ------------------------------------------------------------------------------------------------ blasts

def module_break(v: int) -> np.ndarray:
    rng = rng_of('module', v)
    n = int(2.3 * SR)
    r = (1.0, 0.92, 1.06)[v]
    core = darken(decay(repitch(nz(sfnote('3-127', 'C4', 1.5)), 0.66 * r), 1.1, 1.7), 5600, 700)
    air = darken(wnoise(1.6), 10000, 280, 0.55) * dsp.env(int(1.6 * SR), 0.002, 1.5, 0.0, 2.4)
    roar = lpf(seg(nz(sfnote('2-122', 'C4', 4.0)), 0.2, 1.7, 0.01, 0.6), 850, 2)
    roar = roar * turbulence(len(roar), rng) * dsp.env(len(roar), 0.03, 1.6, 0.0, 1.6)
    metal = [nz(imp(k, i)) for k in ('metal_light', 'metal_medium', 'metal_heavy') for i in range(5)] + [nz(imp('plate_medium', i)) for i in range(5)]
    x = layer((crack(v, 0.88 * r, 0.08), 0, 0), (boom(0.52 * r, v), 0, -1), (sub(0.44 * r, 0.8), 0, 0), (core, 0.004, -2), (air, 0.002, -5), (roar, 0.02, -4),
              (tear(v, 0.9, 0.55), 0.08, -8), (decay(repitch(nz(imp('plate_heavy', v)), 0.46), 0.9), 0.01, -6),
              *scatter(rng, metal, 11, 0.1, 1.5, -11, (0.6, 1.1)), *crackle(rng, 0.05, 1.7, 80, 5, -17))
    x = dsp.fit(room(x, 1.1, 0.14, seed=85 + v), n)
    return dsp.tape(glue(x, n, 32, -20, 3.4, 0.45), 0.3) * fall(n, (0, 4), (0.015, 0), (0.12, -2), (0.45, -9), (1.0, -18), (1.6, -28), (2.3, -55))


def explosion(v: int) -> np.ndarray:
    # A ship going up: the hull cracks, the reactor follows a moment later, then a long rolling burn and falling plate.
    rng = rng_of('explosion', v)
    n = int(5.0 * SR)
    r = (1.0, 0.92)[v]
    first = layer((crack(v, 0.75 * r, 0.1), 0, 0), (boom(0.46 * r, v), 0, 0), (sub(0.36 * r, 1.4), 0, 1))
    second = layer((crack(v + 2, 0.62 * r, 0.1), 0, -2), (boom(0.4 * r, v + 1), 0, 0), (sub(0.31 * r, 1.8), 0, 2))
    core = darken(decay(repitch(nz(sfnote('3-127', 'C4', 2.0)), 0.5 * r), 2.6, 1.3), 4600, 400)
    air = darken(wnoise(3.6), 10000, 220, 0.5) * dsp.env(int(3.6 * SR), 0.003, 3.5, 0.0, 2.3)
    roar = lpf(longer(nz(sfnote('2-122', 'C4', 4.0))[:3 * SR], 4.4, 0.8), 700, 2)
    roar = roar * turbulence(len(roar), rng, 6, 0.65) * dsp.env(len(roar), 0.08, 4.2, 0.1, 1.2)
    burn = darken(longer(nz(sfnote('7-125', 'C4', 3.0))[int(0.4 * SR):int(2.8 * SR)], 4.2, 0.8), 1300, 180)
    metal = [nz(imp(k, i)) for k in ('metal_light', 'metal_medium', 'metal_heavy') for i in range(5)] + [nz(imp('plate_heavy', i)) for i in range(5)]
    x = layer((first, 0, -1), (second, 0.24, 0), (core, 0.01, -1), (air, 0.003, -4), (roar, 0.04, -2), (burn, 0.2, -7),
              (tear(v, 1.6, 0.42), 0.36, -8), (tear(v + 1, 1.2, 0.5), 1.1, -13), (decay(repitch(nz(sfnote('4-125', 'C4', 2.0)), 0.6), 1.2), 0.24, -7),
              *scatter(rng, metal, 24, 0.2, 3.6, -11, (0.45, 1.05)), *crackle(rng, 0.08, 4.3, 90, 4, -16))
    x = dsp.fit(room(x, 2.0, 0.18, seed=95 + v), n)
    return dsp.tape(glue(x, n, 28, -24, 3.6, 0.5), 0.35) * fall(n, (0, 3), (0.02, -1), (0.2, -5), (0.238, -5), (0.25, 3), (0.3, 0), (0.7, -5), (1.5, -12), (2.6, -21), (3.8, -32), (5.0, -55))


def rock_hit(v: int) -> np.ndarray:
    rng = rng_of('rock', v)
    x = layer((decay(repitch(nz(imp('mining', v + 1)), 0.75), 0.35), 0, 0), (decay(repitch(nz(imp('punch_medium', v)), 0.75), 0.2), 0, -4), (decay(bpf(repitch(nz(imp('mining', v + 1)), 1.1), 500, 5000, 2), 0.2), 0, -4),
              *scatter(rng, [nz(imp('generic_light', i)) for i in range(5)], 5, 0.04, 0.35, -11, (1.0, 1.6)), length=0.6)
    return glue(x, int(0.6 * SR), 55, hot=0.3) * fall(int(0.6 * SR), (0, 3), (0.015, 0), (0.08, -6), (0.2, -16), (0.6, -48))


def rock_crack(v: int) -> np.ndarray:
    rng = rng_of('crack', v)
    n = int(0.9 * SR)
    x = layer((decay(repitch(nz(imp('mining', v)), 0.58), 0.5), 0, 0), (decay(repitch(nz(imp('plank_medium', v)), 0.62), 0.35), 0.01, -4), (decay(bpf(repitch(nz(imp('mining', v)), 0.9), 450, 5000, 2), 0.35), 0, -3),
              (decay(repitch(nz(imp('wood_heavy', v)), 0.6), 0.4), 0, -4),
              *scatter(rng, [nz(imp('mining', i)) for i in range(5)] + [nz(imp('generic_light', i)) for i in range(5)], 8, 0.05, 0.65, -10, (0.9, 1.6)))
    return glue(room(x, 0.4, 0.08, seed=105 + v), n, 45, hot=0.45) * fall(n, (0, 3), (0.015, 0), (0.1, -5), (0.3, -14), (0.9, -48))


def rock_break(v: int) -> np.ndarray:
    rng = rng_of('break', v)
    n = int(2.4 * SR)
    grind = lpf(seg(nz(sfnote('2-122', 'C4', 4.0)), 0.3, 1.5, 0.05, 0.6), 600, 2)
    dust = darken(wnoise(1.8), 5000, 500, 0.6) * dsp.env(int(1.8 * SR), 0.03, 1.7, 0.0, 1.9)
    stone = [nz(imp('mining', i)) for i in range(5)] + [nz(imp('generic_light', i)) for i in range(5)] + [nz(imp('wood_heavy', i)) for i in range(5)]
    x = layer((repitch(nz(imp('mining', v)), 0.45), 0, 0), (repitch(nz(imp('mining', v + 2)), 0.55), 0.07, -2), (decay(repitch(nz(imp('plank_medium', v + 1)), 0.45), 0.7), 0.02, -4),
              (boom(0.5, v), 0, -4), (sub(0.42, 0.7), 0, -3), (grind * turbulence(len(grind), rng), 0.05, -7), (dust, 0.02, -10), (decay(bpf(repitch(nz(imp('mining', v + 1)), 0.75), 400, 5000, 2), 0.6), 0, -3),
              *scatter(rng, stone, 20, 0.08, 1.7, -8, (0.6, 1.4)))
    return glue(room(x, 1.0, 0.12, seed=115 + v), n, 36, -20) * fall(n, (0, 3), (0.02, 0), (0.15, -2), (0.5, -8), (1.1, -17), (1.7, -27), (2.4, -52))


# ------------------------------------------------------------------------------------------------ ship and interface

def pickup(v: int) -> np.ndarray:
    # The hold's magnet grabbing something.
    x = layer((decay(repitch(nz(imp('metal_medium', v + 1)), (0.9, 0.82, 1.0)[v]), 0.16), 0, 0), (decay(repitch(nz(rpg('metal_latch')), 0.85), 0.14), 0.05, -3),
              (decay(lpf(repitch(nz(imp('soft_medium', v)), 0.7), 600, 2), 0.16), 0, -2), length=0.34)
    return drive(hpf(x, 70, 2), 0.3)


def deny(v: int) -> np.ndarray:
    return R.error(v)


def alarm(v: int) -> np.ndarray:
    pulse = seg(sfnote('5-125', 'C4', 3.0), 0.35, 0.34, 0.01, 0.07)
    pulse = nz(drive(comb(bpf(repitch(nz(pulse), 0.86), 380, 2600, 2), 98.0, 0.7, 0.4), 0.8))
    x = layer((pulse, 0, 0), (pulse, 0.46, 0), (sub(0.7, 0.2), 0, -10), (sub(0.7, 0.2), 0.46, -10), length=1.0)
    return dsp.fit(room(x, 0.5, 0.12, seed=125), int(1.2 * SR)) * fall(int(1.2 * SR), (0, 0), (0.9, 0), (1.2, -50))


def launch(v: int) -> np.ndarray:
    return R.respawn(v)


def sting(parts: list, length: float, rt: float, wet: float) -> np.ndarray:
    """render_sfx.sting, in a folder of its own so that processes don't write over each other's files."""
    keep, R.SRC = R.SRC, os.path.join(R.SRC, f'sting{os.getpid()}')
    os.makedirs(R.SRC, exist_ok=True)
    try:
        return R.sting(parts, length, rt, wet)
    finally:
        shutil.rmtree(R.SRC)
        R.SRC = keep


def slam(v: int) -> np.ndarray:
    """A steel door the size of a ship."""
    x = layer((repitch(nz(imp('metal_heavy', v)), 0.42), 0, 0), (repitch(nz(imp('plate_heavy', v + 1)), 0.4), 0.004, -1),
              (boom(0.55, v), 0, -2), (sub(0.5, 0.5), 0, -5), (decay(hiss('C4', 0.5), 0.22, 1.5), 0.02, -17), (crack(v, 0.8, 0.05), 0, -6))
    return drive(decay(hpf(x, 40, 2), 1.6, 1.6), 0.45)


def contact(v: int) -> np.ndarray:
    # A Reaver has seen you: a cracked horn blown twice through a ship's worth of loose plating.
    horn = sting([
        ('0-57', 0, [(0, 0.5, 'D2', 118), (0, 0.5, 'A2', 112), (0.62, 1.5, 'D2', 124), (0.62, 1.5, 'Eb2', 104), (0.62, 1.5, 'A2', 116)], False),
        ('0-58', -2, [(0, 0.5, 'D1', 116), (0.62, 1.6, 'D1', 122)], False),
        ('0-30', -8, [(0, 0.45, 'D2', 110), (0.62, 1.3, 'D2', 116), (0.62, 1.3, 'Eb2', 100)], False),
    ], 3.2, 2.2, 0.3)
    rough = nz(drive(bpf(horn, 180, 2600, 2), 0.9))
    x = layer((nz(horn), 0, -3), (rough, 0, -3), (tear(1, 1.6, 0.5), 0.6, -14), (sub(0.5, 0.6), 0.62, -6))
    n = int(3.2 * SR)
    return dsp.fit(hpf(x, 40, 2), n) * fall(n, (0, 0), (1.9, 0), (2.5, -14), (3.2, -50))


def strike(v: int) -> np.ndarray:
    # One stroke for the score, in its key: war drums, steel and low brass on a bare fifth, left to ring.
    drums = sting([
        ('0-57', 0, [(0, 1.1, 'D2', 122), (0, 1.1, 'A2', 116), (0, 1.1, 'D3', 110)], False),
        ('0-58', -2, [(0, 1.4, 'D1', 122)], False),
        ('0-48', -6, [(0, 1.0, 'D2', 116), (0, 1.0, 'A2', 112), (0, 1.0, 'D3', 108)], False),
        ('0-52', -9, [(0, 1.5, 'D3', 104), (0, 1.5, 'A3', 98)], False),
        ('0-116', 2, [(0, 1.5, 'C2', 127), (0.02, 1.0, 'G2', 104)], False),
        ('8-116', 1, [(0, 1.5, 'C2', 127)], False),
        ('0-47', -4, [(0, 1.4, 'D2', 122)], False),
    ], 5.0, 3.2, 0.42)
    n = int(5.0 * SR)
    x = layer((nz(drums), 0, 0), (room(slam(v), 1.6, 0.3, seed=135), 0, -4), length=5.0)
    return dsp.tape(dsp.fit(hpf(x, 30, 2), n), 0.4) * fall(n, (0, 2), (0.03, 0), (1.2, -4), (3.0, -16), (5.0, -48))


# ------------------------------------------------------------------------------------------------ loops

def level(x: np.ndarray) -> np.ndarray:
    return x / (np.sqrt(np.mean(x[SR // 2:-SR // 2] ** 2)) + 1e-9)


def longer(x: np.ndarray, seconds: float, xfade: float = 0.5) -> np.ndarray:
    """Chains a recording to itself with equal-power crossfades until it's long enough."""
    f, n = int(xfade * SR), int(seconds * SR)
    t = np.linspace(0, np.pi / 2, f)
    y = x.copy()
    while len(y) < n:
        y = np.concatenate([y[:-f], y[-f:] * np.cos(t) + x[:f] * np.sin(t), x[f:]])
    return y[:n]


def engine_loop() -> np.ndarray:
    """Idle: the reactor's hum through the hull, slowly breathing."""
    hum = longer(lpf(sfnote('8-125', 'D1', 6.0)[SR // 2:5 * SR], 320, 2), 9)
    hum2 = longer(lpf(sfnote('8-125', 'A1', 6.0)[SR // 2:5 * SR], 420, 2), 9)
    rumble = longer(lpf(repitch(sfnote('7-125', 'C4', 6.0), 0.42)[SR:6 * SR], 220, 2), 9)
    x = layer((level(hum), 0, 0), (level(hum2), 0, -7), (level(rumble), 0, -3), length=9)
    return loopify(drive(x, 0.15), 1.0, 6.0, 0.8)


def thrust_loop() -> np.ndarray:
    """Under power: a jet's roar tuned down, with air and grit torn off its edge."""
    rng = np.random.default_rng(3)
    roar = longer(lpf(repitch(sfnote('7-125', 'C4', 6.0), 0.6)[SR:6 * SR], 1500, 2), 8)
    body = longer(comb(lpf(repitch(sfnote('7-125', 'C4', 6.0), 0.45)[SR:6 * SR], 700, 2), 73.4, 0.85, 0.6), 8)
    air = longer(bpf(nz(sfnote('12-122', 'C4', 4.5))[SR // 2:4 * SR], 500, 5200, 1), 8)
    mid = longer(drive(bpf(repitch(sfnote('7-125', 'C4', 6.0), 0.85)[SR:6 * SR], 280, 2200, 2), 0.6), 8)
    x = layer((level(roar), 0, -2), (level(body), 0, -2), (level(mid) * turbulence(len(mid), rng, 9, 0.35), 0, -5), (level(air) * turbulence(len(air), rng, 14, 0.5), 0, -12), length=8)
    return loopify(drive(x, 0.35), 0.8, 5.0, 0.7)


def beam_loop() -> np.ndarray:
    """The mining laser burning in the open: a tight buzz with no whine to it."""
    rng = np.random.default_rng(4)
    src = longer(static(4.0)[SR // 4:3 * SR], 6)
    buzz = drive(comb(bpf(src, 180, 3200, 2), 73.42, 0.93, 0.85), 0.5)
    hum = longer(lpf(sfnote('8-125', 'D2', 5.0)[SR // 2:4 * SR], 800, 2), 6)
    fizz = longer(bpf(nz(sfnote('12-122', 'C4', 4.5))[SR // 2:4 * SR], 2500, 8000, 2), 6) * stutter(6 * SR, rng, (0.004, 0.016), (0.002, 0.01), 0.001)
    return loopify(layer((level(buzz), 0, 0), (level(hum), 0, -2), (level(fizz), 0, -16), length=6), 0.8, 3.6, 0.5)


def bite_loop() -> np.ndarray:
    """The laser in rock: grinding, spitting, small stones letting go."""
    rng = np.random.default_rng(6)
    x = np.zeros(int(6.5 * SR), np.float32)
    bits = [nz(imp('mining', i)) for i in range(5)] + [nz(imp('generic_light', i)) for i in range(5)]
    for _ in range(190):
        b = decay(repitch(bits[rng.integers(len(bits))], rng.uniform(0.7, 1.9)), rng.uniform(0.04, 0.16))
        t = int(rng.uniform(0, 6.2) * SR)
        x[t:t + len(b)] += b[:len(x) - t] * rng.uniform(0.15, 1.0) ** 2
    grind = longer(bpf(repitch(nz(sfnote('2-122', 'C4', 4.0)), 1.3)[SR // 4:int(2.8 * SR)], 120, 1800, 2), 6.5)
    fry = longer(hpf(nz(sfnote('0-126', 'C4', 4.0))[SR:3 * SR], 1500, 2), 6.5)
    mix = layer((level(x), 0, 0), (level(grind) * turbulence(len(grind), rng, 11, 0.6), 0, -4), (level(fry), 0, -13), length=6.5)
    return loopify(drive(mix, 0.4), 0.8, 4.5, 0.5)


# name: (builder, variants, level). The level is the loudest 150 ms as a phone speaker plays it (320 Hz and up): judged
# over the whole band, the deep layers would count for most of it and the clip would come out quiet on a phone.
ONESHOTS = {
    'blaster': (blaster, 4, -17), 'reaver': (reaver, 3, -18), 'cannon': (cannon, 3, -14), 'hit': (hit, 4, -18), 'hit_heavy': (hit_heavy, 2, -15),
    'shield_hit': (shield_hit, 3, -18), 'shield_down': (shield_down, 1, -15), 'bump': (bump, 2, -18), 'module_break': (module_break, 3, -14),
    'explosion': (explosion, 2, -12), 'rock_hit': (rock_hit, 3, -23), 'rock_crack': (rock_crack, 3, -21), 'rock_break': (rock_break, 2, -17),
    'pickup': (pickup, 3, -21), 'deny': (deny, 1, -22), 'alarm': (alarm, 1, -18), 'launch': (launch, 1, -19),
    'contact': (contact, 1, -17), 'strike': (strike, 1, -14),
}
LOOPS = {'engine': (engine_loop, -20), 'thrust': (thrust_loop, -18), 'beam': (beam_loop, -20), 'bite': (bite_loop, -18)}


def finish(x: np.ndarray, target: float) -> tuple:
    """Sets the level; returns it with how much the limiter had to take off (more than a few dB costs punch)."""
    x = (x - float(np.mean(x))).astype(np.float32)
    for _ in range(3):  # no more than 6 dB of extra weight down low, or the clip drowns the others on headphones
        heavy = dsp.loudest_window(x) - dsp.loudest_window(bpf(x, 320, 12000, 4)) - 6
        if heavy > 0.3:
            low = lpf(x, 170, 1)
            x = x - low * (1 - dsp.undb(-1.3 * heavy))
    x = x * dsp.undb(target - dsp.loudest_window(bpf(x, 320, 12000, 4)))
    over = max(0.0, dsp.db(float(np.abs(x).max())) + 2.5)
    return (dsp.limit(x, -2.5, lookahead=0.001, release=0.02) if over else x), over


def build(job: tuple) -> tuple:
    name, v = job
    if name in LOOPS:
        fn, target = LOOPS[name]
        x = fn().astype(np.float32)
        x = hpf(np.concatenate([x, x, x]), 30, 2)[len(x):2 * len(x)]
        x = x * dsp.undb(target - 10 * np.log10(np.mean(x.astype(np.float64) ** 2) + 1e-12))
        n = len(x)
        x = dsp.limit(np.concatenate([x, x, x]), -4.0, lookahead=0.002, release=0.03)[n:2 * n]
        return name, v, x, R.mp3_b64(np.concatenate([x, x[:int(R.LOOP_MARGIN * SR)]])), 0.0
    fn, _, target = ONESHOTS[name]
    x, over = finish(fn(v), target)
    return name, v, x, R.mp3_b64(x), over


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(os.path.dirname(PACK), exist_ok=True)
    jobs = [(k, v) for k, (_, n, _) in ONESHOTS.items() for v in range(n)] + [(k, 0) for k in LOOPS]
    with ProcessPoolExecutor(max_workers=8) as pool:
        done = list(pool.map(build, jobs, chunksize=2))
    clips, loops, plots, rows = {}, {}, {}, []
    for name, v, x, b64, over in done:
        clips[f'{name}.{v}'] = b64
        plots[f'{name}.{v}'] = x
        if name in LOOPS:
            loops[name] = round(len(x) / SR, 6)
        low = float(np.sum(lpf(x, 120, 4) ** 2) / (np.sum(x ** 2) + 1e-12)) * 100
        note = f'  seam step {abs(x[0] - x[-1]):.4f}, median {np.median(np.abs(np.diff(x))):.4f}' if name in LOOPS else ''
        rows.append(f'{name + "." + str(v):16} {len(x) / SR:5.2f} {dsp.loudest_window(x):8.1f} {dsp.db(float(np.abs(x).max())):6.1f} {dsp.centroid(x):8.0f} {low:6.0f}% {over:6.1f}{note}')
    with open(PACK, 'w', encoding='ascii') as fh:
        json.dump({'loops': loops, 'margin': R.LOOP_MARGIN, 'clips': clips}, fh, separators=(',', ':'))
    report = '\n'.join([f'{"clip":16} {"sec":>5} {"loud150":>8} {"peak":>6} {"centroid":>8} {"<120Hz":>7} {"limited":>6}'] + rows
                       + [f'\nsfx.json {os.path.getsize(PACK) / 1e3:.0f} kB, {len(clips)} clips'])
    open(os.path.join(OUT, 'report.txt'), 'w', encoding='utf-8').write(report + '\n')
    dsp.plot_clips(plots, os.path.join(OUT, 'waveforms.png'), cols=6)
    print(report)


if __name__ == '__main__':
    main()
