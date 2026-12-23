"""
Draws the app icon of the Godot version: MOTH, the ship's AI, as a warship of its own in front of an eclipse.

  .audio/venv/Scripts/python -I tools/godot/icon.py                     writes godot/web/public/icons/ (30 s)
  .audio/venv/Scripts/python -I tools/godot/icon.py ice --out=folder    other colours (ice, sun), to compare

It's worked out as heights and light on a grid three times the size of the largest icon, then scaled down. Shapes are in
units of the frame (-1 to 1, up is positive) and only the right half is drawn: the left is its mirror image.
"""
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

np.seterr(invalid='ignore', divide='ignore')
ROOT = Path(__file__).resolve().parents[2]
N = 1536                 # the grid
SIZE, LIFT = 0.93, 0.045  # the emblem's size and height in the frame


def rgb(*c):
    return np.array(c, np.float32)


# seams: how the light inside goes from cool to hot (exponent and strength for red, green, blue).
# sky: the glow behind, from the middle outwards. eclipse: a dark disc with a burning edge in front of it.
SCHEMES = {
    'ice': dict(seams=((2.4, .55), (1.25, 1.6), (1, 2.5)), flame=rgb(.25, .95, 2.6), ember=rgb(2.4, .8, .2), key=rgb(1, .88, .76), fill=rgb(.10, .12, .18),
                sky=(rgb(.10, .014, .010), rgb(.05, .006, .007), rgb(.006, .004, .008)), centre=.10, eclipse=True),
    'ember': dict(seams=((1, 3.2), (1.75, 1.05), (3.2, .42)), flame=rgb(3, .75, .12), ember=rgb(2.6, .85, .18), key=rgb(.80, .90, 1), fill=rgb(.10, .12, .18),
                  sky=(rgb(.10, .014, .010), rgb(.05, .006, .007), rgb(.006, .004, .008)), centre=.10, eclipse=True),
    'sun': dict(seams=((2.4, .62), (1.3, 1.65), (1, 2.6)), flame=rgb(.25, .95, 2.4), ember=rgb(1.6, 1.2, .6), key=rgb(1, .86, .72), fill=rgb(.42, .16, .08),
                sky=(rgb(2.3, 1.43, .37), rgb(1.15, .23, .029), rgb(.16, .012, .010)), centre=.16, eclipse=False),
}


# ---------------------------------------------------------------------------------------------- lines and curves

def trace(start, *steps, n=40):
    """A line through `steps`: a point goes straight there, three points are a curve."""
    pts = [np.array(start, float)]
    for s in steps:
        if np.ndim(s) == 1:
            pts.append(np.array(s, float))
            continue
        a, (b, c, d) = pts[-1], [np.array(q, float) for q in s]
        for t in np.linspace(0, 1, n + 1)[1:]:
            pts.append((1 - t)**3 * a + 3 * (1 - t)**2 * t * b + 3 * (1 - t) * t * t * c + t**3 * d)
    return np.array(pts)


def hollow(a, b, towards, depth):
    """The edge between two spikes, bent in towards a point."""
    a, b, towards = (np.array(q, float) for q in (a, b, towards))
    m = (a + b) / 2
    m = m + (towards - m) * depth
    return tuple(a * .45 + m * .55), tuple(b * .45 + m * .55), tuple(b)


def arc(a, b, bend=0.0):
    a, b = np.array(a, float), np.array(b, float)
    m = (a + b) / 2 + np.array([-(b - a)[1], (b - a)[0]]) * bend
    return trace(a, (a * .4 + m * .6, m * .6 + b * .4, b))


def past(a, b):
    """A little beyond b, so that a seam reaches right through the edge."""
    return tuple(np.array(a) + (np.array(b) - np.array(a)) * 1.06)


# ---------------------------------------------------------------------------------------------- the moth's outline

EYE_1, R_1 = (0.440, 0.345), 0.094   # the reactors where a moth has its eyespots
EYE_2, R_2 = (0.300, -0.140), 0.076
TIPS_1 = [(0.965, 0.800), (0.885, 0.500), (0.800, 0.265), (0.665, 0.065), (0.480, -0.030)]
TIPS_2 = [(0.640, -0.105), (0.590, -0.305), (0.455, -0.455)]
WING_1 = trace((0.03, 0.27), ((0.15, 0.44), (0.46, 0.70), TIPS_1[0]), *[hollow(a, b, EYE_1, k) for a, b, k in zip(TIPS_1, TIPS_1[1:], (.20, .17, .17, .12))],
               ((0.34, 0.02), (0.18, 0.05), (0.03, 0.07)))
