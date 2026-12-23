"""
Measures what tools/godot/soundcheck.mjs rendered: loudness second by second, peaks, low end, how much of it a phone's
speaker plays, and left against right.

Usage (from the project root):  .audio/venv/Scripts/python -I audio/check_mix.py out.wav [more.wav ...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402

import dsp  # noqa: E402
from dsp import SR, bpf, db, lpf  # noqa: E402

PARTS = [(0, 8, 'flying alone'), (9, 14, 'Reaver closing'), (15, 26, 'fight'), (26, 34, 'fight, going badly'), (34, 36, 'it blows up'), (38.6, 43, 'mining'),
         (46, 50, 'losing'), (50, 52, 'ship lost'), (52, 56, 'after'), (57, 61, 'new ship')]


def main() -> None:
    for path in sys.argv[1:]:
        x, _ = sf.read(path, dtype='float32')
        phone, low = bpf(x, 320, 12000, 4), lpf(x, 90, 4)
        print(f'\n{os.path.basename(path)}: {dsp.lufs(x):.1f} LUFS, peak {db(float(np.abs(x).max())):.1f} dB, '
              f'{int(np.sum(np.abs(x) > 0.995))} samples at full scale')
        print(f'{"":20} {"LUFS":>6} {"phone":>6} {"peak":>6} {"<90Hz":>6} {"crest":>6}')
        for a, b, name in PARTS:
            i, j = int(a * SR), int(b * SR)
            y = x[i:j]
            rms = float(np.sqrt(np.mean(y ** 2))) + 1e-9
            print(f'{name:20} {dsp.lufs(y):6.1f} {dsp.lufs(phone[i:j]):6.1f} {db(float(np.abs(y).max())):6.1f} '
                  f'{100 * float(np.sum(low[i:j] ** 2) / (np.sum(y ** 2) + 1e-12)):5.0f}% {db(float(np.abs(y).max()) / rms):6.1f}')
        print('cannon at 0, 400, 800, 1600 and 2400 m: ' + ', '.join(
            f'{dsp.lufs(x[int((62 + k * 1.3) * SR):int((63 + k * 1.3) * SR)], 0.2):.1f} LUFS / {dsp.centroid(x[int((62 + k * 1.3) * SR):int((62.4 + k * 1.3) * SR)].mean(axis=1)):.0f} Hz'
            for k in range(5)))
        side = [db(float(np.sqrt(np.mean(x[int(t * SR):int((t + 0.4) * SR), 0] ** 2) / (np.mean(x[int(t * SR):int((t + 0.4) * SR), 1] ** 2) + 1e-12)))) for t in (68.5, 70)]
        print(f'hit from the left, then the right: left is {side[0]:+.1f} dB, then {side[1]:+.1f} dB')


if __name__ == '__main__':
    main()
