"""
The Godot version's score, written by hand like songs.py's pieces and built on their themes, but heavier and in layers:
every piece is one loop whose layers play in lockstep and are faded in and out while playing (src/godot/sound/score.ts).

  bed      low strings and drones stretched out of struck metal; always there
  song     a tune over the bed; comes and goes while it's quiet
  song2    another one, for the next time round
  tension  a muttering ostinato, a slow drum, machinery ticking
  fight    war drums, slammed steel, low guitars and brass
  fury     the theme in full brass, choir and racing strings

What the soundfont can't do, the drones and the steel percussion, is made here from the same foley recordings as the
sound effects. port_music.py renders the pieces.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

import dsp
from compose import Song, Track, arp, bass, grid, harmony_below, melody, pad, pitch, riff, roll, swell
from dsp import SR, bpf, layer, lpf, repitch
from port_sfx import slam, tear
from render_sfx import comb, decay, drive, hiss, imp, nz, rpg, sfnote, tick
from songs import power, stabs

ADAPTIVE = {'bed': -23.0, 'song': -22.0, 'song2': -22.0, 'tension': -21.5, 'fight': -15.5, 'fury': -16.0}  # LUFS of each alone


@dataclass
class Piece:
    song: Song
    layers: dict = field(default_factory=lambda: dict(ADAPTIVE))
    of: dict = field(default_factory=dict)  # track name: layer
    foley: object = None  # layer name -> [(name, dB against the layer's lead, reverb send, stereo audio)]

    def part(self, where: str, name: str, program: str, role: str, **kw) -> Track:
        t = self.song.track(f'{where}_{name}', program, role, **kw)
        self.of[t.name] = where
        return t


def tri(text: str) -> str:
    """Compound time: q and e are the long and the short of a beat in three."""
    return text.replace(':q', ':0.6666667').replace(':e', ':0.3333333')


# ------------------------------------------------------------------------------------------------ made from foley

def stretch(x: np.ndarray, seconds: float, window: float = 0.35, seed: int = 1) -> np.ndarray:
    """Holds a short recording still for as long as wanted: overlapping spectra with random phases (paulstretch).
    A half-second clang becomes a drone with the colour of the clang."""
    rng = np.random.default_rng(seed)
    n = int(window * SR) // 2 * 2
    w = np.hanning(n).astype(np.float32)
    x = np.concatenate([np.zeros(n // 2, np.float32), x, np.zeros(n, np.float32)])
    hop, total = n // 2, int(seconds * SR)
    out = np.zeros(total + 2 * n, np.float32)
    span = len(x) - n - 1
    steps = total // hop + 1
    for i in range(steps):
        a = int(span * 0.55 * (0.12 + 0.88 * i / steps))
        f = np.fft.rfft(x[a:a + n] * w)
        out[i * hop:i * hop + n] += np.fft.irfft(np.abs(f) * np.exp(2j * np.pi * rng.random(len(f)))).astype(np.float32) * w
    return nz(out[:total])


def tuned(x: np.ndarray, note: str, lo: float = 90, hi: float = 1400) -> np.ndarray:
    """Repitches a clang so that its strongest partial sits on a note (to the nearest octave)."""
    f = np.abs(np.fft.rfft(x * np.hanning(len(x)), 1 << 18))
    hz = np.fft.rfftfreq(1 << 18, 1 / SR)
    band = (hz > lo) & (hz < hi)
    peak = hz[band][np.argmax(f[band])]
    want = 440 * 2 ** ((pitch(note) - 69) / 12)
    r = want / peak
    while r > 1.0:
        r /= 2
    while r < 0.4:
        r *= 2
    return repitch(x, r)


def loop_noise(n: int, x: np.ndarray, fade: float = 2.0) -> np.ndarray:
    """Makes a drone of at least n samples plus `fade` seconds run round a loop of n samples without a seam."""
    f = int(fade * SR)
    t = np.linspace(0, np.pi / 2, f)
    y = x[:n].copy()
    y[:f] = x[:f] * np.sin(t) + x[n:n + f] * np.cos(t)
    return y


def length(song: Song) -> int:
    return int(round(song.seconds(song.end) * SR))


class Tape:
    """A stereo track, exactly one loop long, to place sounds on. What runs past the end comes back at the start."""

    def __init__(self, song: Song):
        self.song = song
        self.n = length(song)
        self.x = np.zeros((self.n, 2), np.float32)

    def put(self, sound: np.ndarray, beat: float, gain: float = 0.0, pan: float = 0.0) -> None:
        a = int(round(self.song.seconds(beat) * SR))
        g = dsp.undb(gain) * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * 1.414
        ix = (np.arange(len(sound)) + a) % self.n
        np.add.at(self.x, ix, sound[:, None] * g[None, :].astype(np.float32))


def anvil(v: int, hz: float = 146.8) -> np.ndarray:
    return drive(decay(comb(repitch(nz(imp('metal_medium', v)), 0.8), hz, 0.86, 0.5), 0.35), 0.4)


def ratchet(v: int) -> np.ndarray:
    return lpf(decay(repitch(nz(rpg('metal_latch')) if v % 3 == 0 else tick(), (0.7, 0.62, 0.85)[v % 3]), 0.07), 4200, 2)


def piston(v: int) -> np.ndarray:
    air = bpf(hiss('C4', 0.6), 300, 3500, 2)
    return layer((decay(lpf(repitch(nz(imp('punch_heavy', v)), 0.55), 900, 2), 0.3), 0, 0), (air * dsp.env(len(air), 0.02, 0.35, 0.03, 1.5), 0.05, -11))


def toll(v: int, hz: float = 73.4) -> np.ndarray:
    """Something heavy swinging into the hull, a long way off."""
    return decay(comb(repitch(nz(imp('metal_heavy', v)), 0.5), hz, 0.9, 0.7), 1.8)


def drones(song: Song, *specs: tuple) -> list:
    """specs: (name, clang, note, low cut, high cut, dB, seed, swells per loop)."""
    n, out = length(song), []
    for name, src, note, lo, hi, gain, seed, swells in specs:
        pair = [bpf(loop_noise(n, stretch(tuned(nz(src), note), n / SR + 3, 0.45, seed + 10 * c)), lo, hi, 1) for c in (0, 1)]
        t = np.arange(n) / n * 2 * np.pi  # breathing that comes round with the loop
        breath = 0.62 + 0.38 * np.sin(t * swells + seed)
        out.append((name, gain, 0.4, (np.stack(pair, 1) * breath[:, None]).astype(np.float32)))
    return out


def wind(song: Song, gain: float, lo: float = 160, hi: float = 2400, rate: float = 0.6, swells: int = 2, seed: int = 3) -> tuple:
    """Howling wind (the soundfont's recording), slowed down: air moving where there shouldn't be any."""
    n = length(song)
    pair = []
    for c in (0, 1):
        src = repitch(nz(sfnote('11-122', ('C4', 'A3')[c], 8.0)), rate)
        f = int(0.8 * SR)
        t = np.linspace(0, np.pi / 2, f)
        y = src.copy()
        while len(y) < n + 3 * SR:
            y = np.concatenate([y[:-f], y[-f:] * np.cos(t) + src[:f] * np.sin(t), src[f:]])
        pair.append(bpf(loop_noise(n, y), lo, hi, 1))
    t = np.arange(n) / n * 2 * np.pi
    breath = np.stack([0.6 + 0.4 * np.sin(t * swells + seed + c) for c in (0, 1.3)], 1)
    return 'wind', gain, 0.2, (np.stack(pair, 1) * breath).astype(np.float32)


# ------------------------------------------------------------------------------------------------ Cold Reach

def reach() -> Piece:
    """The Drift. D minor over a D pedal with the Phrygian flat second, 96 bpm, sixteen bars."""
    s = Song('reach', 'Cold Reach', 96, 4, reverb={'rt': 3.0, 'wet': 0.3}, grit=0.35)
    a = s.section('a', 'Dm | Dm | Bb/D | Gm/D | Dm | Dm | Eb | C')
    b = s.section('b', 'Dm | F/C | Gm | Eb | Bb | C | Asus4 | A')
    p = Piece(s)
    part = p.part

    # bed and song ---------------------------------------------------------------------------------
    beds = part('bed', 'strings', '0-49', 'pad', pan=64, send=0.5)
    top = part('song', 'choir', '0-52', 'pad', pan=60, send=0.7, level=-7)
    deep = part('bed', 'basses', '0-43', 'bass', pan=70, send=0.3, level=-1)
    cello = part('song', 'cello', '0-42', 'lead', pan=50, send=0.5, level=-1)
    horn = part('song', 'far_horn', '1-60', 'counter', pan=84, send=0.9, level=-5)
    last = pad(beds, a, 'D2', 'A3', 3, vel=60)
    pad(beds, b, 'D2', 'A3', 3, vel=64, prev=last)
    for i in range(4):
        beds.expression(i * 16, 16, 62, 112)
        top.expression(i * 16, 16, 40, 100)
    pad(top, b, 'A2', 'E4', 3, vel=54)
    bass(deep, a, octave=1, vel=72)
    bass(deep, b, octave=1, vel=76)
    melody(cello, a, 'r:4 | r:2 A3:2 | Bb3:3 A3:1 | G3:4 | r:4 | D3:1 F3:1 A3:2 | G3:3 Bb3:1 | C4:2 G3:2', vel=78)
    melody(cello, b, 'A3:4 | r:1 C4:1 F4:2 | D4:3 Bb3:1 | G3:4 | r:2 F3:2 | G3:2 E3:2 | D3:3 E3:1 | C#3:4', vel=84)
    melody(horn, a, 'D4:3 r:1 | r:4 | r:4 | r:2 D4:1 Bb3:1 | A3:4 | r:4 | r:4 | r:4', vel=64)
    melody(horn, b, 'r:4 | r:4 | r:4 | r:2 Bb3:1 Eb4:1 | D4:4 | r:4 | r:4 | r:4', vel=66)

    # song2: a lone reed over a picked guitar --------------------------------------------------------
    reed = part('song2', 'english_horn', '0-69', 'lead', pan=72, send=0.7, level=-1)
    pick = part('song2', 'guitar', '0-27', 'arp', pan=40, send=0.6, level=-1)
    oohs = part('song2', 'voices', '0-53', 'pad', pan=60, send=0.7, level=-6)
    melody(reed, a, 'r:4 | A4:2 F4:1 E4:1 | D4:3 F4:1 | G4:2 D4:2 | r:4 | D4:1 E4:1 F4:2 | G4:3 Bb4:1 | G4:2 E4:2', vel=76)
    melody(reed, b, 'A4:3 G4:1 | F4:2 A4:2 | Bb4:2 G4:1 F4:1 | Eb4:4 | r:2 D4:1 F4:1 | E4:2 G4:2 | A4:3 G4:1 | E4:4', vel=80)
    for sec in (a, b):
        reed.expression(sec.beat0, 16, 70, 116)
        reed.expression(sec.beat0 + 16, 16, 74, 120)
        arp(pick, sec, [0, 2, 1, 3], 1.0, 'D3', vel=58)
        pad(oohs, sec, 'A2', 'E4', 3, vel=48)

    # tension --------------------------------------------------------------------------------------
    mutter = part('tension', 'ostinato', '0-48', 'arp', pan=42, send=0.2, level=5)
    cellos = part('tension', 'low_ostinato', '0-43', 'bass', pan=78, send=0.15)
    shiver = part('tension', 'tremolo', '0-44', 'pad', pan=36, send=0.5, level=-6)
    heart = part('tension', 'heart', '0-116', 'drums', pan=64, send=0.35)
    timp = part('tension', 'timpani', '0-47', 'drums', pan=70, send=0.4, level=-4)
    phry = [(0.5, 0), (0.5, 0), (0.5, 1), (0.5, 0), (0.5, 0), (0.5, 0), (0.5, -2), (0.5, 0)]
    for sec in (a, b):
        riff(mutter, sec, phry, octave=3, vel=62, pedal='D')
        riff(cellos, sec, phry, octave=1, vel=70, pedal='D')
        grid(heart, sec, {'C2': 'x..o........o...'}, vel=(92, 66, 40))
    for n in mutter.notes + cellos.notes:
        n.dur *= 0.6
    melody(shiver, a, 'r:4 | r:4 | r:4 | r:4 | A4:4 | A4:4 | Bb4:4 | G4:4', vel=60)
    melody(shiver, b, 'r:4 | r:4 | r:4 | r:4 | F4:4 | G4:4 | A4:4 | A4:4', vel=66)
    for sec in (a, b):
        shiver.expression(sec.bar_beat(4), 16, 30, 118, 'up')
        roll(timp, sec.bar_beat(7), 4, 'D2' if sec is a else 'A1', 34, 96)

    # fight ----------------------------------------------------------------------------------------
    war = part('fight', 'taiko', '0-116', 'drums', pan=64, send=0.25, level=2)
    toms = part('fight', 'toms', '0-117', 'drums', pan=52, send=0.3, level=-5)
    kit = part('fight', 'kit', '0-16', 'drums', drum=True, send=0.2, level=-1)
    gran = part('fight', 'bass_drum', '8-116', 'drums', pan=64, send=0.2, level=0)
    g1 = part('fight', 'guitar_l', '0-30', 'counter', pan=20, send=0.12, level=0)
    g2 = part('fight', 'guitar_r', '0-30', 'counter', pan=108, send=0.12, level=0)
    root = part('fight', 'low_strings', '0-43', 'bass', pan=64, send=0.1, level=1)
    tuba = part('fight', 'tuba', '0-58', 'bass', pan=72, send=0.2, level=0)
    stab = part('fight', 'trombones', '0-57', 'counter', pan=58, send=0.3, level=1)
    chug = [(0, 0.35), (0.75, 0.35), (1.5, 0.35), (1.75, 0.35), (2.5, 0.35), (3.25, 0.35), (3.5, 0.35)]
    for sec in (a, b):
        grid(war, sec, {'C2': 'x..ox.o.x..ox.oo', 'G2': '......x.....o..x'}, vel=(120, 94, 66))
        grid(toms, sec, {'D2': '..o...o...o...o.', 'A1': 'o...o...o...o...'}, vel=(100, 80, 60))
        grid(kit, sec, {36: 'x.....x.........', 38: '........x.......', 42: 'o.-.o.-.o.-.o.-.'}, vel=(118, 84, 52))
        grid(gran, sec, {'C2': 'x.........o.....'}, vel=(118, 92, 60))
        kit.note(sec.beat0, 2, 49, 112)
        power(g1, sec, chug, octave=2, vel=96)
        power(g2, sec, [(0, 0.35), (0.75, 0.35), (1.5, 0.9), (2.5, 0.35), (3.25, 0.7)], octave=2, vel=94)
        riff(root, sec, [(0.25, 0), (0.25, 0), (0.5, 0)] * 2, octave=1, vel=92, pedal='D' if sec is a else None)
        bass(tuba, sec, octave=1, rhythm=[(0, 1.4), (1.5, 0.9), (2.5, 1.4)], vel=100)
        for bar in (3, 7):
            grid(kit, sec, {38: '........x...x.xx', 45: '....o.oo........', 41: '..........oo....'}, vel=(116, 96, 60), bars=range(bar, bar + 1))
    stabs(stab, a, {1: [2.5, 3.5], 3: [2.5, 3.5], 5: [2.5, 3.5], 6: [0, 2.5], 7: [0, 1.5, 3]}, 'F2', vel=112, dur=0.35)
    stabs(stab, b, {1: [2.5, 3.5], 3: [2.5, 3.5], 5: [2.5, 3.5], 6: [0, 1.5, 3], 7: [0, 0.75, 1.5, 2.25, 3]}, 'F2', vel=114, dur=0.35)

    # fury -----------------------------------------------------------------------------------------
    bones = part('fury', 'trombones', '0-57', 'lead', pan=70, send=0.3)
    horns = part('fury', 'horns', '0-60', 'lead', pan=50, send=0.4, level=1)
    trump = part('fury', 'trumpets', '0-56', 'lead', pan=62, send=0.4, level=-5)
    voices = part('fury', 'choir', '0-52', 'pad', pan=64, send=0.6, level=3)
    race = part('fury', 'violins', '0-48', 'arp', pan=34, send=0.3, level=1)
    race2 = part('fury', 'violas', '0-48', 'arp', pan=94, send=0.3, level=-1)
    rise = part('fury', 'reverse_cymbal', '0-119', 'fx', send=0.5, level=4)
    theme_a = ('D3:1.5 D3:0.5 F3:1 A3:1 | D4:3 C4:1 | Bb3:1.5 A3:0.5 F3:2 | G3:2 Bb3:1 D4:1 | '
               'D4:1.5 D4:0.5 F4:1 D4:1 | A3:3 C4:1 | Bb3:1.5 G3:0.5 Eb4:2 | E4:2 C4:1 G3:1')
    theme_b = ('F4:2 D4:2 | C4:1.5 D4:0.5 F4:2 | G4:2 F4:1 D4:1 | Eb4:2 G4:2 | '
               'F4:2 D4:2 | E4:2 G4:2 | A4:2 E4:2 | C#4:2 E4:2')
    melody(horns, a, theme_a, vel=112)
    melody(bones, a, theme_a, vel=112, audit=False)
    tb = melody(horns, b, theme_b, vel=116)
    harmony_below(bones, tb, 'D harmonic', s, vel_scale=0.95)
    melody(trump, b, theme_b, vel=104, audit=False)
    pad(voices, a, 'A3', 'A5', 4, vel=92, restrike=True)
    pad(voices, b, 'A3', 'A5', 4, vel=98, restrike=True)
    for sec in (a, b):
        arp(race, sec, [0, 1, 2, 3, 2, 1, 2, 1], 0.25, 'D5', vel=84)
        arp(race2, sec, [2, 1, 0, 1, 2, 3, 2, 1], 0.25, 'D4', vel=80)
        swell(rise, sec.beat0 + 32, s, vel=104)

    def foley(where: str) -> list:
        if where == 'bed':
            return drones(s, ('hull_drone', imp('plate_heavy', 1), 'D2', 45, 900, -7, 5, 3), ('steel_drone', imp('metal_heavy', 2), 'A2', 110, 2600, -12, 6, 5))
        t = Tape(s)
        if where == 'tension':
            for bar in range(16):
                q = bar * 4
                for k, step in enumerate((0.5, 1.25, 1.5, 2.75, 3.5)):
                    t.put(ratchet(k + bar), q + step, -6 - 3 * (k % 2), (-0.6, 0.5, -0.3, 0.7, 0.2)[k])
                if bar % 2 == 1:
                    t.put(piston(bar), q + 3, -2, 0.35)
                if bar % 4 == 2:
                    t.put(toll(bar), q + 2.5, -5, -0.4)
            return [('machinery', -5, 0.35, t.x)]
        if where == 'fight':
            for bar in range(16):
                q = bar * 4
                t.put(slam(bar), q + 2, 0, 0.0)
                if bar % 2 == 0:
                    t.put(slam(bar + 2), q, -4, 0.2)
                for k, step in enumerate((0.75, 1.5, 2.75, 3.25)):
                    t.put(anvil(k + bar), q + step, -8 - 2 * (k % 2), (-0.7, 0.6, 0.7, -0.5)[k])
                t.put(piston(bar + 1), q + 3.5, -7, 0.4)
            for step in range(8):  # both halves end in a run of steel
                t.put(slam(step), 30 + step * 0.25, -11 + step, 0.0)
                t.put(slam(step), 62 + step * 0.25, -11 + step, 0.0)
            return [('steel', -3, 0.25, t.x)]
        return []

    p.foley = foley
    return p


# ------------------------------------------------------------------------------------------------ Iron and Ash

def ember() -> Piece:
    """The Drift's other piece, on Cold Iron's theme: E minor in slow twelve-eight, a march with a limp. 72 bpm."""
    s = Song('ember', 'Iron and Ash', 72, 4, reverb={'rt': 2.8, 'wet': 0.28}, grit=0.35)
    a = s.section('a', 'Em | Em | C | D | Em | G | Am | B')
    b = s.section('b', 'C | D | Em | Bm | C | Am | Bsus4 | B')
    p = Piece(s)
    part = p.part
    T = 1 / 3

    # bed ------------------------------------------------------------------------------------------
    beds = part('bed', 'strings', '0-49', 'pad', pan=60, send=0.5)
    deep = part('bed', 'basses', '0-43', 'bass', pan=68, send=0.3, level=-1)
    last = pad(beds, a, 'E2', 'B3', 3, vel=60)
    pad(beds, b, 'E2', 'B3', 3, vel=64, prev=last)
    for i in range(4):
        beds.expression(i * 16, 16, 60, 112)
    bass(deep, a, octave=1, vel=72)
    bass(deep, b, octave=1, vel=76)

    # song: a low guitar with the horizon all to itself -----------------------------------------------
    gtr = part('song', 'guitar', '0-27', 'lead', pan=46, send=0.65)
    cello = part('song', 'cello', '0-42', 'counter', pan=84, send=0.5, level=-2)
    low = part('song', 'voices', '0-53', 'pad', pan=64, send=0.7, level=-6)
    melody(gtr, a, tri('E3:1 G3:q A3:e B3:2 | r:1 B3:q A3:e G3:q F#3:e E3:1 | G3:2 E3:q G3:e C4:1 | A3:3 F#3:1 | '
                       'E3:1 G3:q A3:e B3:2 | D4:2 B3:q A3:e G3:1 | C4:1 B3:q A3:e E3:2 | F#3:2 D#3:2'), vel=88, legato=1.25)
    melody(gtr, b, tri('E4:2 C4:q D4:e E4:1 | F#4:2 D4:1 A3:1 | G4:1 F#4:q E4:e B3:2 | D4:3 B3:1 | '
                       'E4:1 D4:q C4:e G3:2 | A3:1 B3:q C4:e E4:2 | B3:2 E4:1 F#4:1 | D#4:3 r:1'), vel=92, legato=1.25)
    melody(cello, a, 'r:4 | r:2 G2:2 | C3:4 | D3:4 | r:4 | B2:4 | A2:4 | B2:2 F#3:2', vel=70)
    melody(cello, b, 'G3:4 | A3:4 | r:2 G3:2 | F#3:4 | G3:4 | A3:2 C4:2 | F#3:4 | F#3:4', vel=76)
    for sec in (a, b):
        cello.expression(sec.beat0, 32, 70, 116)
        pad(low, sec, 'B2', 'E4', 3, vel=48)

    # song2: the cellos up high, a far horn answering ----------------------------------------------------
    cel2 = part('song2', 'cellos', '0-42', 'lead', pan=58, send=0.5)
    horn = part('song2', 'far_horn', '1-60', 'counter', pan=88, send=0.9, level=-4)
    pick = part('song2', 'guitar', '0-27', 'arp', pan=36, send=0.55, level=-2)
    melody(cel2, a, 'B3:3 A3:1 | G3:2 F#3:1 E3:1 | E3:2 G3:2 | F#3:3 D3:1 | r:1 G3:1 B3:2 | D4:2 B3:2 | C4:3 B3:1 | B3:2 F#3:2', vel=80)
    melody(cel2, b, 'E4:3 D4:1 | D4:2 F#4:2 | E4:2 B3:2 | F#4:3 D4:1 | G4:2 E4:2 | E4:1 C4:1 A3:2 | B3:3 E4:1 | D#4:4', vel=86)
    melody(horn, a, 'r:4 | r:2 B3:1 E4:1 | r:4 | r:2 A3:1 D4:1 | r:4 | r:4 | r:2 E4:2 | D#4:4', vel=62)
    melody(horn, b, 'r:4 | r:4 | r:2 G4:1 E4:1 | r:4 | r:4 | r:4 | F#4:4 | r:4', vel=64)
    for sec in (a, b):
        cel2.expression(sec.beat0, 16, 74, 118)
        cel2.expression(sec.beat0 + 16, 16, 78, 122)
        arp(pick, sec, [0, 2, 3, 1, 2, 3], 2 * T, 'E3', vel=52)

    # tension --------------------------------------------------------------------------------------
    mutter = part('tension', 'ostinato', '0-48', 'arp', pan=44, send=0.2, level=5)
    cellos = part('tension', 'low_ostinato', '0-43', 'bass', pan=80, send=0.15)
    shiver = part('tension', 'tremolo', '0-44', 'pad', pan=36, send=0.5, level=-6)
    heart = part('tension', 'heart', '0-116', 'drums', pan=64, send=0.35)
    timp = part('tension', 'timpani', '0-47', 'drums', pan=70, send=0.4, level=-4)
    limp = [(T, iv) for iv in (0, 0, 0, 3, 0, 0, 2, 0, 0, 0, 0, -2)]
    for sec in (a, b):
        riff(mutter, sec, limp, octave=3, vel=60, pedal='E', accents=(0, 1, 2))
        riff(cellos, sec, limp, octave=1, vel=70, pedal='E', accents=(0, 1, 2))
        grid(heart, sec, {'C2': 'x.....o..o..'}, vel=(94, 68, 42), steps_per_beat=3)
    for n in mutter.notes + cellos.notes:
        n.dur *= 0.62
    melody(shiver, a, 'r:4 | r:4 | r:4 | r:4 | B4:4 | B4:4 | C5:4 | D#5:4', vel=60)
    melody(shiver, b, 'r:4 | r:4 | r:4 | r:4 | G4:4 | A4:4 | B4:4 | B4:4', vel=66)
    for sec in (a, b):
        shiver.expression(sec.bar_beat(4), 16, 30, 118, 'up')
        roll(timp, sec.bar_beat(7), 4, 'B1', 34, 96)

    # fight: the march ------------------------------------------------------------------------------
    war = part('fight', 'taiko', '0-116', 'drums', pan=64, send=0.25, level=2)
    toms = part('fight', 'toms', '0-117', 'drums', pan=50, send=0.3, level=-5)
    kit = part('fight', 'kit', '0-16', 'drums', drum=True, send=0.2, level=-1)
    gran = part('fight', 'bass_drum', '8-116', 'drums', pan=64, send=0.2, level=0)
    g1 = part('fight', 'guitar_l', '0-30', 'counter', pan=20, send=0.12)
    g2 = part('fight', 'guitar_r', '0-30', 'counter', pan=108, send=0.12)
    root = part('fight', 'low_strings', '0-43', 'bass', pan=64, send=0.1, level=1)
    tuba = part('fight', 'tuba', '0-58', 'bass', pan=72, send=0.2)
    stab = part('fight', 'trombones', '0-57', 'counter', pan=58, send=0.3, level=1)
    gallop = [(0, 0.26), (2 * T, 0.26), (1, 0.26), (5 * T, 0.26), (2, 0.6), (3, 0.26), (10 * T, 0.26), (11 * T, 0.26)]
    for sec in (a, b):
        grid(war, sec, {'C2': 'x.ox.ox.ox.o', 'G2': '....o.....xo'}, vel=(120, 92, 64), steps_per_beat=3)
        grid(toms, sec, {'D2': '.o..o..o..o.', 'A1': 'o..o..o..o..'}, vel=(100, 80, 60), steps_per_beat=3)
        grid(kit, sec, {36: 'x....x......', 38: '......x.....', 42: 'o.-o.-o.-o.-'}, vel=(118, 84, 52), steps_per_beat=3)
        grid(gran, sec, {'C2': 'x.......o...'}, vel=(118, 92, 60), steps_per_beat=3)
        kit.note(sec.beat0, 2, 49, 112)
        power(g1, sec, gallop, octave=2, vel=96)
        power(g2, sec, [(0, 0.26), (2 * T, 0.26), (1, 0.9), (2, 0.26), (8 * T, 0.26), (3, 0.9)], octave=2, vel=94)
        riff(root, sec, [(2 * T, 0), (T, 0)], octave=1, vel=92, accents=(0,))
        bass(tuba, sec, octave=1, rhythm=[(0, 1.5), (5 * T, 0.3), (2, 1.0), (3, 0.9)], vel=100)
        for bar in (3, 7):
            grid(kit, sec, {38: '......x..xxx', 45: '...ooo......', 41: '.......oo...'}, vel=(116, 96, 60), steps_per_beat=3, bars=range(bar, bar + 1))
    stabs(stab, a, {1: [2, 8 * T], 3: [2, 8 * T, 3], 5: [2, 8 * T], 6: [0, 2], 7: [0, 5 * T, 3]}, 'F#2', vel=112, dur=0.35)
    stabs(stab, b, {1: [2, 8 * T], 3: [2, 8 * T, 3], 5: [2, 8 * T], 6: [0, 1, 2, 3], 7: [0, 2 * T, 4 * T, 2, 8 * T, 10 * T]}, 'F#2', vel=114, dur=0.3)

    # fury -----------------------------------------------------------------------------------------
    bones = part('fury', 'trombones', '0-57', 'lead', pan=70, send=0.3)
    horns = part('fury', 'horns', '0-60', 'lead', pan=50, send=0.4, level=1)
    trump = part('fury', 'trumpets', '0-56', 'lead', pan=62, send=0.4, level=-5)
    voices = part('fury', 'choir', '0-52', 'pad', pan=64, send=0.6, level=3)
    race = part('fury', 'violins', '0-48', 'arp', pan=34, send=0.3, level=1)
    race2 = part('fury', 'violas', '0-48', 'arp', pan=94, send=0.3, level=-1)
    rise = part('fury', 'reverse_cymbal', '0-119', 'fx', send=0.5, level=4)
    theme_a = tri('E3:1 E3:q G3:e B3:2 | E4:2 D4:q B3:e D4:1 | C4:1 B3:q G3:e E3:2 | F#3:2 A3:1 D4:1 | '
                  'E4:1 E4:q F#4:e G4:2 | D4:2 G4:1 F#4:1 | E4:1 C4:q A3:e E4:2 | D#4:2 F#4:2')
    theme_b = tri('G4:2 E4:2 | F#4:2 A4:2 | B4:2 G4:1 E4:1 | F#4:2 D4:2 | G4:2 C5:2 | C5:1 B4:q A4:e E4:2 | F#4:2 B4:2 | F#4:4')
    melody(horns, a, theme_a, vel=112)
    melody(bones, a, theme_a, vel=112, audit=False)
    tb = melody(horns, b, theme_b, vel=116)
    harmony_below(bones, tb, 'E harmonic', s, vel_scale=0.95)
    melody(trump, b, theme_b, vel=104, audit=False)
    pad(voices, a, 'B3', 'A5', 4, vel=92, restrike=True)
    pad(voices, b, 'B3', 'A5', 4, vel=98, restrike=True)
    for sec in (a, b):
        arp(race, sec, [0, 1, 2, 3, 2, 1], 1 / 6, 'E5', vel=84)
        arp(race2, sec, [2, 1, 0, 1, 2, 3], 1 / 6, 'E4', vel=80)
        swell(rise, sec.beat0 + 32, s, vel=104)

    def foley(where: str) -> list:
        if where == 'bed':
            return drones(s, ('hull_drone', imp('plate_heavy', 3), 'E2', 45, 900, -7, 15, 3), ('steel_drone', imp('metal_heavy', 0), 'B2', 110, 2600, -12, 16, 4))
        t = Tape(s)
        if where == 'tension':
            for bar in range(16):
                q = bar * 4
                for k, step in enumerate((2 * T, 4 * T, 5 * T, 8 * T, 11 * T)):
                    t.put(ratchet(k + bar), q + step, -6 - 3 * (k % 2), (-0.6, 0.5, -0.3, 0.7, 0.2)[k])
                if bar % 2 == 0:
                    t.put(piston(bar), q + 3, -2, 0.35)
                if bar % 4 == 1:
                    t.put(toll(bar + 1, 82.4), q + 2, -5, -0.4)
            return [('machinery', -5, 0.35, t.x)]
        if where == 'fight':
            for bar in range(16):
                q = bar * 4
                t.put(slam(bar + 1), q + 2, 0, 0.0)
                if bar % 2 == 1:
                    t.put(slam(bar + 3), q, -4, 0.2)
                for k, step in enumerate((2 * T, 5 * T, 8 * T, 10 * T)):
                    t.put(anvil(k + bar, 164.8), q + step, -8 - 2 * (k % 2), (-0.7, 0.6, 0.7, -0.5)[k])
                t.put(piston(bar + 1), q + 11 * T, -7, 0.4)
            for step in range(6):
                t.put(slam(step), 30 + step * T, -9 + step, 0.0)
                t.put(slam(step), 62 + step * T, -9 + step, 0.0)
            return [('steel', -3, 0.25, t.x)]
        return []

    p.foley = foley
    return p


# ------------------------------------------------------------------------------------------------ The Long Dark

def vast() -> Piece:
    """The Deep, on Graveyard Drift's theme: A minor over an A pedal, 60 bpm, twelve bars, twice as fast in a fight."""
    s = Song('vast', 'The Long Dark', 60, 4, reverb={'rt': 4.2, 'wet': 0.38}, grit=0.3)
    a = s.section('a', 'Am | Bb/A | Am | Gm/A | F/A | Bb/A')
    b = s.section('b', 'Dm/A | Am | F | G | Esus4 | E')
    p = Piece(s)
    part = p.part

    # bed ------------------------------------------------------------------------------------------
    beds = part('bed', 'strings', '0-49', 'pad', pan=58, send=0.6)
    glass = part('bed', 'glass', '0-92', 'pad', pan=84, send=0.8, level=-8)
    deep = part('bed', 'basses', '0-43', 'bass', pan=66, send=0.35, level=-1)
    last = pad(beds, a, 'A2', 'C4', 3, vel=54)
    pad(beds, b, 'A2', 'C4', 3, vel=58, prev=last)
    last = pad(glass, a, 'E4', 'C6', 3, vel=44)
    pad(glass, b, 'E4', 'C6', 3, vel=44, prev=last)
    for i in range(3):
        beds.expression(i * 16, 16, 46, 114)
        glass.expression(i * 16 + 8 if i < 2 else 40, 16 if i < 2 else 8, 20, 96)
    bass(deep, a, octave=1, vel=74)
    bass(deep, b, octave=1, vel=78)

    # song: a reed calling into nothing ----------------------------------------------------------------
    reed = part('song', 'english_horn', '0-69', 'lead', pan=54, send=0.85)
    oohs = part('song', 'voices', '0-53', 'pad', pan=72, send=0.8, level=-4)
    under = part('song', 'cello', '0-42', 'counter', pan=86, send=0.6, level=-4)
    melody(reed, a, 'E4:2 A3:2 | F4:3 E4:1 | C4:2 B3:1 A3:1 | Bb3:3 r:1 | A3:1 C4:1 F4:2 | D4:2 F4:1 E4:1', vel=74)
    melody(reed, b, 'D4:3 F4:1 | E4:4 | A4:2 G4:1 F4:1 | G4:3 D4:1 | E4:2 A4:2 | G#4:3 r:1', vel=82)
    melody(under, a, 'r:4 | r:4 | E3:4 | D3:4 | C3:4 | D3:4', vel=66)
    melody(under, b, 'F3:4 | E3:2 C3:2 | C3:4 | D3:2 B2:2 | B2:4 | B2:4', vel=70)
    for sec in (a, b):
        reed.expression(sec.beat0, 16, 66, 116)
        reed.expression(sec.beat0 + 16, 8, 74, 110)
        pad(oohs, sec, 'A2', 'E4', 3, vel=48)
        oohs.expression(sec.beat0, 24, 40, 108)

    # song2: a piano at the bottom of a well, a viola over it --------------------------------------------
    keys = part('song2', 'piano', '0-0', 'lead', pan=50, send=0.9)
    keys8 = part('song2', 'piano_low', '0-0', 'counter', pan=46, send=0.8, level=-3)
    viola = part('song2', 'viola', '0-41', 'counter', pan=84, send=0.7, level=-2)
    pa = 'A2:2 E3:2 | F3:3 E3:1 | r:2 C3:2 | Bb2:4 | A2:1 C3:1 F3:2 | D3:4'
    pb = 'r:2 A2:1 D3:1 | C3:4 | A2:2 C3:2 | B2:4 | r:2 E3:2 | G#2:4'
    for sec, line in ((a, pa), (b, pb)):
        melody(keys, sec, line, vel=74, legato=1.3)
        melody(keys8, sec, line, vel=62, transpose=-12, legato=1.3, audit=False)
    melody(viola, a, 'r:4 | r:4 | E4:3 D4:1 | D4:2 Bb3:2 | C4:4 | r:4', vel=68)
    melody(viola, b, 'A4:3 F4:1 | E4:3 C4:1 | r:4 | D4:2 G4:2 | B3:2 E4:2 | B3:4', vel=74)
    viola.expression(0, 24, 60, 112)
    viola.expression(24, 24, 66, 118)

    # tension --------------------------------------------------------------------------------------
    mutter = part('tension', 'ostinato', '0-48', 'arp', pan=44, send=0.25, level=5)
    cellos = part('tension', 'low_ostinato', '0-43', 'bass', pan=80, send=0.15)
    shiver = part('tension', 'tremolo', '0-44', 'pad', pan=36, send=0.6, level=-6)
    heart = part('tension', 'heart', '0-116', 'drums', pan=64, send=0.45, level=1)
    timp = part('tension', 'timpani', '0-47', 'drums', pan=70, send=0.5, level=-4)
    lurch = [(0.75, 0), (0.75, 0), (0.5, 1), (0.75, 0), (0.75, -2), (0.5, 0)]
    for sec in (a, b):
        riff(mutter, sec, lurch, octave=3, vel=62, pedal='A')
        riff(cellos, sec, lurch, octave=1, vel=72, pedal='A')
        grid(heart, sec, {'C2': 'x.o.....x.o.....'}, vel=(96, 70, 44))
    for n in mutter.notes + cellos.notes:
        n.dur *= 0.5
    melody(shiver, a, 'r:4 | r:4 | E5:4 | D5:4 | F5:4 | F5:4', vel=58)
    melody(shiver, b, 'r:4 | r:4 | A4:4 | B4:4 | B4:4 | B4:4', vel=66)
    for sec in (a, b):
        shiver.expression(sec.bar_beat(2), 16, 26, 118, 'up')
        roll(timp, sec.bar_beat(5), 4, 'A1' if sec is a else 'E2', 32, 98, rate=8)

    # fight: the same bars at double speed -------------------------------------------------------------
    war = part('fight', 'taiko', '0-116', 'drums', pan=64, send=0.25, level=2)
    toms = part('fight', 'toms', '0-117', 'drums', pan=50, send=0.3, level=-5)
    kit = part('fight', 'kit', '0-16', 'drums', drum=True, send=0.2, level=-1)
    gran = part('fight', 'bass_drum', '8-116', 'drums', pan=64, send=0.25, level=1)
    g1 = part('fight', 'guitar_l', '0-30', 'counter', pan=20, send=0.12)
    g2 = part('fight', 'guitar_r', '0-30', 'counter', pan=108, send=0.12)
    root = part('fight', 'low_strings', '0-43', 'bass', pan=64, send=0.1, level=1)
    tuba = part('fight', 'tuba', '0-58', 'bass', pan=72, send=0.2)
    stab = part('fight', 'trombones', '0-57', 'counter', pan=58, send=0.3, level=1)
    chug = [(0, 0.2), (0.375, 0.2), (0.75, 0.2), (1, 0.42), (1.75, 0.2), (2, 0.2), (2.375, 0.2), (2.75, 0.2), (3, 0.42), (3.5, 0.2), (3.75, 0.2)]
    for sec in (a, b):
        grid(war, sec, {'C2': 'x..o..o.x..o..o.x..o..o.x.oox.oo', 'G2': '......x.......x.......x.....o..x'}, vel=(120, 92, 64), steps_per_beat=8)
        grid(toms, sec, {'D2': '..o...o...o...o...o...o...o...o.', 'A1': 'o...o...o...o...o...o...o...o...'}, vel=(98, 78, 58), steps_per_beat=8)
        grid(kit, sec, {36: 'x.........x.....x.....x...x.....', 38: '........x...............x.......', 42: 'o...-...o...-...o...-...o...-...'}, vel=(118, 84, 52), steps_per_beat=8)
        grid(gran, sec, {'C2': 'x...............x...............'}, vel=(120, 92, 60), steps_per_beat=8)
        kit.note(sec.beat0, 2, 49, 112)
        power(g1, sec, chug, octave=2, vel=96)
        power(g2, sec, [(0, 0.2), (0.375, 0.2), (0.75, 0.9), (2, 0.2), (2.375, 0.2), (2.75, 0.9)], octave=2, vel=94)
        riff(root, sec, [(0.125, 0), (0.125, 0), (0.25, 0)], octave=1, vel=92, pedal='A' if sec is a else None)
        bass(tuba, sec, octave=1, rhythm=[(0, 0.9), (1, 0.7), (2, 0.9), (3, 0.7)], vel=100)
        grid(kit, sec, {38: '................x.....x.x.x.xxxx', 45: '........o.o.oo..................', 41: '..................oo.o.........o'}, vel=(116, 96, 60), steps_per_beat=8, bars=range(5, 6))
    stabs(stab, a, {1: [1.75, 3.25], 3: [1.75, 3.25, 3.75], 4: [0, 1.75], 5: [0, 0.75, 2, 2.75]}, 'F2', vel=112, dur=0.25)
    stabs(stab, b, {1: [1.75, 3.25], 3: [1.75, 3.25, 3.75], 4: [0, 0.75, 1.5, 2, 2.75], 5: [0, 0.375, 0.75, 1.5, 2, 2.75, 3.5]}, 'F2', vel=114, dur=0.25)

    # fury -----------------------------------------------------------------------------------------
    bones = part('fury', 'trombones', '0-57', 'lead', pan=70, send=0.3)
    horns = part('fury', 'horns', '0-60', 'lead', pan=50, send=0.4, level=1)
    trump = part('fury', 'trumpets', '0-56', 'lead', pan=62, send=0.4, level=-5)
    voices = part('fury', 'choir', '0-52', 'pad', pan=64, send=0.6, level=3)
    race = part('fury', 'violins', '0-48', 'arp', pan=34, send=0.3, level=1)
    race2 = part('fury', 'violas', '0-48', 'arp', pan=94, send=0.3, level=-1)
    rise = part('fury', 'reverse_cymbal', '0-119', 'fx', send=0.5, level=4)
    theme_a = 'A3:1.5 B3:0.5 C4:1 E4:1 | F4:3 D4:1 | E4:2 C4:1 A3:1 | Bb3:2 D4:2 | C4:1 F4:1 A4:2 | Bb4:2 F4:2'
    theme_b = 'A4:3 F4:1 | E4:2 C4:2 | A4:2 C5:2 | B4:2 G4:2 | A4:2 E4:2 | G#4:2 B4:2'
    melody(horns, a, theme_a, vel=112)
    melody(bones, a, theme_a, vel=112, audit=False)
    tb = melody(horns, b, theme_b, vel=116)
    harmony_below(bones, tb, 'A harmonic', s, vel_scale=0.95)
    melody(trump, b, theme_b, vel=104, audit=False)
    pad(voices, a, 'A3', 'A5', 4, vel=92, restrike=True)
    pad(voices, b, 'A3', 'A5', 4, vel=98, restrike=True)
    for sec in (a, b):
        arp(race, sec, [0, 1, 2, 3, 2, 1, 2, 1], 0.125, 'E5', vel=84)
        arp(race2, sec, [2, 1, 0, 1, 2, 3, 2, 1], 0.125, 'E4', vel=80)
        swell(rise, sec.beat0 + 24, s, vel=104)

    def foley(where: str) -> list:
        if where == 'bed':
            return drones(s, ('hull_drone', imp('plate_heavy', 0), 'A1', 40, 700, -6, 25, 2), ('steel_drone', imp('metal_heavy', 3), 'E2', 90, 2200, -11, 26, 3)) + [wind(s, -15)]
        t = Tape(s)
        if where == 'tension':
            for bar in range(12):
                q = bar * 4
                for k, step in enumerate((0.75, 1.5, 2.25, 3.0, 3.5)):
                    t.put(ratchet(k + bar), q + step, -7 - 3 * (k % 2), (-0.6, 0.5, -0.3, 0.7, 0.2)[k])
                if bar % 3 == 1:
                    t.put(toll(bar, 55.0), q + 2, -3, -0.4)
                if bar % 4 == 3:
                    t.put(tear(bar, 1.6, 0.4), q + 1, -7, 0.5)
                if bar % 2 == 0:
                    t.put(piston(bar), q + 3.5, -3, 0.3)
            return [('machinery', -5, 0.45, t.x)]
        if where == 'fight':
            for bar in range(12):
                q = bar * 4
                t.put(slam(bar), q + 1, 0, 0.0)
                t.put(slam(bar + 2), q + 3, 0, 0.0)
                for k, step in enumerate((0.375, 0.75, 1.75, 2.375, 2.75, 3.625)):
                    t.put(anvil(k + bar, 110.0), q + step, -8 - 2 * (k % 2), (-0.7, 0.6, 0.7, -0.5, 0.4, -0.6)[k])
                t.put(piston(bar + 1), q + 3.75, -8, 0.4)
            for step in range(8):
                t.put(slam(step), 23 + step * 0.125, -11 + step, 0.0)
                t.put(slam(step), 47 + step * 0.125, -11 + step, 0.0)
            return [('steel', -3, 0.25, t.x)]
        return []

    p.foley = foley
    return p


# ------------------------------------------------------------------------------------------------ The Hollow

def hollow() -> Piece:
    """Where the Rust sleeps. The old lullaby, sung now, over E and F grinding against each other. 54 bpm, twelve bars."""
    s = Song('hollow', 'The Hollow', 54, 4, reverb={'rt': 4.6, 'wet': 0.42}, grit=0.35)
    a = s.section('a', 'Em | F/E | Em | F/E | Am/E | Bb/E')
    b = s.section('b', 'Em | F/E | Am | Bb | F | E')
    p = Piece(s)
    part = p.part

    # bed ------------------------------------------------------------------------------------------
    trem = part('bed', 'tremolo', '0-44', 'pad', pan=48, send=0.7, level=-4)
    low = part('bed', 'strings', '0-49', 'pad', pan=66, send=0.6)
    deep = part('bed', 'basses', '0-43', 'bass', pan=64, send=0.35)
    last = pad(low, a, 'E2', 'B3', 3, vel=54)
    pad(low, b, 'E2', 'B3', 3, vel=56, prev=last)
    last = pad(trem, a, 'E4', 'C6', 3, vel=36)
    pad(trem, b, 'E4', 'C6', 3, vel=38, prev=last)
    for i in range(3):
        low.expression(i * 16, 16, 50, 112)
        trem.expression(i * 16, 16, 16, 92)
    bass(deep, a, octave=1, vel=76)
    bass(deep, b, octave=1, vel=76)

    # song: the lullaby ---------------------------------------------------------------------------------
    voice = part('song', 'voice', '0-53', 'lead', pan=60, send=0.9)
    ghost = part('song', 'ghost', '0-79', 'counter', pan=88, send=1.0, level=-9)
    drone = part('song', 'choir', '0-52', 'pad', pan=54, send=0.8, level=-6)
    la = 'B4:2 G4:1 E4:1 | A4:2 F4:2 | G4:1.5 F#4:0.5 E4:2 | C5:3 r:1 | E4:2 C4:2 | D4:2 F4:2'
    lb = 'E4:1 G4:1 B4:2 | A4:3 F4:1 | E4:2 C4:2 | D4:2 F4:2 | C4:3 A3:1 | B3:4'
    melody(voice, a, la, vel=80)
    melody(voice, b, lb, vel=80)
    melody(ghost, a, la, vel=60, transpose=12, audit=False)
    voice.expression(0, 24, 70, 114)
    voice.expression(24, 24, 76, 118)
    pad(drone, a, 'E3', 'C4', 2, vel=46)
    pad(drone, b, 'E3', 'C4', 2, vel=50)

    # song2: the low strings climbing out ------------------------------------------------------------------
    climb = part('song2', 'cellos', '0-42', 'lead', pan=58, send=0.6)
    climb2 = part('song2', 'low_strings', '0-49', 'counter', pan=72, send=0.6, level=-1)
    bone = part('song2', 'trombones', '0-57', 'counter', pan=80, send=0.7, level=-7)
    ca = 'E3:4 | F3:4 | G3:3 F#3:1 | F3:4 | E3:2 C3:2 | D3:4'
    cb = 'B2:4 | C3:4 | A2:2 C3:2 | Bb2:2 F3:2 | A2:4 | G#2:4'
    melody(climb, a, ca, vel=80)
    melody(climb, b, cb, vel=82)
    melody(climb2, a, ca, vel=66, transpose=-12, audit=False)
    melody(climb2, b, cb, vel=68, transpose=12, audit=False)
    for sec, bars in ((a, (1, 3, 5)), (b, (1, 3, 4))):
        for i in bars:
            r = s.chord_at(sec.bar_beat(i)).root
            for iv in (0, 7):
                bone.note(sec.bar_beat(i), 3.8, 48 + r + iv - (12 if r > 6 else 0), 64)
    bone.expression(0, 24, 40, 112)
    bone.expression(24, 24, 40, 116)
    climb.expression(0, 24, 66, 116)
    climb.expression(24, 24, 70, 118)

    # tension --------------------------------------------------------------------------------------
    mutter = part('tension', 'ostinato', '0-48', 'arp', pan=44, send=0.3, level=5)
    cellos = part('tension', 'low_ostinato', '0-43', 'bass', pan=80, send=0.2)
    shiver = part('tension', 'tremolo', '0-44', 'pad', pan=34, send=0.6, level=-5)
    shiver2 = part('tension', 'tremolo2', '0-44', 'pad', pan=94, send=0.6, level=-6)
    heart = part('tension', 'heart', '0-116', 'drums', pan=64, send=0.45, level=1)
    timp = part('tension', 'timpani', '0-47', 'drums', pan=70, send=0.5, level=-4)
    crawl = [(0.5, 0), (0.5, 1), (0.5, 0), (0.5, None), (0.5, 0), (0.5, 6), (0.5, 1), (0.5, None)]
    for sec in (a, b):
        riff(mutter, sec, crawl, octave=3, vel=62, pedal='E')
        riff(cellos, sec, crawl, octave=1, vel=72, pedal='E')
        grid(heart, sec, {'C2': 'x.o.......o.....'}, vel=(98, 70, 44))
        shiver.expression(sec.bar_beat(2), 16, 24, 118, 'up')
        shiver2.expression(sec.bar_beat(2), 16, 20, 114, 'up')
        for i in range(2, 6):  # two desks a semitone apart
            shiver.note(sec.bar_beat(i), 4, 'E5', 58)
            shiver2.note(sec.bar_beat(i), 4, 'F5', 56)
        roll(timp, sec.bar_beat(5), 4, 'E2', 32, 98, rate=8)
    for n in mutter.notes + cellos.notes:
        n.dur *= 0.55

    # fight ----------------------------------------------------------------------------------------
    war = part('fight', 'taiko', '0-116', 'drums', pan=64, send=0.28, level=2)
    toms = part('fight', 'toms', '0-117', 'drums', pan=50, send=0.3, level=-4)
    kit = part('fight', 'kit', '0-16', 'drums', drum=True, send=0.22, level=-2)
    gran = part('fight', 'bass_drum', '8-116', 'drums', pan=64, send=0.25, level=1)
    g1 = part('fight', 'guitar_l', '0-30', 'counter', pan=20, send=0.14)
    g2 = part('fight', 'guitar_r', '0-30', 'counter', pan=108, send=0.14)
    root = part('fight', 'low_strings', '0-43', 'bass', pan=64, send=0.1, level=1)
    tuba = part('fight', 'tuba', '0-58', 'bass', pan=72, send=0.25)
    stab = part('fight', 'trombones', '0-57', 'counter', pan=58, send=0.35, level=1)
    threes = [(0, 0.2), (0.375, 0.2), (0.75, 0.2), (1.125, 0.2), (1.5, 0.45), (2, 0.2), (2.375, 0.2), (2.75, 0.2), (3.125, 0.2), (3.5, 0.45)]
    for sec in (a, b):
        grid(war, sec, {'C2': 'x..x..x..x..x.o.x..x..x..x..x.oo', 'G2': '.o..o..o..o..o...o..o..o..o..ox.'}, vel=(120, 90, 62), steps_per_beat=8)
        grid(toms, sec, {'D2': 'o..o..o..o..o...o..o..o..o..o...', 'A1': '..............oo..............oo'}, vel=(100, 82, 60), steps_per_beat=8)
        grid(kit, sec, {36: 'x...........x...x...........x...', 38: '........x...............x.......', 44: 'o.......o.......o.......o.......'}, vel=(116, 80, 50), steps_per_beat=8)
        grid(gran, sec, {'C2': 'x...............x...............'}, vel=(120, 92, 60), steps_per_beat=8)
        kit.note(sec.beat0, 2, 49, 110)
        power(g1, sec, threes, octave=2, vel=96)
        power(g2, sec, [(0, 1.4), (1.5, 0.45), (2, 1.4), (3.5, 0.45)], octave=2, vel=92)
        riff(root, sec, [(0.375, 0), (0.375, 0), (0.375, 0), (0.375, 0), (0.25, 1), (0.25, 0)], octave=1, vel=92, pedal='E' if sec is a else None)
        bass(tuba, sec, octave=1, rhythm=[(0, 1.4), (1.5, 0.45), (2, 1.4), (3.5, 0.45)], vel=100)
        grid(kit, sec, {38: '........x.......x..x..x..x..xxxx', 41: '............oooo................'}, vel=(116, 94, 60), steps_per_beat=8, bars=range(5, 6))
    stabs(stab, a, {1: [1.5, 3.5], 3: [1.5, 3.5], 4: [0, 1.5], 5: [0, 0.75, 1.5, 2.75]}, 'F2', vel=114, dur=0.3)
    stabs(stab, b, {1: [1.5, 3.5], 3: [1.5, 3.5], 4: [0, 0.75, 1.5, 2.75], 5: [0, 0.375, 0.75, 1.125, 1.5, 2.75, 3.5]}, 'F2', vel=116, dur=0.25)

    # fury: the lullaby screamed ----------------------------------------------------------------------------
    bones = part('fury', 'trombones', '0-57', 'lead', pan=70, send=0.35)
    horns = part('fury', 'horns', '0-60', 'lead', pan=50, send=0.4, level=1)
    trump = part('fury', 'trumpets', '0-56', 'lead', pan=62, send=0.45, level=-4)
    voices = part('fury', 'choir', '0-52', 'pad', pan=64, send=0.65, level=4)
    race = part('fury', 'violins', '0-48', 'arp', pan=34, send=0.3, level=1)
    race2 = part('fury', 'violas', '0-48', 'arp', pan=94, send=0.3, level=-1)
    rise = part('fury', 'reverse_cymbal', '0-119', 'fx', send=0.5, level=4)
    ha = 'B3:2 G3:1 E3:1 | A3:2 F3:2 | G3:1.5 F#3:0.5 E3:2 | C4:3 A3:1 | E4:2 C4:2 | D4:2 F4:2'
    hb = 'E4:1 G4:1 B4:2 | A4:3 F4:1 | E4:2 C4:2 | D4:2 Bb4:2 | A4:3 F4:1 | G#4:2 B4:2'
    melody(horns, a, ha, vel=112)
    melody(bones, a, ha, vel=112, audit=False)
    th = melody(horns, b, hb, vel=116)
    harmony_below(bones, th, 'E phrygian', s, vel_scale=0.95)
    melody(trump, b, hb, vel=104, audit=False)
    pad(voices, a, 'B3', 'A5', 4, vel=94, restrike=True)
    pad(voices, b, 'B3', 'A5', 4, vel=100, restrike=True)
    for sec in (a, b):
        arp(race, sec, [0, 1, 2, 3, 2, 1, 2, 1], 0.125, 'E5', vel=84)
        arp(race2, sec, [2, 1, 0, 1, 2, 3, 2, 1], 0.125, 'E4', vel=80)
        swell(rise, sec.beat0 + 24, s, vel=106)

    def foley(where: str) -> list:
        if where == 'bed':
            return drones(s, ('hull_drone', imp('plate_heavy', 2), 'E1', 36, 600, -5, 35, 2), ('grind', imp('metal_heavy', 1), 'F2', 90, 1800, -10, 36, 3),
                          ('shimmer', imp('metal_medium', 4), 'B3', 400, 5000, -17, 37, 5)) + [wind(s, -12, 200, 3200, 0.45, 3, 7)]
        t = Tape(s)
        if where == 'tension':
            rng = np.random.default_rng(8)
            for bar in range(12):
                q = bar * 4
                for k in range(5):  # nothing here keeps time
                    t.put(ratchet(k + bar), q + float(rng.uniform(0, 4)), -7 - float(rng.uniform(0, 7)), float(rng.uniform(-0.8, 0.8)))
                if bar % 2 == 1:
                    t.put(tear(bar, 1.8, 0.36), q + 1, -5, (-0.6, 0.6)[bar // 2 % 2])
                if bar % 3 == 0:
                    t.put(toll(bar, 41.2), q + 2.5, -2, 0.2)
            return [('machinery', -4, 0.5, t.x)]
        if where == 'fight':
            for bar in range(12):
                q = bar * 4
                t.put(slam(bar + 1), q + 1, 0, 0.0)
                t.put(slam(bar + 3), q + 3, 0, 0.0)
                for k, step in enumerate((0.375, 1.125, 1.5, 2.375, 3.125, 3.5)):
                    t.put(anvil(k + bar, 116.5), q + step, -8 - 2 * (k % 2), (-0.7, 0.6, 0.7, -0.5, 0.4, -0.6)[k])
                if bar % 2 == 0:
                    t.put(tear(bar, 0.8, 0.5), q + 3.4, -8, 0.3)
            for step in range(8):
                t.put(slam(step), 23 + step * 0.125, -11 + step, 0.0)
                t.put(slam(step), 47 + step * 0.125, -11 + step, 0.0)
            return [('steel', -3, 0.28, t.x)]
        return []

    p.foley = foley
    return p


# ------------------------------------------------------------------------------------------------ Haven

def haven() -> Piece:
    """Docked. Haven's waltz on a guitar somebody left in the galley, with the workshop next door. F major, 76 bpm."""
    s = Song('haven', 'Haven', 76, 3, reverb={'rt': 2.0, 'wet': 0.24}, grit=0.25)
    a = s.section('a', 'F | Am | Bb | F | Dm | Bb | C | C')
    b = s.section('b', 'F | Am | Bb | Gm | Dm | Bb | C | F')
    c = s.section('c', 'Dm | Bb | F | C | Bb | F/A | Gm | C')
    p = Piece(s, layers={'bed': -21.0, 'song': -21.0, 'song2': -21.0})
    part = p.part

    gtr = part('bed', 'guitar', '0-25', 'lead', pan=44, send=0.35)
    bs = part('bed', 'upright', '0-32', 'bass', pan=64, send=0.15, level=1)
    warm = part('bed', 'strings', '0-49', 'pad', pan=70, send=0.5, level=-3)
    reeds = part('bed', 'harmonium', '0-20', 'pad', pan=84, send=0.4, level=-8)
    rolling = [0, 2, 3, 4, 3, 2]
    last = None
    for sec in (a, b, c):
        arp(gtr, sec, rolling, 0.5, 'F2', vel=66)
        bass(bs, sec, octave=2, rhythm=[(0, 1.8), (2, 0.8)], vel=76)
        last = pad(warm, sec, 'A2', 'F4', 3, vel=48, prev=last)
        pad(reeds, sec, 'F3', 'C5', 3, vel=44)
        for i in range(0, 8, 4):
            warm.expression(sec.bar_beat(i), 12, 50, 104)
            reeds.expression(sec.bar_beat(i), 12, 40, 96)

    cello = part('song', 'cello', '0-42', 'lead', pan=58, send=0.45)
    fiddle = part('song', 'viola', '0-41', 'counter', pan=82, send=0.5, level=-3)
    melody(cello, a, 'C4:2 A3:1 | E4:2 C4:1 | D4:3 | C4:2 F3:1 | A3:2 D4:1 | F4:1.5 E4:0.5 D4:1 | G4:2 E4:1 | C4:3', vel=80)
    melody(cello, b, 'C4:2 A3:1 | E4:2 C4:1 | D4:2 F4:1 | Bb3:3 | A3:2 D4:1 | F4:2 D4:1 | E4:1.5 D4:0.5 C4:1 | A3:3', vel=82)
    line = melody(cello, c, 'D4:2 A3:1 | Bb3:2 F3:1 | A3:2 C4:1 | G3:3 | F3:1 Bb3:1 D4:1 | C4:2 A3:1 | Bb3:2 G3:1 | C4:3', vel=84)
    harmony_below(fiddle, line, 'F major', s, vel_scale=0.8)
    melody(fiddle, b, 'r:3 | r:3 | F3:3 | G3:3 | F3:3 | F3:3 | G3:3 | F3:3', vel=60)
    for sec in (a, b, c):
        for i in range(0, 8, 4):
            cello.expression(sec.bar_beat(i), 12, 74, 118)

    horn = part('song2', 'accordion', '0-21', 'lead', pan=76, send=0.45)
    deep = part('song2', 'clarinet', '0-71', 'counter', pan=50, send=0.45, level=-2)
    melody(horn, a, 'r:3 | r:3 | r:1 D4:1 F4:1 | A4:3 | r:3 | r:1 D4:1 F4:1 | G4:3 | E4:3', vel=70)
    melody(horn, b, 'r:3 | r:3 | F4:2 D4:1 | G4:3 | F4:2 E4:1 | D4:3 | r:1 G4:1 E4:1 | F4:3', vel=72)
    melody(horn, c, 'A4:3 | F4:2 D4:1 | C4:3 | E4:2 G4:1 | F4:3 | A4:2 F4:1 | D4:2 Bb3:1 | C4:3', vel=74)
    melody(deep, a, 'A3:3 | C4:3 | r:3 | r:3 | D4:2 C4:1 | Bb3:3 | r:3 | G3:3', vel=70)
    melody(deep, b, 'A3:3 | C4:3 | r:3 | Bb3:2 A3:1 | A3:3 | r:3 | G3:3 | A3:3', vel=70)
    melody(deep, c, 'F3:3 | D3:3 | F3:3 | G3:3 | D3:3 | F3:3 | G3:3 | E3:3', vel=68)
    for sec in (a, b, c):
        horn.expression(sec.beat0, 24, 64, 108)
        deep.expression(sec.beat0, 24, 64, 108)

    def foley(where: str) -> list:
        if where != 'bed':
            return []
        t = Tape(s)
        for bar in range(24):  # somebody working next door, more or less in time
            q = bar * 3
            t.put(lpf(decay(repitch(nz(imp('wood_medium', bar)), 0.7), 0.2), 1600, 2), q, -4, -0.2)
            for k in (1, 2):
                t.put(ratchet(bar + k), q + k + 0.02 * (bar % 3), -10 - 3 * (k == 2), 0.4)
            if bar % 8 == 5:
                t.put(lpf(toll(bar, 87.3), 1200, 2), q + 1, -8, 0.7)
            if bar % 8 == 2:
                t.put(piston(bar), q + 2, -10, -0.6)
        return [('workshop', -13, 0.4, t.x)] + drones(s, ('hull_drone', imp('plate_heavy', 1), 'F2', 45, 500, -15, 45, 3))

    p.foley = foley
    return p


# ------------------------------------------------------------------------------------------------ the title

def title() -> Piece:
    """Driftborn's theme with everything the fights have: steel, guitars and full brass, then one reed left at the end."""
    s = Song('title', 'Driftborn', 66, 4, reverb={'rt': 3.2, 'wet': 0.32}, grit=0.4)
    intro = s.section('intro', 'Dm | Bb/D | Gm/D | A/D')
    a1 = s.section('a1', 'Dm | Bb | Gm | A | Dm | F | Gm A | Dm')
    b = s.section('b', 'Bb | C | Dm | Dm/C | Bb | Gm | Asus4 | A')
    a2 = s.section('a2', 'Dm | Bb | Gm | A | Dm | F | Gm A | Dm')
    out = s.section('outro', 'Dm | Bb/D | Gm/D | Dm')
    p = Piece(s, layers={'song': -17.5})
    p.of = {}

    def part(name: str, program: str, role: str, **kw) -> Track:
        return p.part('song', name, program, role, **kw)

    theme_a = ('D4:1.5 E4:0.5 F4:1 A4:1 | Bb4:3 A4:0.5 F4:0.5 | G4:1.5 A4:0.5 Bb4:1 D5:1 | C#5:2 A4:2 | '
               'D4:1.5 E4:0.5 F4:1 A4:1 | C5:3 Bb4:0.5 A4:0.5 | G4:1 Bb4:1 A4:1 E4:1 | D4:4')
    theme_b = ('F4:1 Bb4:1 D5:2 | E5:1.5 D5:0.5 C5:2 | D5:1 F5:1 A5:2 | F5:1.5 E5:0.5 D5:1 C5:1 | '
               'D5:3 Bb4:1 | Bb4:1.5 A4:0.5 G4:1 Bb4:1 | A4:2 D5:2 | C#5:4')

    horn = part('far_horn', '1-60', 'lead', pan=54, send=0.6)
    cello = part('cellos', '0-42', 'counter', pan=80, send=0.4)
    brass = part('horns', '0-60', 'lead', pan=52, send=0.4)
    bones = part('trombones', '0-57', 'counter', pan=74, send=0.35, level=1)
    trump = part('trumpets', '0-56', 'lead', pan=62, send=0.4, level=-3)
    violins = part('violins', '0-48', 'counter', pan=44, send=0.4, level=-2)
    race = part('string_run', '0-48', 'arp', pan=36, send=0.3)
    beds = part('strings', '0-49', 'pad', pan=60, send=0.45)
    choir = part('choir', '0-52', 'pad', pan=64, send=0.6, level=1)
    basses = part('basses', '0-43', 'bass', pan=66, send=0.25)
    tuba = part('tuba', '0-58', 'bass', pan=72, send=0.25, level=-2)
    g1 = part('guitar_l', '0-30', 'pad', pan=20, send=0.15, level=2)
    g2 = part('guitar_r', '0-30', 'pad', pan=108, send=0.15, level=2)
    war = part('taiko', '0-116', 'drums', pan=64, send=0.35, level=2)
    kit = part('kit', '0-16', 'drums', drum=True, send=0.25, level=-2)
    timp = part('timpani', '0-47', 'drums', pan=70, send=0.4, level=-2)
    reed = part('english_horn', '0-69', 'lead', pan=70, send=0.8, level=-1)
    rev = part('reverse_cymbal', '0-119', 'fx', send=0.6, level=6)

    # Out of nothing: one blow, a drone, something turning over in the dark.
    war.note(0, 2, 'C2', 118)
    timp.note(0, 4, 'D2', 112)
    for n in ('D1', 'A1', 'D2'):
        tuba.note(0, 3.5, n, 96)
    bass(basses, intro, octave=1, vel=72)
    last = pad(beds, intro, 'D3', 'A4', 3, vel=52)
    beds.expression(0, 16, 40, 108, 'up')
    melody(reed, intro, 'r:4 | r:2 D4:1 F4:1 | G4:2 D4:2 | E4:4', vel=62)
    grid(war, intro, {'C2': 'x.........o.....'}, vel=(72, 54, 40), bars=range(2, 4))
    swell(rev, a1.beat0, s)

    # The horn alone, the cellos under it.
    melody(horn, a1, theme_a, vel=86)
    melody(cello, a1, 'F3:4 | D3:4 | D3:4 | E3:4 | F3:4 | A3:4 | G3:2 E3:2 | D3:4', vel=74)
    for i in (0, 4):
        horn.expression(a1.bar_beat(i), 16, 80, 122)
        cello.expression(a1.bar_beat(i), 16, 66, 112)
    last = pad(beds, a1, 'D3', 'D5', 3, vel=56, prev=last)
    beds.expression(a1.beat0, 32, 70, 112, 'up')
    bass(basses, a1, octave=1, vel=76)
    grid(war, a1, {'C2': 'x.......o.......'}, vel=(84, 62, 44))
    roll(timp, a1.bar_beat(7), 4, 'A1', 40, 116)
    swell(rev, b.beat0, s, vel=104)

    # Everybody.
    tb = melody(brass, b, theme_b, vel=108)
    harmony_below(bones, tb, 'D harmonic', s, vel_scale=0.92)
    pad(choir, b, 'A3', 'A5', 4, vel=84, restrike=True)
    arp(race, b, [0, 2, 1, 3, 2, 4, 3, 1], 0.5, 'D4', vel=74)
    bass(basses, b, octave=1, vel=92)
    bass(tuba, b, octave=1, vel=90)
    power(g1, b, [(0, 3.6)], octave=2, vel=88)
    power(g2, b, [(0, 1.7), (2, 1.7)], octave=2, vel=84)
    grid(war, b, {'C2': 'x..o..o.x..o..oo', 'G2': '......x.......o.'}, vel=(112, 86, 60))
    grid(kit, b, {36: 'x.......o.......', 38: '................'}, vel=(108, 90, 60))
    kit.note(b.beat0, 4, 49, 110)
    roll(timp, b.bar_beat(7), 4, 'A1', 60, 124)
    swell(rev, a2.beat0, s, vel=112)

    # The theme at full strength.
    melody(trump, a2, theme_a, vel=108)
    melody(brass, a2, theme_a, vel=108, audit=False)
    melody(violins, a2, theme_a, vel=92, transpose=12, audit=False)
    melody(bones, a2, 'F3:4 | D3:4 | D3:4 | E3:4 | F3:4 | A3:4 | G3:2 E3:2 | D3:4', vel=100)
    pad(choir, a2, 'A3', 'A5', 4, vel=92, restrike=True)
    pad(beds, a2, 'D3', 'D5', 4, vel=72)
    arp(race, a2, [0, 1, 2, 3, 2, 1, 2, 1], 0.25, 'D4', vel=74)
    bass(basses, a2, octave=1, vel=96)
    bass(tuba, a2, octave=1, vel=96)
    power(g1, a2, [(0, 0.7), (0.75, 0.7), (1.5, 0.45), (2, 1.7)], octave=2, vel=94)
    power(g2, a2, [(0, 1.4), (1.5, 0.45), (2, 1.7)], octave=2, vel=90)
    grid(war, a2, {'C2': 'x..ox.o.x..ox.oo', 'G2': '......x.....o..x'}, vel=(118, 92, 64))
    grid(kit, a2, {36: 'x.....x...x.....', 38: '........x.......', 42: 'o.-.o.-.o.-.o.-.'}, vel=(114, 80, 48))
    kit.note(a2.beat0, 4, 49, 116)
    kit.note(a2.bar_beat(4), 4, 49, 100)
    roll(timp, a2.bar_beat(3), 4, 'A1', 60, 116)
    roll(timp, a2.bar_beat(7), 2, 'D2', 90, 120)

    # One reed left.
    melody(reed, out, 'D4:1.5 E4:0.5 F4:1 A4:1 | Bb4:3 A4:0.5 F4:0.5 | G4:2 D4:2 | D4:4', vel=70)
    bass(basses, out, octave=1, vel=70)
    pad(beds, out, 'D3', 'A4', 3, vel=46)
    beds.expression(out.beat0, 16, 100, 24, 'down')
    basses.expression(out.beat0, 16, 108, 30, 'down')
    war.note(out.beat0, 2, 'C2', 96)
    s.dynamics(intro=-7, a1=-6, b=-1.5, a2=0, outro=-8)

    def foley(where: str) -> list:
        t = Tape(s)
        t.put(slam(1), 0, 2, 0.0)
        for bar in range(12, 28):
            q = bar * 4
            t.put(slam(bar), q + 2, 0 if bar >= 20 else -3, 0.0)
            if bar >= 20:
                for k, step in enumerate((0.75, 1.5, 2.75, 3.25)):
                    t.put(anvil(k + bar), q + step, -9 - 2 * (k % 2), (-0.7, 0.6, 0.7, -0.5)[k])
        for step in range(8):
            t.put(slam(step), 78 + step * 0.25, -10 + step, 0.0)
        for bar in (1, 3, 5, 9, 29, 31):
            t.put(toll(bar), bar * 4 + 2.5, -7, (-0.5, 0.5)[bar // 2 % 2])
        return [('steel', -4, 0.35, t.x)] + drones(s, ('hull_drone', imp('plate_heavy', 1), 'D2', 45, 900, -10, 55, 5))

    p.foley = foley
    return p


ALL = {'reach': reach, 'ember': ember, 'vast': vast, 'hollow': hollow, 'haven': haven, 'title': title}
