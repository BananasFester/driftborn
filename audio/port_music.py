"""
The adaptive score for the Godot version: one loop in five layers that play in lockstep and are faded in as danger
rises (godot/web/public/audio.js does the mixing).

  bed      low strings and drones stretched out of struck metal; always there
  song     a cello line, a far horn and choir over the bed; comes and goes while it's quiet
  tension  a muttering ostinato, a slow drum, machinery ticking
  fight    war drums, slammed steel, low guitars and brass
  fury     the theme in full brass, choir and racing strings

Parts are written like songs.py's. What the soundfont can't do, the drones and the steel percussion, is made here
from the same foley recordings as the sound effects.

Output: godot/web/public/music/<piece>_<layer>.mp3 and music.json; analysis in .audio/build/port_music/.
Usage (from the project root):  .audio/venv/Scripts/python -I audio/port_music.py
"""
from __future__ import annotations

import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402

import compose  # noqa: E402
import dsp  # noqa: E402
import render_sfx as R  # noqa: E402
from compose import (Song, arp, bass, grid, harmony_below, melody, pad, pitch, riff, roll, swell)  # noqa: E402
from dsp import SR, bpf, hpf, layer, lpf, repitch  # noqa: E402
from port_sfx import slam  # noqa: E402
from render_sfx import comb, decay, drive, hiss, imp, nz, rpg, tick  # noqa: E402
from songs import power, stabs  # noqa: E402

OUT = os.path.join(dsp.BUILD, 'port_music')
DEST = os.path.join(dsp.ROOT, 'godot', 'web', 'public', 'music')
LEAD = 0.5  # seconds of the loop's end before its start, and of its start after its end
LAYERS = {'bed': -23.0, 'song': -22.0, 'tension': -21.5, 'fight': -15.5, 'fury': -16.0}  # LUFS of each on its own
ROLE_DB = {'lead': 0, 'counter': -4, 'arp': -8, 'bass': -5, 'pad': -8, 'drums': -4, 'perc': -9, 'fx': -13}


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


class Tape:
    """A stereo track, exactly one loop long, to place sounds on. What runs past the end comes back at the start."""

    def __init__(self, song: Song):
        self.song = song
        self.n = int(round(song.seconds(song.end) * SR))
        self.x = np.zeros((self.n, 2), np.float32)

    def put(self, sound: np.ndarray, beat: float, gain: float = 0.0, pan: float = 0.0) -> None:
        a = int(round(self.song.seconds(beat) * SR))
        g = dsp.undb(gain) * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * 1.414
        ix = (np.arange(len(sound)) + a) % self.n
        np.add.at(self.x, ix, sound[:, None] * g[None, :].astype(np.float32))


def anvil(v: int) -> np.ndarray:
    return drive(decay(comb(repitch(nz(imp('metal_medium', v)), 0.8), 146.8, 0.86, 0.5), 0.35), 0.4)


def ratchet(v: int) -> np.ndarray:
    return lpf(decay(repitch(nz(rpg('metal_latch')) if v % 3 == 0 else tick(), (0.7, 0.62, 0.85)[v % 3]), 0.07), 4200, 2)


def piston(v: int) -> np.ndarray:
    air = bpf(hiss('C4', 0.6), 300, 3500, 2)
    return layer((decay(lpf(repitch(nz(imp('punch_heavy', v)), 0.55), 900, 2), 0.3), 0, 0), (air * dsp.env(len(air), 0.02, 0.35, 0.03, 1.5), 0.05, -11))


# ------------------------------------------------------------------------------------------------ the piece