WING_2 = trace((0.03, 0.10), ((0.25, 0.06), (0.42, 0.02), TIPS_2[0]), *[hollow(a, b, EYE_2, k) for a, b, k in zip(TIPS_2, TIPS_2[1:], (.17, .14))],
               ((0.385, -0.54), (0.40, -0.74), (0.475, -0.985)), ((0.30, -0.86), (0.215, -0.66), (0.225, -0.46)), ((0.19, -0.36), (0.12, -0.27), (0.03, -0.20)))
# Seams between the plates: (line, width at its start, width at its end).
SEAMS_1 = [(trace((0.03, 0.225), ((0.16, 0.385), (0.46, 0.625), (0.975, 0.775))), .019, .007),
           (arc((0.03, 0.175), EYE_1, .07), .026, .020), (arc((0.03, 0.12), past((0.03, 0.12), TIPS_1[4]), .05), .018, .007),
           *[(arc(EYE_1, past(EYE_1, t), b), .020, .008) for t, b in zip(TIPS_1[1:4], (.03, 0, -.03))],
           (trace((0.80, 0.85), ((0.71, 0.60), (0.67, 0.44), (0.635, 0.30)), ((0.60, 0.17), (0.52, 0.06), (0.42, -0.06))), .011, .011)]
SEAMS_2 = [(arc((0.03, 0.04), EYE_2, .06), .024, .018), *[(arc(EYE_2, past(EYE_2, t), b), .017, .008) for t, b in zip(TIPS_2[:2], (.04, 0))],
           (trace(EYE_2, ((0.30, -0.34), (0.285, -0.62), (0.47, -0.985))), .021, .006),
           (trace((0.50, 0.04), ((0.525, -0.12), (0.475, -0.28), (0.37, -0.385)), ((0.33, -0.425), (0.27, -0.455), (0.14, -0.47))), .010, .010)]
HEAD = trace((0, 0.500), ((0.040, 0.485), (0.070, 0.43), (0.100, 0.362)), (0.074, 0.292), (0.030, 0.262), (0, 0.250))
EYE_SLIT = np.array([(.016, .336), (.050, .372), (.090, .412), (.079, .368), (.042, .327)])
CHEST = trace((0, 0.300), (0.060, 0.285), ((0.115, 0.23), (0.118, 0.12), (0.085, 0.03)), (0, 0.0))
CORE = (0.155, .050, .062)            # height, half width, half height
GROOVES = [([(0, .50), (0, .36)], .007, .010), ([(.012, .318), (.030, .285), (.030, .25)], .006, .010), ([(.036, .455), (.050, .415), (.098, .425)], .006, .010),
           ([(.050, .205), (.075, .235), (.120, .262)], .007, .014), ([(.050, .105), (.076, .075), (.120, .050)], .007, .014),
           ([(0, .238), (0, .30)], .006, .010), ([(0, .07), (0, 0)], .006, .010)]
ANTENNA = trace((0.040, 0.425), ((0.055, 0.57), (0.13, 0.70), (0.315, 0.800)))


