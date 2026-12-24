"""
Renders the Godot version's score (port_scores.py): every layer of a piece becomes one MP3 of the same length, so that the
player can start them together and fade them in and out (src/godot/sound/score.ts).

Output: godot/web/sound/music/<piece>_<layer>.mp3 and music.json; analysis in .audio/build/port_music/<piece>/.
Usage (from the project root):  .audio/venv/Scripts/python -I audio/port_music.py [piece ...] [--check]
--check only reads the pieces and lists notes that clash with their chords.
"""
from __future__ import annotations

import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402

import compose  # noqa: E402
import dsp  # noqa: E402
import port_scores  # noqa: E402
from dsp import SR, bpf, hpf, lpf  # noqa: E402

OUT = os.path.join(dsp.BUILD, 'port_music')
DEST = os.path.join(dsp.ROOT, 'godot', 'web', 'sound', 'music')
LEAD = 0.5  # seconds of the loop's end before its start, and of its start after its end
ROLE_DB = {'lead': 0, 'counter': -4, 'arp': -8, 'bass': -5, 'pad': -8, 'drums': -4, 'perc': -9, 'fx': -13}
HOT = ('fight', 'fury')


def fold(x: np.ndarray, n: int) -> np.ndarray:
    """Wraps what rings on past the end of the loop back onto its start."""
    y = np.zeros((n, 2), np.float32)
    for a in range(0, len(x), n):
        part = x[a:a + n]
        y[:len(part)] += part
    return y


def ride(song: compose.Song, n: int) -> np.ndarray:
    """The fader ride of a piece with sections (Song.dynamics), as a gain for every sample."""
    pts = song.gain_points()
    t = np.array([song.seconds(b) for b, _ in pts])
    return dsp.undb(np.interp(np.arange(n) / SR, t, [v for _, v in pts])).astype(np.float32)[:, None]


def render(slug: str) -> tuple:
    piece = port_scores.ALL[slug]()
    song, of = piece.song, piece.of
    out = os.path.join(OUT, slug)
    os.makedirs(out, exist_ok=True)
    n = port_scores.length(song)
    tail = n + int(6 * SR)

    def play(t: compose.Track) -> np.ndarray:
        base = os.path.join(out, t.name)
        compose.write_midi(song, t, base + '.mid')
        x = dsp.render_midi(base + '.mid', base + '.wav')
        os.remove(base + '.wav')
        return dsp.fit(x, tail)

    with ThreadPoolExecutor(max_workers=4) as pool:
        stems = dict(zip([t.name for t in song.tracks], pool.map(play, song.tracks)))
    ir = dsp.impulse(song.reverb['rt'], seed=5)
    done, lines = {}, [f'{song.title} ({slug}): {n / SR:.3f} s, {song.nbars} bars at {song.tempos[0][1]:.0f} bpm', *[f'  !! {w}' for w in song.warnings], '']
    for where, target in piece.layers.items():
        dry, send = np.zeros((tail, 2), np.float32), np.zeros((tail, 2), np.float32)
        rows = [(t.name.split('_', 1)[1], ROLE_DB[t.role] + t.level, t.send, stems[t.name]) for t in song.tracks if of[t.name] == where]
        rows += [(a, g, s, dsp.fit(x, tail)) for a, g, s, x in piece.foley(where)]
        for name, gain, wet, x in rows:
            loud = dsp.lufs(x)
            x = x * dsp.undb(-20 + gain - loud)
            dry += x
            send += x * wet
            lines.append(f'  {where:8} {name:16} raw {loud:6.1f}  placed {-20 + gain:6.1f} LUFS')
        w = dsp.reverb(send, ir)[:tail]
        w *= dsp.undb(dsp.lufs(dry) + dsp.db(song.reverb['wet']) - dsp.lufs(w))
        y = dry + w
        if song.dyn:
            y *= ride(song, tail)
        y = fold(y, n)
        three = np.concatenate([y, y, y])
        three = dsp.to_lufs(hpf(three, 30, 2), -20)
        three = dsp.tape(three, song.grit if where in HOT or song.dyn else 0.2)
        if where == 'fight' or song.dyn:
            three = dsp.compress(three, thresh_db=-20, ratio=2.2, attack=0.012, release=0.16)
        three = dsp.limit(dsp.to_lufs(three, target), -2.0)
        done[where] = three[n:2 * n]
        lead = int(LEAD * SR)
        dsp.write_mp3(os.path.join(DEST, f'{slug}_{where}.mp3'), three[n - lead:2 * n + lead], 0.62)

    quarters = 4 if n < 80 * SR else 12
    lines += ['', f'{"layer":10} {"LUFS":>6} {"peak":>6} {"centroid":>8} {"<60Hz":>6} {"phone":>6} {"seam":>7}   loudness in {quarters} parts']
    for where, y in list(done.items()) + ([('all', sum(done.values()))] if len(done) > 1 else []):
        q = n // quarters
        curve = ' '.join(f'{dsp.lufs(y[i * q:(i + 1) * q]):6.1f}' for i in range(quarters))
        lines.append(f'{where:10} {dsp.lufs(y):6.1f} {dsp.db(float(np.abs(y).max())):6.1f} {dsp.centroid(y.mean(axis=1)):8.0f} '
                     f'{100 * float(np.sum(lpf(y, 60, 4) ** 2) / np.sum(y ** 2)):5.0f}% {dsp.lufs(bpf(y, 320, 12000, 4)):6.1f} '
                     f'{float(np.abs(y[0] - y[-1]).max()):7.4f}   {curve}')
        dsp.plot_music(y, os.path.join(out, f'{where}.png'), f'{song.title}: {where}')
    size = sum(os.path.getsize(os.path.join(DEST, f'{slug}_{w}.mp3')) for w in piece.layers)
    lines.append(f'{size / 1e6:.2f} MB of MP3\n')
    report = '\n'.join(lines)
    open(os.path.join(out, 'report.txt'), 'w', encoding='utf-8').write(report)
    info = {'title': song.title, 'bpm': song.tempos[0][1], 'beats': song.bar, 'lead': LEAD, 'seconds': round(n / SR, 6),
            'key': compose.NAMES[song.sections[0].bars[0][0][2].root], 'layers': list(piece.layers)}
    return slug, info, report


def main() -> None:
    slugs = [a for a in sys.argv[1:] if not a.startswith('--')] or list(port_scores.ALL)
    if '--check' in sys.argv:
        for slug in slugs:
            song = port_scores.ALL[slug]().song
            notes = sum(len(t.notes) for t in song.tracks)
            print(f'{slug}: {song.seconds(song.end):.1f} s, {len(song.tracks)} tracks, {notes} notes', *[f'\n  !! {w}' for w in song.warnings])
        return
    os.makedirs(DEST, exist_ok=True)
    index = os.path.join(DEST, 'music.json')
    pieces = json.load(open(index, encoding='utf-8')) if os.path.exists(index) else {}
    began = time.time()
    with ProcessPoolExecutor(max_workers=3) as pool:
        for slug, info, report in pool.map(render, slugs):
            pieces[slug] = info
            print(report)
    json.dump({k: pieces[k] for k in port_scores.ALL if k in pieces}, open(index, 'w', encoding='utf-8'), indent=1)
    print(f'{time.time() - began:.0f} s')


if __name__ == '__main__':
    main()
