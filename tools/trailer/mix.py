"""
The trailer's soundtrack: the score cut to cut.json, the sound effects the game played while the video was rendered
(out/sounds.json, logged by director.ts), and the engine and mining loops, mixed and levelled the way the game plays
them (src/audio/audio.ts: variants, pitch spread, repeat gaps, voice limits, panning, loop smoothing).

Run by record.mjs after the video (from the project root, with the audio pipeline's venv):
    .audio/venv/Scripts/python -I tools/trailer/mix.py
Writes out/mix.f32 (interleaved float stereo) and out/mix.json for the AAC encoder, out/mix.wav to listen to, and
out/mix-report.txt and out/mix.png to check the levels by measurement.
"""
import base64
import io
import json
import re
import sys
from pathlib import Path

import numpy as np
import pyloudnorm as pyln
import soundfile as sf
from scipy.signal import lfilter, resample_poly

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = HERE / 'out'
sys.path.insert(0, str(ROOT / 'audio'))
import songs  # noqa: E402  (the score: bar times, with its tempo changes)

SR = 44100
cut = json.loads((HERE / 'cut.json').read_text())
N = int(round(cut['seconds'] * SR))
rng = np.random.default_rng(7)
meter = pyln.Meter(SR)

# Loudness of the score under each section (LUFS), before the effects go on. The opening is hushed, the fight and
# the theme carry the trailer, the Rust is a held breath before the title lands.
MUSIC_TARGET = {'open': -21, 'salvage': -20, 'build': -18, 'fight': -15.5, 'deep': -16.5, 'rust': -18.5, 'logo': -15.5}
# The effects sit this far under the score in the fight (dB); every other section keeps the same balance.
SFX_UNDER_MUSIC_IN_FIGHT = 3.0
TARGET_LUFS = -14.0
CEILING_DBTP = -1.0
FADE_OUT = 2.6  # seconds at the end
# Discovery stings duck the music in the game; in the trailer the theme keeps going, so they stay out.
SKIP = {'blueprint', 'quest_start', 'quest_done'}
EDGE = 0.25  # seconds of fade-out tail at a music cut


def lufs(x: np.ndarray) -> float:
    if len(x) < SR * 0.4:
        return -70.0
    v = meter.integrated_loudness(x)
    return float(v) if np.isfinite(v) else -70.0


def db(v: float) -> float:
    return 10 ** (v / 20)


# ------------------------------------------------------------------------------------------------ music

_songs: dict = {}
_audio: dict = {}


def bar_time(piece: str, bar: float) -> float:
    if piece not in _songs:
        _songs[piece] = getattr(songs, piece)()
    s = _songs[piece]
    return s.seconds(bar * s.bar)


def piece_audio(piece: str) -> np.ndarray:
    if piece not in _audio:
        d, sr = sf.read(ROOT / 'public/audio/music' / f'{piece}.mp3', dtype='float32', always_2d=True)
        assert sr == SR, (piece, sr)
        _audio[piece] = d
    return _audio[piece]


def music_track() -> tuple[np.ndarray, list[dict]]:
    """The edit: each section plays its bars; a section that carries on from the one before in the same piece is
    one continuous stretch (its level still follows its own target)."""
    out = np.zeros((N, 2), np.float32)
    info = []
    secs = cut['sections']
    for i, sec in enumerate(secs):
        m = sec['music']
        piece = m['piece']
        src = piece_audio(piece)
        t0, t1 = sec['start'], sec['end']
        a0 = bar_time(piece, m['bars'][0])
        prev = secs[i - 1]['music'] if i else None
        nxt = secs[i + 1]['music'] if i + 1 < len(secs) else None
        joined_before = prev is not None and prev['piece'] == piece and prev['bars'][1] == m['bars'][0]
        joined_after = nxt is not None and nxt['piece'] == piece and m['bars'][1] is not None and nxt['bars'][0] == m['bars'][1]
        # A cut gets a short fade-out tail running under the next section's downbeat.
        tail = 0.0 if joined_after or i + 1 == len(secs) else EDGE
        n = int(round((t1 - t0 + tail) * SR))
        s0 = int(round(a0 * SR))
        seg = src[s0:s0 + n].copy()
        if len(seg) < n:
            seg = np.vstack([seg, np.zeros((n - len(seg), 2), np.float32)])
        body = int(round((t1 - t0) * SR))
        level = lufs(seg[:body])
        gain = db(MUSIC_TARGET[sec['id']] - level)
        env = np.full(n, gain, np.float32)
        if not joined_before:
            k = int(0.006 * SR)
            env[:k] *= np.linspace(0, 1, k)
        if tail:
            k = n - body
            env[body:] *= np.cos(np.linspace(0, np.pi / 2, k)) ** 2
        d0 = int(round(t0 * SR))
        seg *= env[:, None]
        end = min(N, d0 + n)
        # Joined sections meet with a 30 ms gain ramp rather than a step.
        if joined_before:
            k = int(0.03 * SR)
            prev_gain = info[-1]['gain']
            seg[:k] *= (np.linspace(prev_gain, gain, k) / gain)[:, None]
        out[d0:end] += seg[:end - d0]
        info.append({'id': sec['id'], 'piece': piece, 'from': round(a0, 3), 'raw_lufs': round(level, 1), 'gain': gain})
    return out, info