def draw(scheme, back=1.0):
    """The icon, N x N. `back` above 1 steps away from it, for icons that phones crop to a circle."""
    S = SCHEMES[scheme]
    row, col = np.mgrid[0:N, 0:N].astype(np.float32)
    fx, fy = ((col + .5) / N * 2 - 1) * back, (1 - (row + .5) / N * 2) * back        # in the frame
    x, y = fx / SIZE, (fy - LIFT) / SIZE                                               # on the moth
    ax, unit = np.abs(x), 2 / N * back                                                 # one grid step in frame units
    px, soft = unit / SIZE, N / 1024 / back

    def mirror(a):
        return np.maximum(a, a[:, ::-1])

    def fill(pts):
        im = Image.new('L', (N, N))
        ImageDraw.Draw(im).polygon([((p * SIZE / back + 1) / 2 * N, (1 - (q * SIZE + LIFT) / back) / 2 * N) for p, q in pts], fill=255)
        return np.asarray(im) > 0

    def stroke(pts, w0, w1):
        d = np.gradient(pts, axis=0)
        d /= np.maximum(1e-9, np.hypot(d[:, 0], d[:, 1]))[:, None]
        side = np.stack([-d[:, 1], d[:, 0]], 1) * (w0 + (w1 - w0) * np.linspace(0, 1, len(pts))[:, None]) / 2
        return fill(np.vstack([pts + side, (pts - side)[::-1]]))

    def blur(a, s):
        return nd.gaussian_filter(a, s / px, mode='nearest')

    def blur3(a, s):
        return np.stack([blur(a[..., c], s) for c in range(3)], -1)

    def noise(cells, seed):
        g = np.random.default_rng(seed).random((cells + 3, cells + 3)).astype(np.float32)
        return nd.zoom(g, N / cells, order=3)[:N, :N]

    def tile(name, scale):
        """One of the game's own textures, mirrored like everything else."""
        a = np.asarray(Image.open(ROOT / 'godot/art' / name).convert('RGBA')).astype(np.float32) / 255
        at = np.stack([(-y * scale) % 1 * a.shape[0], (ax * scale) % 1 * a.shape[1]])
        return np.stack([nd.map_coordinates(a[..., i], at, order=1, mode='wrap') for i in range(4)], -1)

    # ------------------------------------------------------------------------------------------ parts
    wing1, wing2 = mirror(fill(WING_1)), mirror(fill(WING_2))
    seam1, seam2 = (mirror(np.any([stroke(*s) for s in seams], axis=0)) for seams in (SEAMS_1, SEAMS_2))
    seam1 |= np.hypot(ax - EYE_1[0], y - EYE_1[1]) < R_1 + .011
    seam2 |= np.hypot(ax - EYE_2[0], y - EYE_2[1]) < R_2 + .010
    head, chest = mirror(fill(HEAD)), mirror(fill(CHEST))
    belly, low = np.zeros((N, N), bool), 0.012
    for i, w in enumerate((.092, .084, .074, .062, .048)):          # overlapping plates, down to the engine
        h = .066 - i * .003
        belly |= mirror(fill([(0, low), (w, low + .020), (w * 1.02, low - h * .30), (w * .60, low - h * .72), (0, low - h * 1.02)]))
        low -= h + .013
    nozzle, vent = mirror(fill([(0, low + .010), (.036, low + .014), (.047, low - .048), (0, low - .054)])), low - .05
    spine = (ax < np.interp(-y, [-.02, .34], [.062, .030])) & (y < .03) & (y > low + .02) & ~belly
    comb, along = stroke(ANTENNA, .040, .012), np.gradient(ANTENNA, axis=0)
    along /= np.hypot(along[:, 0], along[:, 1])[:, None]
    for k in np.linspace(6, len(ANTENNA) - 5, 7).astype(int):
        long = 0.098 * np.sin(np.pi * min(1, k / len(ANTENNA) * .86 + .12))**.8
        for side in (1, -1):
            out = np.array([-along[k][1], along[k][0]]) * side
            tip = ANTENNA[k] + (out + along[k]) * long * .9
            comb |= stroke(np.array([ANTENNA[k], (ANTENNA[k] + tip) / 2 + out * long * .06, tip]), .034, .004)
    comb, wire = mirror(comb), mirror(stroke(ANTENNA[3:-1], .014, .005)) & ~head

    # ------------------------------------------------------------------------------------------ heights
    def bevel(mask, w):
        e = nd.distance_transform_edt(mask) * px
        return np.sin(np.clip(e / w, 0, 1) * np.pi / 2), e

    def plates(mask, w, seed):
        """Rounded edges, and for every plate its own slight tilt and tone (the same on both sides)."""
        b, e = bevel(mask, w)
        lab, n = nd.label(mask)
        cx, cy = (np.nan_to_num(nd.mean(a, lab, range(n + 1))).astype(np.float32) for a in (ax, y))
        r = np.array([np.random.default_rng(int(abs(p * 60).round() * 977 + abs(q * 60).round() * 31 + seed)).normal(size=3) for p, q in zip(cx, cy)], np.float32)
        return b, (r[lab, 0] * (ax - cx[lab]) + r[lab, 1] * (y - cy[lab])) * .13, np.clip(r[lab, 2], -1.3, 1.3), e

    WING1, WING2, RING, BODY, COMB = 1, 2, 3, 4, 5
    kind, high = np.zeros((N, N), np.int8), np.zeros((N, N), np.float32)
    steel1, steel2 = wing1 & ~seam1, wing2 & ~seam2
    b1, t1, tone1, e1 = plates(steel1, .017, 11)
    b2, t2, tone2, e2 = plates(steel2, .015, 23)
    z1, z2 = .060 + .16 * ax - .19 * ax**2 + .06 * y, .020 + .08 * ax - .15 * ax**2 + .05 * y
    high = np.where(wing2, z2, high)
    high = np.where(steel2, z2 + .015 * b2 + t2, high)
    high = np.where(wing1, z1, high)
    high = np.where(steel1, z1 + .018 * b1 + t1, high)
    kind[steel2], kind[wing1], kind[steel1] = WING2, 0, WING1
    lit = (wing2 & seam2 & ~wing1) | (wing1 & seam1) | spine        # where light gets out
    lens = np.zeros((N, N), np.float32)
    for (cx, cy), r, z, on in ((EYE_2, R_2, z2, wing2 & ~wing1), (EYE_1, R_1, z1, wing1)):
        q, turn = np.hypot(ax - cx, y - cy) / r, np.arctan2(y - cy, ax - cx) / (2 * np.pi)
        ring, inner = (q < 1) & (q > .56) & on, (q <= .56) & on
        notch = (np.abs((turn * 8) % 1 - .5) < .055) & (q > .74)
        high = np.where(ring, z + .034 * np.sin(np.clip(np.minimum((q - .56) / .10, (1 - q) / .16), 0, 1) * np.pi / 2) - .02 * notch, high)
        high = np.where(inner, z - .01, high)
        kind[ring], kind[inner] = RING, 0
        lit &= ~(ring | inner)
        fins = np.where(np.abs((turn * 14) % 1 - .5) < .27, .40, .07)
        lens = np.where(inner, np.where(q < .25, 1.45 - 1.2 * q, np.where(q < .33, .10, np.where(q < .41, .95, fins))), lens)
    for mask, z, w, k in ((nozzle, .06, .02, .020), (comb, .075, .010, .010), (belly, .085, .030, .040), (chest, .100, .070, .060), (head, .115, .045, .045)):
        high = np.where(mask, z + k * bevel(mask, w)[0] + (.05 * (y + .3) if mask is belly else 0), high)
        kind[mask] = COMB if mask is comb else BODY
        lit &= ~mask
        lens = np.where(mask, 0, lens)
    for pts, w, deep in GROOVES:
        high = np.where(mirror(stroke(np.array(pts, float), w, w)), high - deep, high)
    q = np.hypot(x / CORE[1], (y - CORE[0]) / CORE[2])
    rim, core, slit = (q < 1.46) & (q > 1), q <= 1, mirror(fill(EYE_SLIT))
    high = np.where(rim, high + .016 * np.sin((q - 1) / .46 * np.pi), high)
    kind[rim] = RING
    kind[core | slit | wire] = 0

    # ------------------------------------------------------------------------------------------ the light inside
    heat = np.clip(1.55 * np.exp(-1.9 * np.hypot(ax, y - .13)) + .20, 0, 1.3)
    glow = np.where(lit, heat * np.clip(nd.distance_transform_edt(lit) * px / .005, .30, 1), 0).astype(np.float32)
    glow = np.where(lens > 0, lens, glow)
    glow = np.where(core, np.where(q < .60, 1.7 - 1.3 * q**2, np.where(q < .74, .22, .80)), glow)
    glow = np.where(slit, 1.55 - 9.5 * np.clip(ax - .022, 0, 1), glow)
    glow = np.where(wire, np.clip(1.05 - 1.5 * np.hypot(ax - .04, y - .42), .30, 1), glow)
    fire = np.stack([glow**p * k for p, k in S['seams']], -1)

    # ------------------------------------------------------------------------------------------ steel
    plating, grime = tile('plating.png', 1.25), tile('grime.png', 1.0)
    gy, gx = np.gradient(nd.gaussian_filter(high, .6 * soft), px)
    detail = np.where((kind == WING1) | (kind == WING2), .55, np.where(kind == BODY, .25, 0))
    nx = -gx * 1.3 + (plating[..., 0] * 2 - 1) * np.sign(x) * detail
    ny = gy * 1.3 - (plating[..., 1] * 2 - 1) * detail
    nz = 1 / np.sqrt(nx * nx + ny * ny + 1)
    nx, ny = nx * nz, ny * nz
    mx, my, mz = 2 * nz * nx, 2 * nz * ny, 2 * nz * nz - 1          # where the steel mirrors to

    def lamp(dx, dy, dz, tight):
        return np.exp(tight * (np.clip((mx * dx + my * dy + mz * dz) / np.sqrt(dx * dx + dy * dy + dz * dz), -1, 1) - 1))[..., None]

    shine = lamp(-.62, .75, .30, 16) * S['key'] * 1.9 + lamp(-.62, .75, .45, 80) * S['key'] * 5 + lamp(.75, .5, .25, 9) * S['key'] * .35
    shine += lamp(.1, -.9, .25, 7) * S['fill'] * 1.5 + lamp(0, .3, 1, 5) * S['fill'] * .5
    lx, ly, lz = -.50, .66, .56                                      # the sun is at the upper left, as everywhere in the game
    shadow = np.ones((N, N), np.float32)
    for s in np.arange(1, 40) * .005:
        over = np.roll(high, (round(ly * s / px), round(-lx * s / px)), (0, 1)) - high
        shadow = np.minimum(shadow, np.clip(1 - (over - s * .45) / .012, 0, 1))
    shadow = blur(shadow, .004)
    nook = np.clip(1 - 10 * np.clip(blur(high, .012) - high, 0, 1), .2, 1) * np.clip(1 - 4 * np.clip(blur(high, .05) - high, 0, 1), .3, 1)
    tone = np.select([kind == WING1, kind == WING2, kind == RING, kind == COMB, head], [.040 * (1 + .55 * tone1), .032 * (1 + .55 * tone2), .085, .040, .034], .055)
    edge = np.select([kind == WING1, kind == WING2], [e1, e2], 1)
    chips = np.clip(1 - edge / .010, 0, 1) * (grime[..., 3] * 1.2 + .35)
    steel = (tone * (.55 + .9 * plating[..., 2]) * (1 - .35 * grime[..., 0]) * (1 + 1.5 * chips))[..., None] * rgb(.92, 1, 1.1)
    solid = kind > 0
    shape = np.clip(nd.gaussian_filter((solid | (glow > 0)).astype(np.float32), .55 * soft), 0, 1)
    spill = blur3(fire, .010) * .9 + blur3(fire, .030) * .9 + blur3(fire, .09) * .7
    sy, sx = np.gradient(blur(glow, .013), px)
    facing = np.clip((nx * sx - ny * sy) / (np.hypot(sx, sy) + 1e-4) * 2.2, 0, 1) * .85 + .08
    moth = steel * (np.clip(nx * lx + ny * ly + nz * lz, 0, 1) * shadow)[..., None] * S['key'] * 1.5
    moth += steel * shine * (.25 + .75 * shadow * nook)[..., None] * 3.4 + steel * nook[..., None] * S['fill'] * 2.6
    moth += steel * spill * (facing * np.where(kind == BODY, 1.7, 3.6))[..., None]

    # ------------------------------------------------------------------------------------------ behind it
    r, around = np.hypot(fx, fy - S['centre']) / .98, np.arctan2(fx, fy - S['centre'])
    rays = sum(np.cos(around * f + p) * a for f, p, a in zip((7, 13, 19, 31, 43), np.random.default_rng(8).random(5) * 6.28, (.5, .45, .35, .3, .2)))
    cloud = noise(5, 31) * .5 + noise(11, 32) * .3 + noise(24, 33) * .2
    inner, outer = np.exp(-(r / .46)**2 * (1 + .10 * rays)), np.exp(-(r / .80)**2.6 * (1 + .16 * rays))
    sky = S['sky'][2] * (.6 + .8 * cloud)[..., None] + S['sky'][1] * (outer * (.72 + .56 * cloud))[..., None] + S['sky'][0] * (inner * (.86 + .28 * cloud))[..., None]
    if S['eclipse']:
        q = np.hypot(fx, fy - .10) - .60
        ring = np.exp(-np.abs(q) / .010) + np.where(q > 0, np.exp(-q / .085) * (.75 + .35 * rays), np.exp(q / .018) * .5)
        sky += (ring * (.55 + .45 * np.cos(np.arctan2(fy - .10, fx) - 2.2)))[..., None] * rgb(1.25, .525, .175)
    dice = np.random.default_rng(21)

    def dots(n, place, size, power):
        """Soft points of light: stars and embers."""
        out = np.zeros((N, N), np.float32)
        for _ in range(n):
            (px_, py_), s, p = place(), dice.uniform(*size), dice.uniform(*power)
            i, j, k = int((1 - py_ / back) / 2 * N), int((px_ / back + 1) / 2 * N), int(s * 4 / unit) + 2
            box = np.s_[max(0, i - k):max(0, i + k), max(0, j - k):max(0, j + k)]
            if out[box].size:
                out[box] += np.exp(-((fx[box] - px_)**2 + (fy[box] - py_)**2) / s**2) * p
        return out

    def by_the_wings():
        a, d = dice.uniform(-.35, np.pi + .35), dice.uniform(.74, 1.06)
        return np.cos(a) * d, np.sin(a) * d * .86 + .02

    stars = dots(130, lambda: dice.uniform(-back, back, 2), (.0022, .0030), (.1, 1.1))
    embers = dots(70, by_the_wings, (.0016, .0044), (.4, 1.6))[..., None] * S['ember']
    sky += (stars * (1 - outer))[..., None] * rgb(.9, .95, 1)
    v = (vent - y) / .54                                             # down the engine's flame, 0 to 1
    wide = np.maximum(.034 * np.sqrt(np.clip(1 - v, 0, 1)) * (1 + 1.5 * np.clip(v, 0, 1)**.7 * (1 - v)), 1e-4)
    burn = np.where((v > 0) & (v < 1), np.exp(-(x / wide)**2 * 1.4) * np.abs(1 - v)**1.1 * np.clip(v / .05 + .35, 0, 1), 0)
    heart = np.where((v > 0) & (v < .6), np.exp(-(x / wide * 2)**2 * 1.6) * np.abs(1 - v / .6)**1.2, 0)
    flame = burn[..., None] * S['flame'] * 1.7 + heart[..., None] * 2.4
    dim = blur(np.roll(shape, (int(.03 / unit), int(.02 / unit)), (0, 1)), .025)
    sky = sky * ((1 - .45 * dim) * (1 - np.clip(burn * 1.5, 0, .92)))[..., None] + flame

    # ------------------------------------------------------------------------------------------ together
    clear = (1 - shape)[..., None]
    behind, inside = blur3(sky * clear, .030), nd.distance_transform_edt(shape > .5) * px
    moth += behind * ((np.exp(-inside / .0065) * 1.5 + np.exp(-inside / .035) * .10) * solid)[..., None]    # light creeping round the edges
    moth = np.where((glow > 0)[..., None], fire, moth)
    img = sky * clear + moth * shape[..., None] + embers * clear
    bright = np.where((glow > 0)[..., None], fire, np.clip(moth - 1, 0, 3) * solid[..., None]) * shape[..., None] + (flame + embers) * clear
    haze = sum(blur3(bright, s) * w for s, w in ((.006, .26), (.018, .17), (.05, .13), (.14, .10), (.32, .08)))
    img += haze * (1 - .35 * shape * (glow <= 0))[..., None]
    img *= (1 - .50 * np.clip(np.hypot(fx, fy) / back - .6, 0, 1)**1.4)[..., None]
    c = img * .95
    c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14)          # film curve
    return Image.fromarray((np.clip(c, 0, 1)**(1 / 2.2) * 255 + .5).astype(np.uint8))


if __name__ == '__main__':
    started = time.time()
    words = [a for a in sys.argv[1:] if not a.startswith('--')]
    scheme = words[0] if words else 'ember'
    out = Path(next((a[6:] for a in sys.argv if a.startswith('--out=')), ROOT / 'godot/web/public/icons'))
    out.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(2) as pool:
        whole, small = pool.submit(draw, scheme), pool.submit(draw, scheme, 1.46)     # the second fits a circle
        whole, small = whole.result(), small.result()
    for name, picture, size in (('icon-512', whole, 512), ('icon-192', whole, 192), ('apple-touch-icon', whole, 180), ('icon-maskable-512', small, 512)):
        picture.resize((size, size), Image.LANCZOS).save(out / f'{name}.png', optimize=True)
    small.resize((480, 480), Image.LANCZOS).save(out / 'logo.webp', quality=86, method=6)     # the loading page
    for f in sorted(out.iterdir()):
        print(f'{f.name:24}{f.stat().st_size / 1000:7.0f} kB')
    print(f'{scheme}, {time.time() - started:.0f} s')
