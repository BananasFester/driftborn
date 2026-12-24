"""
Sound effects for the Godot version: heavier than render_sfx.py's, from the same recordings and helpers.

Each weapon and blast is built in five layers: a broadband crack, a body, a sub-bass hit, the machinery, and a tail.
Distance, direction and the echo of the place are added while playing (src/godot/sound/mixer.ts), so clips stay dry.

Output: godot/web/sound/sfx.json (same format as public/audio/sfx.json)
Analysis: .audio/build/port_sfx/report.txt and waveforms.png

Usage (from the project root):  .audio/venv/Scripts/python -I audio/port_sfx.py [effect ...]
Without names everything is rebuilt (about a minute); with names only those, the rest of the pack stays as it is.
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
PACK = os.path.join(dsp.ROOT, 'godot', 'web', 'sound', 'sfx.json')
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


def laser(v: int) -> np.ndarray:
    # A lance burning for half a second: the strike, an arc held open over the reactor's draw, a sizzle as it cuts out.
    rng = rng_of('laser', v)
    n = int(0.95 * SR)
    arc = seg(static(), rng.uniform(0.2, 1.1), 0.6, 0.001, 0.04)
    arc = drive(comb(bpf(arc, 240, 5200, 2), (73.42, 69.3)[v], 0.9, 0.6), 0.8) * stutter(len(arc), rng, (0.008, 0.024), (0.002, 0.007), 0.001)
    draw = drive(lpf(seg(nz(sfnote('8-125', ('D2', 'C#2')[v], 2.0)), 0.3, 0.62, 0.01, 0.06), 900, 2), 0.5)
    burn = darken(wnoise(0.6), 8000, 1800) * dsp.env(int(0.6 * SR), 0.01, 0.6, 0.0, 0.8)
    fizz = decay(hpf(hiss('C5', 0.4), 2200, 2), 0.22, 1.4)
    x = layer((crack(v + 3, 1.1, 0.035), 0, -2), (boom(0.66, v), 0, -4), (sub(0.55, 0.4), 0, -3), (grunt(0.7, 0.2, v), 0, -6), (nz(arc), 0.004, -1),
              (nz(draw), 0, -4), (burn, 0.01, -12), (fizz, 0.58, -10), (decay(repitch(nz(rpg('metal_latch')), 0.75), 0.12), 0.62, -12), *crackle(rng, 0.02, 0.6, 70, 40, -16))
    return glue(room(x, 0.5, 0.1, seed=145 + v), n, 42, hot=0.5) * fall(n, (0, 4), (0.015, 0), (0.06, -2), (0.5, -4), (0.62, -11), (0.95, -48))


def missile(v: int) -> np.ndarray:
    # A rack letting go: the clamps, the motor catching with a thump, then the burn tearing away.
    rng = rng_of('missile', v)
    n = int(1.9 * SR)
    r = (1.0, 0.93)[v]
    clamp = layer((decay(repitch(nz(rpg('metal_latch')), 0.62 * r), 0.16), 0, 0), (decay(repitch(nz(imp('metal_medium', v)), 0.7 * r), 0.12), 0.012, -3))
    motor = longer(repitch(nz(sfnote('7-125', 'C4', 3.0)), 0.9 * r)[int(0.5 * SR):int(2.6 * SR)], 1.75, 0.5)
    motor = drive(darken(bpf(motor, 120, 7500, 2), 8500, 480, 0.7), 0.5) * turbulence(len(motor), rng, 16, 0.4) * dsp.env(len(motor), 0.01, 1.7, 0.0, 1.5)
    gas = darken(hiss('C4', 1.2), 7000, 500, 0.7)
    x = layer((clamp, 0, -5), (crack(v, 0.95 * r, 0.05), 0.045, -3), (boom(0.66 * r, v), 0.045, -2), (sub(0.5 * r, 0.6), 0.045, -2), (grunt(0.66 * r, 0.25, v), 0.045, -6),
              (nz(motor), 0.05, 0), (gas, 0.045, -9), *crackle(rng, 0.08, 1.2, 60, 8, -16))
    return glue(room(x, 0.8, 0.13, seed=155 + v), n, 40) * fall(n, (0, -3), (0.04, -3), (0.055, 3), (0.1, 0), (0.4, -4), (0.9, -13), (1.4, -26), (1.9, -52))


def flak(v: int) -> np.ndarray:
    # A shell full of nails: a short blast, the cloud of shrapnel it throws, the casing hitting the deck.
    rng = rng_of('flak', v)
    n = int(1.1 * SR)
    r = (1.0, 0.92, 1.06)[v]
    x = layer((crack(v, 0.92 * r, 0.07), 0, 0), (boom(0.64 * r, v), 0, -1), (sub(0.55 * r, 0.4), 0, -2), (grunt(0.7 * r, 0.25, v), 0, -4),
              (darken(wnoise(0.7), 9500, 500, 0.6) * dsp.env(int(0.7 * SR), 0.001, 0.65, 0.0, 2.3), 0.001, -7),
              (decay(repitch(nz(imp('tin_medium', v + 1)), 1.0), 0.2), 0.26, -15), (decay(repitch(nz(imp('metal_light', v + 1)), 0.9), 0.2), 0.35, -17),
              *crackle(rng, 0.01, 0.35, 260, 50, -7))
    return glue(room(x, 0.6, 0.12, seed=165 + v), n, 44, hot=0.5) * fall(n, (0, 4), (0.015, 0), (0.08, -3), (0.25, -11), (0.5, -21), (1.1, -52))


def railgun(v: int) -> np.ndarray:
    # A slug leaving faster than anything should: one violent crack, the rails ringing, the hull taking the recoil.
    rng = rng_of('railgun', v)
    n = int(2.6 * SR)
    r = (1.0, 0.94)[v]
    snap = layer((crack(v, 0.7 * r, 0.1), 0, 0), (crack(v + 1, 1.3 * r, 0.04), 0, -2), (crack(v + 2, 0.6 * r, 0.08), 0.011, -3))
    tail = seg(static(), rng.uniform(0.2, 0.9), 0.9, 0.001, 0.2)
    tail = decay(drive(comb(bpf(tail, 500, 6500, 2), 146.8 * r, 0.85, 0.5), 0.7), 0.8, 2.2) * stutter(int(0.8 * SR), rng, (0.01, 0.04), (0.003, 0.015), 0.002)
    ring = decay(comb(repitch(nz(imp('metal_heavy', v + 1)), 0.6), 73.4 * r, 0.93, 0.8), 2.0, 1.5)
    air = darken(wnoise(1.9), 11000, 220, 0.55) * dsp.env(int(1.9 * SR), 0.001, 1.85, 0.0, 2.3)
    slap = lpf(layer((crack(v + 1, 0.7, 0.06), 0, 0), (boom(0.6, v + 1), 0, -3)), 1500, 2)
    x = layer((snap, 0, 1), (boom(0.46 * r, v), 0, 0), (sub(0.36 * r, 1.2), 0, 1), (grunt(0.5 * r, 0.6, v), 0, -4), (decay(nz(sfnote('11-121', 'C4', 0.6)), 0.25), 0, -6), (nz(tail), 0.004, -8),
              (ring, 0.008, -10), (decay(repitch(nz(imp('plate_heavy', v)), 0.42), 1.2), 0.005, -7), (air, 0.002, -7), (slap, 0.21, -13), *crackle(rng, 0.05, 1.2, 50, 5, -20))
    return glue(room(x, 1.2, 0.16, seed=175 + v), n, 30, -19, 3.4, 0.5) * fall(n, (0, 5), (0.015, 0), (0.1, -2), (0.35, -10), (0.8, -19), (1.5, -30), (2.6, -56))


def pointdef(v: int) -> np.ndarray:
    # Point defense: seven small rounds in a fifth of a second, over the drum spinning up.
    rng = rng_of('pointdef', v)
    n = int(0.45 * SR)
    thud = decay(boom(0.95, v), 0.05)
    shots = [part for k in range(7) for part in ((crack(v + k, rng.uniform(1.3, 1.6), 0.02), 0.027 * k, -1 - 0.7 * k), (thud, 0.027 * k, -5 - 0.7 * k))]
    whirr = bpf(glide(nz(sfnote('1-125', 'C4', 1.0)), 0.8, 1.2, 0.35), 300, 3000, 2) * dsp.env(int(0.35 * SR), 0.01, 0.33, 0.0, 1.2)
    x = layer(*shots, (whirr, 0, -10), *crackle(rng, 0.01, 0.25, 140, 50, -13))
    return glue(room(x, 0.35, 0.1, seed=180 + v), n, 80, hot=0.5) * fall(n, (0, 2), (0.01, 0), (0.18, -3), (0.24, -14), (0.45, -48))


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


def blast(v: int) -> np.ndarray:
    # A warhead going off: short and hard, with nothing mechanical about it.
    rng = rng_of('blast', v)
    n = int(1.7 * SR)
    r = (1.0, 0.92, 1.07)[v]
    core = darken(decay(repitch(nz(sfnote('3-127', 'C4', 1.5)), 0.74 * r), 0.9, 1.7), 6000, 700)
    air = darken(wnoise(1.2), 10500, 320, 0.55) * dsp.env(int(1.2 * SR), 0.001, 1.15, 0.0, 2.5)
    roar = lpf(seg(nz(sfnote('2-122', 'C4', 4.0)), 0.4, 1.3, 0.01, 0.5), 900, 2)
    roar = roar * turbulence(len(roar), rng, 10) * dsp.env(len(roar), 0.02, 1.25, 0.0, 1.7)
    x = layer((crack(v, 0.9 * r, 0.08), 0, 0), (boom(0.56 * r, v), 0, 0), (sub(0.46 * r, 0.7), 0, 0), (grunt(0.62 * r, 0.3, v), 0, -5), (core, 0.003, -1), (air, 0.001, -4), (roar, 0.02, -4),
              *crackle(rng, 0.03, 1.2, 120, 6, -14))
    return dsp.tape(glue(room(x, 0.9, 0.13, seed=195 + v), n, 34, -19, 3.2, 0.5), 0.3) * fall(n, (0, 4), (0.015, 0), (0.1, -2), (0.35, -10), (0.8, -20), (1.7, -54))


def thunder(v: int) -> np.ndarray:
    # Lightning in an ion storm: the strike, a few more down the same path, and the cloud rolling it away.
    rng = rng_of('thunder', v)
    n = int(3.0 * SR)
    t, strokes = 0.0, []
    for k in range(4):
        strokes.append((crack(v + k, rng.uniform(0.85, 1.25), 0.05), t, -3.5 * k))
        t += rng.uniform(0.045, 0.11)
    arc = seg(static(), rng.uniform(0.1, 1.0), 0.7, 0.0005, 0.3)
    arc = drive(bpf(arc, 500, 7000, 2), 0.85) * stutter(len(arc), rng, (0.004, 0.02), (0.006, 0.05), 0.001) * np.linspace(1, 0.2, len(arc))
    roll = lpf(longer(nz(sfnote('2-122', 'C4', 4.0))[:3 * SR], 2.8, 0.8), 900, 2)
    roll = roll * turbulence(len(roll), rng, 7, 0.7) * dsp.env(len(roll), 0.05, 2.7, 0.0, 1.3)
    x = layer(*strokes, (boom(0.5, v), 0, -2), (sub(0.4, 1.0), 0, -1), (grunt(0.55, 0.4, v), 0.01, -5), (nz(arc), 0.002, -4), (nz(roll), 0.03, -3),
              (darken(wnoise(1.4), 11000, 400, 0.55) * dsp.env(int(1.4 * SR), 0.001, 1.3, 0.0, 2.4), 0.001, -6))
    return glue(room(x, 1.6, 0.16, seed=185 + v), n, 32, -19, 3.2, 0.45) * fall(n, (0, 4), (0.015, 0), (0.15, -2), (0.4, -8), (1.0, -15), (2.0, -27), (3.0, -54))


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


def wreck_break(v: int) -> np.ndarray:
    # A cut-up hulk coming apart: the frame screams, plates let go one after another, the rest clatters away.
    rng = rng_of('wreck', v)
    n = int(2.6 * SR)
    metal = [nz(imp(k, i)) for k in ('metal_light', 'metal_medium', 'metal_heavy') for i in range(5)] + [nz(imp('plate_medium', i)) for i in range(5)]
    x = layer((tear(v, 1.4, 0.45), 0, -2), (tear(v + 1, 0.9, 0.62), 0.35, -6), (decay(repitch(nz(imp('plate_heavy', v)), 0.46), 1.0), 0.05, 0),
              (decay(repitch(nz(imp('metal_heavy', v + 1)), 0.5), 0.8), 0.22, -2), (decay(repitch(nz(imp('plate_heavy', v + 2)), 0.52), 0.8), 0.48, -4),
              (boom(0.55, v), 0.05, -3), (sub(0.44, 0.7), 0.05, -3), (grunt(0.6, 0.3, v), 0.05, -8), *scatter(rng, metal, 18, 0.1, 1.9, -9, (0.55, 1.15)), *crackle(rng, 0.06, 1.0, 30, 4, -20))
    return glue(room(x, 1.0, 0.13, seed=205 + v), n, 36, -20) * fall(n, (0, 0), (0.05, 2), (0.15, 0), (0.6, -5), (1.2, -14), (1.9, -25), (2.6, -50))


def creak(v: int) -> np.ndarray:
    # A dead hull shifting, somewhere in the dark.
    far = decay(comb(repitch(nz(imp('metal_heavy', v)), 0.42), (55.0, 61.7, 49.0)[v], 0.92, 0.7), 1.6)
    x = layer((tear(v, 1.8, (0.36, 0.3, 0.42)[v]), 0, 0), (tear(v + 1, 1.0, (0.5, 0.4, 0.33)[v]), 0.9, -7), (far, (0.4, 0.0, 1.1)[v], -4), length=2.6)
    n = int(4.0 * SR)
    return dsp.fit(hpf(room(lpf(x, 2400, 1), 2.4, 0.5, seed=215 + v), 45, 2), n) * fall(n, (0, 0), (1.8, 0), (3.0, -14), (4.0, -46))


# ------------------------------------------------------------------------------------------------ ship and interface

def pickup(v: int) -> np.ndarray:
    # The hold's magnet grabbing something.
    x = layer((decay(repitch(nz(imp('metal_medium', v + 1)), (0.9, 0.82, 1.0)[v]), 0.16), 0, 0), (decay(repitch(nz(rpg('metal_latch')), 0.85), 0.14), 0.05, -3),
              (decay(lpf(repitch(nz(imp('soft_medium', v)), 0.7), 600, 2), 0.16), 0, -2), length=0.34)
    return drive(hpf(x, 70, 2), 0.3)


def pickup_ore(v: int) -> np.ndarray:
    x = layer((decay(repitch(nz(imp('mining', v + 2)), (0.95, 0.86, 1.04)[v]), 0.2), 0, 0), (decay(repitch(nz(imp('generic_light', v)), 0.9), 0.14), 0.035, -3),
              (decay(repitch(nz(imp('wood_medium', v)), 0.7), 0.12), 0.01, -5), (decay(lpf(repitch(nz(imp('soft_medium', v)), 0.7), 600, 2), 0.16), 0, -2), length=0.34)
    return drive(hpf(x, 70, 2), 0.3)


def pickup_crystal(v: int) -> np.ndarray:
    # A shard against the magnet: dull glass with a cold ring under it, far too low for a chime.
    clack = decay(repitch(nz(imp('glass_medium', v + 1)), (0.72, 0.66)[v]), 0.2)
    ring = decay(comb(repitch(nz(imp('glass_light', v)), 0.6), 146.8, 0.9, 0.7), 0.55, 1.6)
    x = layer((clack, 0, 0), (ring, 0.004, -3), (decay(repitch(nz(imp('mining', v)), 1.1), 0.08), 0, -6), (decay(lpf(repitch(nz(imp('soft_medium', v)), 0.7), 600, 2), 0.16), 0, -2), length=0.6)
    return drive(hpf(x, 70, 2), 0.3)


def credits(v: int) -> np.ndarray:
    # A counter rolling over, and the drawer of a very heavy till.
    x = layer((nz(R.credits(v)), 0, 0), (decay(lpf(repitch(nz(imp('punch_heavy', v)), 0.6), 900, 2), 0.2), 0.15, -2), (decay(repitch(nz(imp('metal_heavy', v)), 0.55), 0.3), 0.15, -8), length=0.55)
    return drive(hpf(x, 60, 2), 0.3)


def build_place(v: int) -> np.ndarray:
    # A section going on: it lands, the clamps bite, three rivets, sealant.
    rivet = layer((decay(repitch(nz(imp('punch_heavy', v)), 1.0), 0.09), 0, 0), (decay(repitch(nz(imp('metal_medium', v)), 0.85), 0.07), 0, -4), (decay(repitch(tick(), 0.7), 0.05), 0, -8))
    x = layer((decay(repitch(nz(imp('plate_heavy', v)), 0.62), 0.45), 0, 0), (boom(0.75, v), 0, -5), (sub(0.6, 0.3), 0, -7), (decay(repitch(nz(rpg('metal_latch')), 0.7), 0.2), 0.02, -4),
              (rivet, 0.13, -3), (rivet, 0.185, -4), (rivet, 0.24, -5), (decay(bpf(hiss('C5', 0.5), 1200, 7000, 2), 0.35, 1.2), 0.28, -15), length=0.9)
    n = int(0.9 * SR)
    return glue(room(x, 0.45, 0.1, seed=225 + v), n, 48, hot=0.35) * fall(n, (0, 3), (0.015, 0), (0.3, -4), (0.5, -16), (0.9, -48))


def build_remove(v: int) -> np.ndarray:
    # And coming off: a ratchet, the frame complaining, the section dropping into the cradle.
    pull = lpf(decay(repitch(tick(), 0.7), 0.06), 4500, 2)
    x = layer((pull, 0, -5), (pull, 0.06, -5), (pull, 0.12, -5), (tear(v, 0.5, 0.6), 0.1, -4), (decay(repitch(nz(imp('plate_heavy', v + 1)), 0.55), 0.5), 0.42, 0), (sub(0.55, 0.35), 0.42, -6),
              (decay(repitch(nz(imp('metal_medium', v + 1)), 0.65), 0.35), 0.44, -5), *scatter(rng_of('remove', v), [nz(imp('metal_light', i)) for i in range(5)], 4, 0.5, 0.85, -13), length=1.1)
    n = int(1.1 * SR)
    return glue(room(x, 0.5, 0.1, seed=235 + v), n, 48, hot=0.35) * fall(n, (0, -2), (0.4, -3), (0.43, 2), (0.5, 0), (0.75, -12), (1.1, -46))


def refit(v: int) -> np.ndarray:
    # The yard at work: a press, clamps, a weld, power coming up, and the lock going home.
    x = layer((nz(R.refit(0)), 0, 0), (boom(0.6, 1), 0.12, -7), (sub(0.42, 0.7), 0.95, -3), (decay(slam(2), 0.8), 0.95, -4), length=2.1)
    n = int(2.1 * SR)
    return glue(room(x, 0.8, 0.12, seed=245), n, 40, hot=0.35) * fall(n, (0, -2), (0.9, -3), (0.96, 2), (1.05, 0), (1.5, -14), (2.1, -46))


def weld(v: int) -> np.ndarray:
    # MOTH's arm at work on the hull: the arc strikes, sputters, and leaves the metal ticking as it cools.
    rng = rng_of('weld', v)
    long = (0.55, 0.8, 0.4)[v]
    arc = longer(static(), long + 0.05, 0.2)
    arc = drive(comb(bpf(arc, 700, 6500, 2), 98.0, 0.85, 0.5), 0.75) * stutter(len(arc), rng, (0.008, 0.05), (0.004, 0.03), 0.001) * dsp.env(len(arc), 0.002, 0.08, long - 0.1, 1.2)
    ticks = [(decay(repitch(tick(), rng.uniform(0.6, 1.0)), 0.05), long + 0.09 * k * (1 + 0.4 * k), -13 - 3 * k) for k in range(4)]
    return hpf(layer((decay(repitch(nz(imp('metal_light', v)), 0.7), 0.12), 0, -5), (nz(arc), 0.02, 0), *crackle(rng, 0.03, long, 70, 30, -8), *ticks, length=long + 0.7), 150, 2)


def repair(v: int) -> np.ndarray:
    # Done in dock, with proper tools.
    x = layer((nz(R.repair(0)), 0, 0), (decay(repitch(nz(imp('plate_heavy', 2)), 0.6), 0.5), 0.58, -3), (boom(0.7, 0), 0.58, -8), (sub(0.55, 0.35), 0.58, -8), length=1.2)
    return drive(hpf(room(x, 0.6, 0.12, seed=255), 48, 2), 0.3)


def jettison(v: int) -> np.ndarray:
    # The hold blown open: hatch, a rush of air, and everything loose going with it.
    rng = rng_of('jettison', v)
    n = int(1.7 * SR)
    gust = bpf(hiss('C4', 1.4), 200, 6000, 2) * dsp.env(int(len(hiss('C4', 1.4))), 0.008, 1.1, 0.05, 1.5)
    x = layer((decay(repitch(nz(imp('metal_heavy', v + 1)), 0.5), 0.5), 0, 0), (boom(0.6, v), 0, -3), (sub(0.48, 0.5), 0, -4), (grunt(0.65, 0.2, v), 0, -8), (nz(gust), 0.03, -4),
              *scatter(rng, [nz(imp('metal_light', i)) for i in range(5)] + [nz(imp('mining', i)) for i in range(5)] + [nz(imp('tin_medium', i)) for i in range(3)], 10, 0.1, 1.1, -10, (0.6, 1.2)))
    return glue(room(x, 0.7, 0.12, seed=265 + v), n, 42) * fall(n, (0, 3), (0.015, 0), (0.15, -4), (0.5, -9), (1.0, -21), (1.7, -50))


def dock(v: int) -> np.ndarray:
    # The clamps take the ship's weight: contact, two bolts home, air rushing into the lock.
    n = int(2.4 * SR)
    x = layer((decay(repitch(nz(imp('plate_heavy', 1)), 0.45), 0.9), 0, -3), (boom(0.55, 1), 0, -4), (sub(0.42, 0.8), 0, -4), (tear(0, 0.6, 0.4), 0.1, -13), (decay(repitch(nz(rpg('metal_latch')), 0.55), 0.3), 0.27, -3),
              (slam(0), 0.42, 0), (decay(repitch(nz(rpg('door_close_3')), 0.5), 0.6), 0.44, -4), (decay(bpf(hiss('C4', 1.2), 500, 7000, 2), 1.1, 1.3), 0.62, -11))
    return glue(room(x, 1.1, 0.16, seed=275), n, 36, hot=0.35) * fall(n, (0, -3), (0.4, -4), (0.43, 3), (0.5, 0), (0.9, -9), (1.5, -18), (2.4, -50))


def undock(v: int) -> np.ndarray:
    n = int(2.2 * SR)
    spool = bpf(glide(nz(sfnote('1-125', 'C4', 2.5)), 0.35, 0.85, 1.3, 1.4), 80, 1800, 2) * dsp.env(int(1.3 * SR), 0.5, 0.6, 0.2, 1.2)
    x = layer((decay(repitch(nz(rpg('metal_latch')), 0.6), 0.3), 0, -2), (decay(repitch(nz(imp('metal_heavy', 1)), 0.5), 0.6), 0.03, 0), (boom(0.58, 0), 0.03, -3), (sub(0.46, 0.6), 0.03, -3),
              (decay(bpf(hiss('C4', 1.2), 300, 6000, 2), 1.0, 1.4), 0.1, -8), (decay(repitch(nz(rpg('door_open_1')), 0.55), 0.8), 0.15, -8), (nz(spool), 0.35, -9))
    return glue(room(x, 1.0, 0.15, seed=285), n, 38, hot=0.35) * fall(n, (0, 1), (0.05, 1), (0.15, -2), (0.6, -7), (1.3, -14), (2.2, -48))


def click(v: int) -> np.ndarray:
    # A switch made for gloves.
    x = layer((decay(hpf(repitch(tick(), (0.8, 0.72)[v]), 300, 2), 0.07, 1.4), 0, 0), (decay(lpf(repitch(nz(imp('soft_medium', v)), 0.9), 900, 2), 0.07), 0, -3), length=0.12)
    return drive(lpf(x, 6000, 2), 0.35)


def ui_open(v: int) -> np.ndarray:
    # A panel swinging down on its arm.
    servo = bpf(glide(nz(sfnote('1-125', 'C4', 1.0)), 1.0, 1.7, 0.16), 300, 2600, 2) * dsp.env(int(0.16 * SR), 0.01, 0.15, 0.0, 1.3)
    x = layer((decay(repitch(nz(rpg('metal_latch')), 0.62), 0.16), 0, 0), (decay(lpf(repitch(nz(imp('punch_medium', 1)), 0.7), 900, 2), 0.14), 0.01, -4), (servo, 0.02, -8),
              (decay(repitch(nz(imp('metal_light', 2)), 0.6), 0.12), 0.17, -9), length=0.36)
    return drive(lpf(hpf(x, 70, 2), 5500, 2), 0.35)


def comm(v: int) -> np.ndarray:
    # The channel opening.
    x = layer((nz(R.comm(0)), 0, 0), (decay(lpf(repitch(nz(imp('punch_medium', 0)), 0.75), 800, 2), 0.12), 0, -6), length=0.45)
    return hpf(x, 80, 2)


def shield_up(v: int) -> np.ndarray:
    # The lattice closing again: the generator winds up, arcs join, a soft thud as the hum settles.
    rng = rng_of('up', v)
    n = int(1.6 * SR)
    wind = np.linspace(0.15, 1, int(0.8 * SR)) ** 1.4
    motor = bpf(glide(nz(sfnote('1-125', 'C4', 2.5)), 0.35, 0.95, 0.8, 1.4), 90, 2400, 2) * wind
    arcs = drive(bpf(longer(static(), 0.8, 0.2), 500, 5000, 2), 0.7) * stutter(int(0.8 * SR), rng, (0.01, 0.05), (0.01, 0.06), 0.002) * wind
    hum = decay(comb(lpf(wnoise(0.75), 900, 2), 92.5, 0.965, 0.95), 0.7, 1.3)
    x = layer((nz(motor), 0, -5), (nz(arcs), 0, -9), (nz(hum), 0.76, -2), (decay(lpf(repitch(nz(imp('soft_heavy', 1)), 0.6), 700, 2), 0.3), 0.77, -1), (sub(0.52, 0.4), 0.77, -5))
    return glue(room(x, 0.6, 0.14, seed=295), n, 42, hot=0.3) * fall(n, (0, -6), (0.75, -2), (0.78, 2), (0.85, 0), (1.1, -8), (1.6, -46))


def deny(v: int) -> np.ndarray:
    return R.error(v)


def alarm(v: int) -> np.ndarray:
    pulse = seg(sfnote('5-125', 'C4', 3.0), 0.35, 0.34, 0.01, 0.07)
    pulse = nz(drive(comb(bpf(repitch(nz(pulse), 0.86), 380, 2600, 2), 98.0, 0.7, 0.4), 0.8))
    x = layer((pulse, 0, 0), (pulse, 0.46, 0), (sub(0.7, 0.2), 0, -10), (sub(0.7, 0.2), 0.46, -10), length=1.0)
    return dsp.fit(room(x, 0.5, 0.12, seed=125), int(1.2 * SR)) * fall(int(1.2 * SR), (0, 0), (0.9, 0), (1.2, -50))


def launch(v: int) -> np.ndarray:
    return R.respawn(v)


_sting = R.sting


def sting(parts: list, length: float, rt: float = 2.4, wet: float = 0.32) -> np.ndarray:
    """render_sfx.sting, in a folder of its own so that processes don't write over each other's files."""
    keep, R.SRC = R.SRC, os.path.join(R.SRC, f'sting{os.getpid()}')
    os.makedirs(R.SRC, exist_ok=True)
    try:
        return _sting(parts, length, rt, wet)
    finally:
        shutil.rmtree(R.SRC)
        R.SRC = keep


R.sting = sting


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


def quest_start(v: int) -> np.ndarray:
    # New orders: the channel opens, then low brass and shivering strings on a bare fifth, the flat second leaning on it.
    music = sting([
        ('0-57', 0, [(0.25, 2.0, 'D2', 100), (0.25, 2.0, 'A2', 96), (0.25, 2.0, 'D3', 90)], False),
        ('0-58', -2, [(0.25, 2.2, 'D1', 108)], False),
        ('0-44', -5, [(0.15, 2.3, 'D2', 100), (0.15, 2.3, 'A2', 96)], False),
        ('0-44', -13, [(0.3, 0.9, 'Eb5', 74), (1.2, 1.3, 'D5', 66)], False),
        ('0-116', -1, [(0.25, 1.2, 'C2', 118)], False),
        ('8-116', -3, [(0.25, 1.2, 'C2', 112)], False),
        ('0-52', -10, [(0.3, 2.0, 'D3', 84), (0.3, 2.0, 'A3', 80)], False),
    ], 3.8, 2.8, 0.36)
    n = int(3.8 * SR)
    burst = R.radio(seg(static(), 0.2, 0.32, 0.002, 0.08), 450, 3200, 0.6)
    x = layer((nz(music), 0, 0), (decay(tick(), 0.06), 0, -8), (burst, 0.01, -9), (sub(0.42, 1.0), 0.25, -5), (room(decay(slam(0), 0.9), 1.6, 0.35, seed=305), 0.25, -11), length=3.8)
    return dsp.tape(hpf(x, 30, 2), 0.4) * fall(n, (0, 0), (2.2, 0), (3.0, -14), (3.8, -48))


def quest_done(v: int) -> np.ndarray:
    # Done, and no fanfare: one short push on A, then everything lands on D and a bolt goes home.
    music = sting([
        ('0-57', 0, [(0, 0.16, 'A2', 104), (0, 0.16, 'E3', 100), (0.22, 2.1, 'D2', 122), (0.22, 2.1, 'A2', 118), (0.22, 2.1, 'D3', 114)], False),
        ('0-58', -1, [(0, 0.16, 'A1', 104), (0.22, 2.3, 'D1', 122)], False),
        ('0-60', -3, [(0.22, 2.0, 'A3', 106), (0.22, 2.0, 'D4', 102)], False),
        ('0-30', -6, [(0, 0.14, 'A1', 110), (0, 0.14, 'E2', 106), (0.22, 1.8, 'D2', 120), (0.22, 1.8, 'A2', 114)], False),
        ('0-116', 1, [(0, 0.5, 'C2', 108), (0.22, 1.5, 'C2', 127)], False),
        ('8-116', -1, [(0.22, 1.5, 'C2', 124)], False),
        ('0-48', -7, [(0.22, 2.0, 'D2', 106), (0.22, 2.0, 'A2', 102), (0.22, 2.0, 'D3', 98)], False),
        ('0-52', -8, [(0.25, 2.1, 'D3', 98), (0.25, 2.1, 'A3', 94), (0.25, 2.1, 'D4', 90)], False),
    ], 4.4, 3.0, 0.38)
    n = int(4.4 * SR)
    x = layer((nz(music), 0, 0), (room(slam(2), 1.6, 0.3, seed=315), 0.22, -6), (sub(0.4, 1.2), 0.22, -5), (decay(hpf(hiss('C5', 0.8), 1500, 2), 0.7, 1.3), 0.34, -19), length=4.4)
    return dsp.tape(hpf(x, 30, 2), 0.4) * fall(n, (0, 0), (0.2, 0), (0.24, 2), (0.3, 0), (2.4, -2), (3.4, -16), (4.4, -48))


def blueprint(v: int) -> np.ndarray:
    # A schematic comes through: data, a lock turning, and something cold opening up behind it.
    x = layer((nz(R.blueprint(0)), 0, 0), (sub(0.4, 1.2), 0.55, -5), (decay(slam(1), 0.7), 0.52, -8), length=3.2)
    n = int(3.2 * SR)
    return dsp.tape(hpf(x, 34, 2), 0.35) * fall(n, (0, 0), (2.0, 0), (2.7, -14), (3.2, -46))


def death(v: int) -> np.ndarray:
    # The ship is gone: a cluster in the low brass, the hull folding, the channel breaking up into nothing.
    x = layer((nz(R.death(0)), 0, 0), (sub(0.3, 2.4), 0, -2), (tear(0, 2.6, 0.32), 0.3, -9), (room(slam(3), 2.2, 0.45, seed=325), 0, -4), length=5.0)
    n = int(5.0 * SR)
    return dsp.tape(hpf(x, 28, 2), 0.4) * fall(n, (0, 1), (0.05, 0), (2.6, -3), (4.0, -18), (5.0, -50))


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


def station_loop() -> np.ndarray:
    """Beside a station: ventilation, a generator the size of a house, something knocking as it turns over."""
    hum = longer(lpf(sfnote('8-125', 'F1', 6.0)[SR // 2:5 * SR], 460, 2), 11)
    air = longer(bpf(nz(sfnote('12-122', 'C4', 4.5))[SR // 2:4 * SR], 160, 1500, 1), 11)
    knocks = [(decay(lpf(repitch(nz(imp('metal_heavy', k)), 0.4), 1100, 2), 0.6), 2.0 * k + 0.4, 12 - 4 * (k % 2)) for k in range(5)]
    x = layer((level(hum), 0, 0), (level(comb(air, 58.3, 0.9, 0.7)), 0, -7), (level(longer(lpf(repitch(sfnote('7-125', 'C4', 6.0), 0.36)[SR:6 * SR], 260, 2), 11)), 0, -4), *knocks, length=11)
    return loopify(drive(x, 0.25), 1.0, 8.0, 0.8)


def storm_loop() -> np.ndarray:
    """Inside an ion storm: the cloud grinding on itself, and static finding its way through the hull."""
    rng = np.random.default_rng(12)
    spit = longer(static(4.0)[SR // 4:3 * SR], 10)
    spit = drive(bpf(spit, 500, 6000, 2), 0.7) * stutter(len(spit), rng, (0.003, 0.03), (0.02, 0.3), 0.002)
    rumble = longer(lpf(nz(sfnote('2-122', 'C4', 4.0))[SR // 4:3 * SR], 420, 2), 10)
    howl = longer(bpf(repitch(nz(sfnote('11-122', 'C4', 8.0)), 0.5)[SR:8 * SR], 140, 1600, 1), 10)
    x = layer((level(rumble) * turbulence(len(rumble), rng, 3, 0.6), 0, 0), (level(howl), 0, -5), (level(spit), 0, -6), length=10)
    return loopify(drive(x, 0.35), 1.0, 8.0, 0.7)


def well_loop() -> np.ndarray:
    """The edge of a gravity well: a slow throb you feel in the frame, and a breath drawn in before every beat."""
    base = longer(lpf(sfnote('8-125', 'D1', 6.0)[SR // 2:5 * SR], 340, 2), 10)
    t = np.arange(len(base)) / SR
    base = level(base) * (0.3 + 0.7 * (0.5 + 0.5 * np.cos(np.pi * t)) ** 2)
    breath = darken(wnoise(1.5), 2600, 140, 0.7)[::-1] * np.linspace(0, 1, int(1.5 * SR)) ** 2.2
    beats = [part for k in range(6) for part in ((sub(0.34, 1.3), 2.0 * k, 4), (grunt(0.42, 0.5, k), 2.0 * k, -6), (nz(breath), 2.0 * k + 0.5, 0))]
    strain = longer(tear(1, 3.4, 0.28)[SR // 4:3 * SR], 10)
    return loopify(drive(layer((base, 0, 0), *beats, (level(strain), 0, -12), length=10), 0.3), 1.0, 8.0, 0.6)


def beacon_loop() -> np.ndarray:
    """A beacon still calling: a carrier hum, and every three seconds the same few words of data."""
    hum = longer(lpf(sfnote('8-125', 'A1', 6.0)[SR // 2:5 * SR], 620, 2), 9)
    calls = []
    for k in (0, 1):
        rng = np.random.default_rng(14)
        calls += R.chatter(rng, 1.6 + 3 * k, 0.7, 13, 16 - 4 * k)
        calls.append((decay(comb(repitch(nz(imp('metal_heavy', 1)), 0.45), 110.0, 0.93, 0.8), 1.2), 1.6 + 3 * k, 15 - 4 * k))
    return loopify(layer((level(hum), 0, 0), *calls, length=9), 1.0, 6.0, 0.5)


# name: (builder, variants, level). The level is the loudest 150 ms as a phone speaker plays it (320 Hz and up): judged
# over the whole band, the deep layers would count for most of it and the clip would come out quiet on a phone.
ONESHOTS = {
    'blaster': (blaster, 4, -17), 'reaver': (reaver, 3, -18), 'cannon': (cannon, 3, -14), 'hit': (hit, 4, -18), 'hit_heavy': (hit_heavy, 2, -15),
    'shield_hit': (shield_hit, 3, -18), 'shield_down': (shield_down, 1, -15), 'bump': (bump, 2, -18), 'module_break': (module_break, 3, -14),
    'explosion': (explosion, 2, -12), 'rock_hit': (rock_hit, 3, -23), 'rock_crack': (rock_crack, 3, -21), 'rock_break': (rock_break, 2, -17),
    'pickup': (pickup, 3, -21), 'deny': (deny, 1, -22), 'alarm': (alarm, 1, -18), 'launch': (launch, 1, -19),
    'contact': (contact, 1, -17), 'strike': (strike, 1, -14),
    'laser': (laser, 2, -17), 'missile': (missile, 2, -16), 'flak': (flak, 3, -15), 'railgun': (railgun, 2, -13), 'pointdef': (pointdef, 2, -21),
    'blast': (blast, 3, -14), 'thunder': (thunder, 2, -15), 'wreck_break': (wreck_break, 2, -17), 'creak': (creak, 3, -22),
    'pickup_ore': (pickup_ore, 3, -21), 'pickup_crystal': (pickup_crystal, 2, -21), 'credits': (credits, 2, -21), 'build_place': (build_place, 2, -18),
    'build_remove': (build_remove, 1, -19), 'refit': (refit, 1, -18), 'weld': (weld, 3, -23), 'repair': (repair, 1, -20), 'jettison': (jettison, 2, -18),
    'dock': (dock, 1, -16), 'undock': (undock, 1, -17), 'click': (click, 2, -26), 'ui_open': (ui_open, 1, -24), 'comm': (comm, 1, -22), 'shield_up': (shield_up, 1, -20),
    'quest_start': (quest_start, 1, -17), 'quest_done': (quest_done, 1, -15), 'blueprint': (blueprint, 1, -18), 'death': (death, 1, -14),
}
LOOPS = {'engine': (engine_loop, -20), 'thrust': (thrust_loop, -18), 'beam': (beam_loop, -20), 'bite': (bite_loop, -18),
         'station': (station_loop, -20), 'storm': (storm_loop, -18), 'well': (well_loop, -17), 'beacon': (beacon_loop, -21)}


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
    only = sys.argv[1:]
    jobs = [(k, v) for k, (_, n, _) in ONESHOTS.items() for v in range(n)] + [(k, 0) for k in LOOPS]
    old = json.load(open(PACK, encoding='ascii')) if only else {'clips': {}, 'loops': {}}
    jobs = [j for j in jobs if not only or j[0] in only]
    with ProcessPoolExecutor(max_workers=8) as pool:
        done = list(pool.map(build, jobs, chunksize=2))
    clips, loops, plots, rows = {k: c for k, c in old['clips'].items() if k.split('.')[0] not in only}, dict(old['loops']), {}, []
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
    part = '_part' if only else ''
    open(os.path.join(OUT, f'report{part}.txt'), 'w', encoding='utf-8').write(report + '\n')
    dsp.plot_clips(plots, os.path.join(OUT, f'waveforms{part}.png'), cols=6)
    print(report)


if __name__ == '__main__':
    main()