# ------------------------------------------------------------------------------------------------ effects

def sfx_table() -> dict:
    """SFX in src/audio/audio.ts: level, repeat gap, pitch spread, voice limit."""
    text = (ROOT / 'src/audio/audio.ts').read_text(encoding='utf8')
    table = {}
    for m in re.finditer(r'^\s+(\w+): \{ vol: ([\d.]+), gap: ([\d.]+), spread: ([\d.]+), max: (\d+)', text, re.M):
        table[m[1]] = {'vol': float(m[2]), 'gap': float(m[3]), 'spread': float(m[4]), 'max': int(m[5])}
    return table


def lead_in(d: np.ndarray) -> int:
    """As audio.ts leadIn: skip the decoder's near-silent padding."""
    loud = np.nonzero(np.abs(d) >= 0.004)[0]
    return 0 if not len(loud) else max(0, int(loud[0]) - 24)


def load_pack():
    pack = json.loads((ROOT / 'public/audio/sfx.json').read_text())
    clips: dict = {}
    loops: dict = {}
    for key, b64 in sorted(pack['clips'].items()):
        name = key.split('.')[0]
        d, sr = sf.read(io.BytesIO(base64.b64decode(b64)), dtype='float32')
        if sr != SR:
            d = resample_poly(d, SR, sr, axis=0).astype(np.float32)
        if d.ndim > 1:
            d = d.mean(axis=1)
        if name in pack['loops']:
            loops[name] = (d, lead_in(d), pack['loops'][name])
        else:
            clips.setdefault(name, []).append((d, lead_in(d)))
    return clips, loops


def place(out: np.ndarray, mono: np.ndarray, at: int, gain: float, pan: float) -> None:
    """Mono into stereo as Web Audio does it: unpanned sounds go to both sides whole, panned ones equal-power."""
    if pan == 0:
        gl = gr = gain
    else:
        x = (max(-1.0, min(1.0, pan)) + 1) / 2
        gl, gr = gain * np.cos(x * np.pi / 2), gain * np.sin(x * np.pi / 2)
    end = min(len(out), at + len(mono))
    if end <= at:
        return
    out[at:end, 0] += mono[:end - at] * gl
    out[at:end, 1] += mono[:end - at] * gr


def effects(log: dict) -> tuple[np.ndarray, dict]:
    table = sfx_table()
    clips, loops = load_pack()
    out = np.zeros((N, 2), np.float32)
    last_at: dict = {}
    last_variant: dict = {}
    voices: list = []  # (end time, name)
    played: dict = {}
    dropped: dict = {}
    for s in sorted(log['sounds'], key=lambda s: s['t']):
        name, t = s['name'], s['t']
        if name in SKIP:
            continue
        d = table[name]
        voices = [v for v in voices if v[0] > t]
        if t - last_at.get(name, -1e9) < d['gap'] or sum(1 for v in voices if v[1] == name) >= d['max'] or len(voices) >= 32:
            dropped[name] = dropped.get(name, 0) + 1
            continue
        last_at[name] = t
        variants = clips[name]
        k = int(rng.integers(len(variants)))
        if len(variants) > 1 and k == last_variant.get(name):
            k = (k + 1) % len(variants)
        last_variant[name] = k
        clip, lead = variants[k]
        rate = s['rate'] * (1 + rng.uniform(-1, 1) * d['spread'])
        src = clip[lead:]
        # Playback rate by resampling the clip (linear interpolation, as a buffer source does).
        n = int(len(src) / rate)
        mono = np.interp(np.arange(n) * rate, np.arange(len(src)), src).astype(np.float32)
        place(out, mono, int(round(t * SR)), d['vol'] * s['vol'], s['pan'])
        voices.append((t + n / SR, name))
        played[name] = played.get(name, 0) + 1

    # Engine and mining loops: levels per frame, smoothed the way setTargetAtTime does (time constants 0.07 s).
    frames = log['loops']
    t = np.array([f['t'] for f in frames])
    idx = np.clip(np.searchsorted(t, np.arange(N) / SR, side='right') - 1, 0, len(t) - 1)
    on = np.array([1.0 if f['on'] else 0.0 for f in frames])
    thrust = np.array([f['thrust'] for f in frames])
    mining = np.array([f['mining'] for f in frames])
    speed = np.array([f['speed'] for f in frames])
    levels = {
        'engine': (on * (0.05 + 0.3 * thrust), (0.92 + 0.16 * thrust) * speed),
        'mining': (on * 0.5 * mining, speed),
    }
    for name, (level, rate) in levels.items():
        clip, lead, period = loops[name]
        start = lead + int(0.1 * SR)
        length = int(period * SR)
        a = np.exp(-1 / (0.07 * SR))
        g = lfilter([1 - a], [1, -a], level[idx]).astype(np.float32)
        r = lfilter([1 - np.exp(-1 / (0.12 * SR))], [1, -np.exp(-1 / (0.12 * SR))], rate[idx], zi=[rate[0] * np.exp(-1 / (0.12 * SR))])[0]
        pos = np.cumsum(r) % length
        mono = np.interp(pos, np.arange(length), clip[start:start + length]).astype(np.float32) * g
        out[:, 0] += mono
        out[:, 1] += mono
    return out, {'played': played, 'dropped': dropped}