def reach() -> tuple:
    """'Cold Reach': D minor over a D pedal with the Phrygian flat second, 96 bpm, sixteen bars."""
    s = Song('reach', 'Cold Reach', 96, 4, reverb={'rt': 3.0, 'wet': 0.3}, grit=0.35)
    a = s.section('a', 'Dm | Dm | Bb/D | Gm/D | Dm | Dm | Eb | C')
    b = s.section('b', 'Dm | F/C | Gm | Eb | Bb | C | Asus4 | A')
    of: dict = {}

    def part(where: str, name: str, program: str, role: str, **kw):
        t = s.track(f'{where}_{name}', program, role, **kw)
        of[t.name] = where
        return t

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
    ta = melody(horns, a, theme_a, vel=112)
    melody(bones, a, theme_a, vel=112, audit=False)
    tb = melody(horns, b, theme_b, vel=116)
    harmony_below(bones, tb, 'D harmonic', s, vel_scale=0.95)
    melody(trump, b, theme_b, vel=104, audit=False)
    assert ta
    pad(voices, a, 'A3', 'A5', 4, vel=92, restrike=True)
    pad(voices, b, 'A3', 'A5', 4, vel=98, restrike=True)
    for sec in (a, b):
        arp(race, sec, [0, 1, 2, 3, 2, 1, 2, 1], 0.25, 'D5', vel=84)
        arp(race2, sec, [2, 1, 0, 1, 2, 3, 2, 1], 0.25, 'D4', vel=80)
        swell(rise, sec.beat0 + 32, s, vel=104)
    return s, of


def foley(song: Song, where: str) -> list:
    """The tracks no soundfont has: [(name, dB against the layer's lead, reverb send, stereo audio)]."""
    n = int(round(song.seconds(song.end) * SR))
    long = n / SR + 3
    if where == 'bed':
        out = []
        for name, src, note, lo, hi, gain, seed in (
                ('hull_drone', imp('plate_heavy', 1), 'D2', 45, 900, -7, 5), ('steel_drone', imp('metal_heavy', 2), 'A2', 110, 2600, -12, 6)):
            pair = [bpf(loop_noise(n, stretch(tuned(nz(src), note), long, 0.45, seed + 10 * c)), lo, hi, 1) for c in (0, 1)]
            t = np.arange(n) / n * 2 * np.pi  # breathing that comes round with the loop
            breath = 0.62 + 0.38 * np.sin(t * (3 if name == 'hull_drone' else 5) + seed)
            out.append((name, gain, 0.4, (np.stack(pair, 1) * breath[:, None]).astype(np.float32)))
        return out
    t = Tape(song)
    if where == 'tension':
        for bar in range(16):
            b = bar * 4
            for k, step in enumerate((0.5, 1.25, 1.5, 2.75, 3.5)):
                t.put(ratchet(k + bar), b + step, -6 - 3 * (k % 2), (-0.6, 0.5, -0.3, 0.7, 0.2)[k])
            if bar % 2 == 1:
                t.put(piston(bar), b + 3, -2, 0.35)
            if bar % 4 == 2:
                t.put(decay(comb(repitch(nz(imp('metal_heavy', bar)), 0.5), 73.4, 0.9, 0.7), 1.8), b + 2.5, -5, -0.4)
        return [('machinery', -5, 0.35, t.x)]
    if where == 'fight':
        for bar in range(16):
            b = bar * 4
            t.put(slam(bar), b + 2, 0, 0.0)
            if bar % 2 == 0:
                t.put(slam(bar + 2), b, -4, 0.2)
            for k, step in enumerate((0.75, 1.5, 2.75, 3.25)):
                t.put(anvil(k + bar), b + step, -8 - 2 * (k % 2), (-0.7, 0.6, 0.7, -0.5)[k])
            t.put(piston(bar + 1), b + 3.5, -7, 0.4)
        for step in range(8):  # both halves end in a run of steel
            t.put(slam(step), 30 + step * 0.25, -11 + step, 0.0)
            t.put(slam(step), 62 + step * 0.25, -11 + step, 0.0)
        return [('steel', -3, 0.25, t.x)]
    return []


