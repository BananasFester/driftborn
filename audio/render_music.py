"""
Render Driftborn's music.

Every track of every song in songs.py becomes its own stem (MIDI -> FluidSynth -> WAV). Stems are levelled by
role, summed, sent to a convolution reverb, then mastered: tape saturation, gentle compression, loudness
normalisation, a look-ahead limiter. Output:

  public/audio/music/<slug>.mp3    the pieces the game streams
  src/audio/musicData.ts           titles, lengths and loop points for the runtime (generated)
  .audio/build/<slug>/             stems, MIDI, report.txt (stem table, loudness curve), <slug>.png (plots)

Usage (from the project root):  .audio/venv/Scripts/python -I audio/render_music.py [slug ...]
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
import songs  # noqa: E402

SR = dsp.SR
OUT_DIR = os.path.join(dsp.ROOT, 'public', 'audio', 'music')
DATA_TS = os.path.join(dsp.ROOT, 'src', 'audio', 'musicData.ts')
META = os.path.join(dsp.BUILD, 'music_meta.json')

# Loudness of each role relative to the lead (LU), before the per-track `level` trim.
ROLE_DB = {'lead': 0, 'counter': -5, 'arp': -8, 'bass': -6, 'pad': -10, 'drums': -7, 'perc': -11, 'fx': -16}
REF = -20.0  # where a lead stem sits before mastering
MP3_QUALITY = 0.6  # libsndfile compression level -> LAME VBR quality ~V6


def render_stems(song: compose.Song, out: str) -> list:
    """Render every track to a stereo array. Returns [(track, audio)]."""
    jobs = []
    for i, t in enumerate(song.tracks):
        if not t.notes:
            continue
        base = os.path.join(out, f'{i:02d}_{t.name}')
        compose.write_midi(song, t, base + '.mid')
        jobs.append((t, base))
    with ThreadPoolExecutor(max_workers=6) as pool:
        audio = list(pool.map(lambda j: dsp.render_midi(j[1] + '.mid', j[1] + '.wav'), jobs))
    return [(t, x) for (t, _), x in zip(jobs, audio)]


def master(x: np.ndarray, song: compose.Song) -> np.ndarray:
    x = dsp.hpf(x, 32, 2)
    x = dsp.to_lufs(x, -20)  # fixed level into the tape stage
    x = dsp.tape(x, song.grit)
    x = dsp.compress(x, thresh_db=-22, ratio=1.6, attack=0.03, release=0.3)
    x = dsp.to_lufs(x, song.lufs)
    return dsp.limit(x, -1.5)


def render(song: compose.Song) -> dict:
    out = os.path.join(dsp.BUILD, song.slug)
    os.makedirs(out, exist_ok=True)
    end_s = song.seconds(song.end)
    tail_s = song.reverb['rt'] * 1.2 + 1.0
    n = int((end_s + tail_s) * SR)

    stems = render_stems(song, out)
    # The dynamics map, sample by sample (applied before the reverb so tails follow it).
    pts = song.gain_points()
    t_pts = np.array([song.seconds(b) if b <= song.end else end_s + (b - song.end) for b, _ in pts]) * SR
    ride = dsp.undb(np.interp(np.arange(n), t_pts, [v for _, v in pts])).astype(np.float32)[:, None]
    dry = np.zeros((n, 2), np.float32)
    send = np.zeros((n, 2), np.float32)
    rows = []
    for t, x in stems:
        x = dsp.fit(x[::-1] if t.reverse else x, n)
        loud = dsp.lufs(x)
        gain = REF + ROLE_DB[t.role] + t.level - loud
        x = x * dsp.undb(gain) * ride
        dry += x
        send += x * t.send
        rows.append((t.name, t.role, loud, gain, dsp.db(float(np.abs(x).max()))))

    ir = dsp.impulse(song.reverb['rt'], seed=len(song.slug))
    wet = dsp.reverb(send, ir)[:n]
    dry_l = dsp.lufs(dry)
    wet *= dsp.undb(dry_l + dsp.db(song.reverb['wet']) - dsp.lufs(wet))
    mix = dry + wet

    info = {'title': song.title, 'url': f'audio/music/{song.slug}.mp3'}
    if song.loop:
        # Fold everything that rings past the loop end back onto the loop start, so the window
        # [loop start, loop end] repeats seamlessly; master it as a loop (three passes, keep the middle).
        ls = int(round(song.seconds(song.loop[0]) * SR))
        le = int(round(song.seconds(song.loop[1]) * SR))
        body = mix[ls:le].copy()
        spill = mix[le:]
        body[:len(spill)] += spill[:len(body)]
        mastered = master(np.concatenate([mix[:ls], body, body, body]), song)
        mid = mastered[ls + (le - ls):ls + 2 * (le - ls)]
        margin = int(0.5 * SR)
        y = np.concatenate([mastered[:ls], mid, mid[:margin]])
        info['loop'] = {'start': round(ls / SR, 6), 'end': round(le / SR, 6)}
        # The intro's first pass leads into the second copy's state; check the seam numerically.
        seam = float(np.abs(y[le] - y[ls]).max()), float(np.abs(y[le - 1] - y[le]).max())
    else:
        y = master(mix, song)
        # Trim the tail where it has died away, then fade the last moment.
        mag = np.abs(y).max(axis=1)
        last = int(np.nonzero(mag > dsp.undb(-66))[0][-1]) + int(0.3 * SR)
        y = y[:min(len(y), last)]
        f = int(1.2 * SR)
        y[-f:] *= np.linspace(1, 0, f)[:, None] ** 2
        seam = None

    path = os.path.join(OUT_DIR, f'{song.slug}.mp3')
    dsp.write_mp3(path, y, MP3_QUALITY)
    info['seconds'] = round(len(y) / SR, 3)

    # ---- report
    curve = dsp.curve(y, 6.0, 3.0)
    lines = [f'{song.title} ({song.slug})  {len(y) / SR:.1f} s  {os.path.getsize(path) / 1e6:.2f} MB',
             f'integrated {dsp.lufs(y):.1f} LUFS  peak {dsp.db(float(np.abs(y).max())):.1f} dBFS  '
             f'wet/dry {dsp.lufs(wet) - dry_l:+.1f} LU',
             '', f'{"stem":20} {"role":8} {"raw":>7} {"gain":>7} {"peak":>7}']
    lines += [f'{a:20} {b:8} {c:7.1f} {d:+7.1f} {e:7.1f}' for a, b, c, d, e in rows]
    lines += ['', 'loudness every 6 s (3 s window): ' + ' '.join('--' if v is None else f'{v:.0f}' for _, v in curve)]
    if seam:
        lines.append(f'loop seam: |y[end]-y[start]| {seam[0]:.4f}, neighbouring-sample step {seam[1]:.4f}')
    report = '\n'.join(lines)
    with open(os.path.join(out, 'report.txt'), 'w', encoding='utf-8') as fh:
        fh.write(report + '\n')
    dsp.plot_music(y, os.path.join(out, f'{song.slug}.png'), f'{song.title}: loudness and spectrogram')
    print(report, '\n', flush=True)
    return info


def write_data(meta: dict) -> None:
    order = [k for k in songs.ALL if k in meta]
    body = ',\n'.join(f'  {k}: {json.dumps(meta[k])}' for k in order)
    ts = ('// Generated by audio/render_music.py from audio/songs.py: re-run it rather than editing this file.\n'
          'export interface PieceInfo {\n  title: string;\n  url: string;\n  seconds: number;\n'
          '  /** Seamless loop window in seconds. The file runs on past `end` with 0.5 s more of the loop, so the\n'
          '   *  window can be shifted up to 0.5 s later (to absorb MP3 decoder padding) and still loop cleanly. */\n'
          '  loop?: { start: number; end: number };\n}\n\n'
          f'export type PieceId = {" | ".join(repr(k) for k in order)};\n\n'
          f'export const PIECES: Record<PieceId, PieceInfo> = {{\n{body},\n}};\n')
    with open(DATA_TS, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(ts.replace("'", "'"))


def main() -> None:
    wanted = sys.argv[1:] or list(songs.ALL)
    meta = json.load(open(META)) if os.path.exists(META) else {}
    for slug in wanted:
        song = songs.ALL[slug]()
        if song.warnings:
            print('\n'.join(song.warnings))
        meta[slug] = render(song)
    os.makedirs(os.path.dirname(META), exist_ok=True)
    json.dump(meta, open(META, 'w'), indent=1)
    write_data(meta)


if __name__ == '__main__':
    main()