# ------------------------------------------------------------------------------------------------ master

def true_peak(x: np.ndarray) -> np.ndarray:
    """Per-sample peak of the 4x oversampled signal, both channels."""
    up = resample_poly(x, 4, 1, axis=0)
    return np.abs(up).max(axis=1).reshape(-1, 4).max(axis=1)[:len(x)]


def limit(x: np.ndarray, ceiling: float) -> np.ndarray:
    """Look-ahead peak limiter: 3 ms look-ahead, 120 ms release, against the true peak."""
    peak = true_peak(x)
    need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    look = int(0.003 * SR)
    # Minimum over the look-ahead window, so the gain is already down when the peak arrives.
    from scipy.ndimage import minimum_filter1d

    g = minimum_filter1d(need, size=2 * look + 1, mode='nearest')
    rel = np.exp(-1 / (0.12 * SR))
    out = np.empty_like(g)
    cur = 1.0
    for i in range(len(g)):  # attack instant (the look-ahead did the work), release smooth
        cur = g[i] if g[i] < cur else g[i] + (cur - g[i]) * rel
        out[i] = cur
    return x * out[:, None]


def main() -> None:
    log = json.loads((OUT / 'sounds.json').read_text())
    music, info = music_track()
    fx, counts = effects(log)

    def span(sec):
        return slice(int(sec['start'] * SR), int(sec['end'] * SR))

    fight = next(s for s in cut['sections'] if s['id'] == 'fight')
    want = lufs(music[span(fight)]) - SFX_UNDER_MUSIC_IN_FIGHT
    fx_gain = db(want - lufs(fx[span(fight)]))
    fx *= fx_gain
    mix = music + fx

    # End: fade out under the title's fade to black.
    k = int(FADE_OUT * SR)
    mix[-k:] *= (np.cos(np.linspace(0, np.pi / 2, k)) ** 2)[:, None]

    # Loudness to target, then limit the true peak; limiting lowers loudness a touch, so go round twice.
    for _ in range(3):
        mix *= db(TARGET_LUFS - lufs(mix))
        mix = limit(mix, db(CEILING_DBTP - 0.2))
    final_lufs = lufs(mix)
    tp = 20 * np.log10(true_peak(mix).max())

    OUT.mkdir(exist_ok=True)
    mix = mix.astype(np.float32)
    (OUT / 'mix.f32').write_bytes(mix.tobytes())
    (OUT / 'mix.json').write_text(json.dumps({'rate': SR, 'channels': 2, 'frames': len(mix)}))
    sf.write(OUT / 'mix.wav', mix, SR, subtype='PCM_24')

    lines = [f'mix: {final_lufs:.1f} LUFS integrated, true peak {tp:.2f} dBTP, effects gain {20 * np.log10(fx_gain):+.1f} dB', '']
    lines.append(f"{'section':8} {'music from':>10} {'raw':>6} {'music':>6} {'fx':>6} {'mix':>6}  (LUFS)")
    for sec, mi in zip(cut['sections'], info):
        sl = span(sec)
        lines.append(f"{sec['id']:8} {mi['piece'] + ' ' + str(mi['from']):>10} {mi['raw_lufs']:6.1f} {lufs(music[sl]):6.1f} {lufs(fx[sl]):6.1f} {lufs(mix[sl]):6.1f}")
    lines.append('')
    lines.append('short-term loudness, 3 s windows every second:')
    st = []
    for s in range(0, len(mix) - 3 * SR + 1, SR):
        st.append(f'{lufs(mix[s:s + 3 * SR]):.0f}')
    lines.append(' '.join(st))
    lines.append('')
    lines.append('effects played: ' + ', '.join(f'{k} {v}' for k, v in sorted(counts['played'].items())))
    lines.append('dropped (gap or voice limit): ' + ', '.join(f'{k} {v}' for k, v in sorted(counts['dropped'].items())))
    report = '\n'.join(lines)
    (OUT / 'mix-report.txt').write_text(report)
    print(report)

    try:
        import matplotlib

        matplotlib.use('Agg')
        import matplotlib.pyplot as plt

        fig, ax = plt.subplots(3, 1, figsize=(16, 8), sharex=True)
        tt = np.arange(len(mix)) / SR
        for a, x, title in ((ax[0], music, 'music'), (ax[1], fx, 'effects'), (ax[2], mix, 'mix')):
            a.plot(tt[::40], x[::40, 0], lw=0.3)
            a.set_ylim(-1, 1)
            a.set_ylabel(title)
            for sec in cut['sections']:
                a.axvline(sec['start'], color='r', lw=0.6)
        ax[2].set_xlabel('seconds')
        fig.tight_layout()
        fig.savefig(OUT / 'mix.png', dpi=80)
    except Exception as e:  # the plot is a convenience
        print('plot skipped:', e)


if __name__ == '__main__':
    main()