def fold(x: np.ndarray, n: int) -> np.ndarray:
    """Wraps what rings on past the end of the loop back onto its start."""
    y = np.zeros((n, 2), np.float32)
    for a in range(0, len(x), n):
        part = x[a:a + n]
        y[:len(part)] += part
    return y


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(DEST, exist_ok=True)
    song, of = reach()
    for w in song.warnings:
        print('!!', w)
    n = int(round(song.seconds(song.end) * SR))
    tail = n + int(6 * SR)

    def render(t: compose.Track) -> np.ndarray:
        base = os.path.join(OUT, t.name)
        compose.write_midi(song, t, base + '.mid')
        x = dsp.render_midi(base + '.mid', base + '.wav')
        os.remove(base + '.wav')
        return dsp.fit(x, tail)

    with ThreadPoolExecutor(max_workers=8) as pool:
        stems = dict(zip([t.name for t in song.tracks], pool.map(render, song.tracks)))
    ir = dsp.impulse(song.reverb['rt'], seed=5)
    done, lines = {}, [f'{song.title}: {n / SR:.3f} s, {song.nbars} bars at {song.tempos[0][1]:.0f} bpm', '']
    for where, target in LAYERS.items():
        dry, send = np.zeros((tail, 2), np.float32), np.zeros((tail, 2), np.float32)
        rows = [(t.name.split('_', 1)[1], ROLE_DB[t.role] + t.level, t.send, stems[t.name]) for t in song.tracks if of[t.name] == where]
        rows += [(a, g, s, dsp.fit(x, tail)) for a, g, s, x in foley(song, where)]
        for name, gain, wet, x in rows:
            loud = dsp.lufs(x)
            x = x * dsp.undb(-20 + gain - loud)
            dry += x
            send += x * wet
            lines.append(f'  {where:8} {name:16} raw {loud:6.1f}  placed {-20 + gain:6.1f} LUFS')
        w = dsp.reverb(send, ir)[:tail]
        w *= dsp.undb(dsp.lufs(dry) + dsp.db(song.reverb['wet']) - dsp.lufs(w))
        y = fold(dry + w, n)
        three = np.concatenate([y, y, y])
        three = dsp.to_lufs(hpf(three, 30, 2), -20)
        three = dsp.tape(three, song.grit if where in ('fight', 'fury') else 0.2)
        if where == 'fight':
            three = dsp.compress(three, thresh_db=-20, ratio=2.2, attack=0.012, release=0.16)
        three = dsp.limit(dsp.to_lufs(three, target), -2.0)
        done[where] = three[n:2 * n]
        lead = int(LEAD * SR)
        dsp.write_mp3(os.path.join(DEST, f'{song.slug}_{where}.mp3'), three[n - lead:2 * n + lead], 0.62)

    everything = sum(done.values())
    lines += ['', f'{"layer":10} {"LUFS":>6} {"peak":>6} {"centroid":>8} {"<60Hz":>6} {"phone":>6} {"seam":>7}   loudness every 4 bars']
    for where, y in list(done.items()) + [('all', everything)]:
        q = n // 4
        curve = ' '.join(f'{dsp.lufs(y[i * q:(i + 1) * q]):6.1f}' for i in range(4))
        lines.append(f'{where:10} {dsp.lufs(y):6.1f} {dsp.db(float(np.abs(y).max())):6.1f} {dsp.centroid(y.mean(axis=1)):8.0f} '
                     f'{100 * float(np.sum(lpf(y, 60, 4) ** 2) / np.sum(y ** 2)):5.0f}% {dsp.lufs(bpf(y, 320, 12000, 4)):6.1f} '
                     f'{float(np.abs(y[0] - y[-1]).max()):7.4f}   {curve}')
        dsp.plot_music(y, os.path.join(OUT, f'{where}.png'), f'{song.title}: {where}')
    size = sum(os.path.getsize(os.path.join(DEST, f'{song.slug}_{w}.mp3')) for w in LAYERS)
    lines.append(f'\n{size / 1e6:.2f} MB of MP3')
    json.dump({'reach': {'title': song.title, 'bpm': song.tempos[0][1], 'bars': song.nbars, 'lead': LEAD, 'seconds': round(n / SR, 6),
                         'layers': [f'{song.slug}_{w}.mp3' for w in LAYERS]}}, open(os.path.join(DEST, 'music.json'), 'w'), indent=1)
    report = '\n'.join(lines)
    open(os.path.join(OUT, 'report.txt'), 'w', encoding='utf-8').write(report + '\n')
    print(report)


if __name__ == '__main__':
    main()
