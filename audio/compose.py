"""
Song model and part helpers for Driftborn's music.

Songs are written by hand in songs.py: chord charts per section, melodies in `NOTE:beats` notation with `|` bar
lines, and parts built from the helpers below. Everything is counted in beats. render_music.py turns each track
into its own MIDI file, renders it through the soundfont, then mixes and masters the stems.
"""
from __future__ import annotations

import itertools
import re
from dataclasses import dataclass, field

import mido

PC = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}


def pitch(name: str) -> int:
    """'C4' -> 60, 'Bb2' -> 46, 'F#5' -> 78."""
    m = re.fullmatch(r'([A-G])([#b]?)(-?\d)', name)
    if not m:
        raise ValueError(f'bad note name {name!r}')
    pc = PC[m[1]] + (1 if m[2] == '#' else -1 if m[2] == 'b' else 0)
    return 12 * (int(m[3]) + 1) + pc


def pc_of(name: str) -> int:
    m = re.fullmatch(r'([A-G])([#b]?)', name)
    if not m:
        raise ValueError(f'bad pitch class {name!r}')
    return (PC[m[1]] + (1 if m[2] == '#' else -1 if m[2] == 'b' else 0)) % 12


NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']


def name_of(p: int) -> str:
    return f'{NAMES[p % 12]}{p // 12 - 1}'


# ------------------------------------------------------------------------------------------------ chords

QUALITIES = {
    '': (0, 4, 7), 'm': (0, 3, 7), '5': (0, 7), 'dim': (0, 3, 6), 'aug': (0, 4, 8),
    'sus2': (0, 2, 7), 'sus4': (0, 5, 7), '7': (0, 4, 7, 10), 'm7': (0, 3, 7, 10), 'maj7': (0, 4, 7, 11),
    'add9': (0, 4, 7, 14), 'madd9': (0, 3, 7, 14), 'm6': (0, 3, 7, 9), 'dim7': (0, 3, 6, 9),
    'm7b5': (0, 3, 6, 10), '7sus4': (0, 5, 7, 10), 'mmaj7': (0, 3, 7, 11),
}


@dataclass(frozen=True)
class Chord:
    sym: str
    root: int
    ivs: tuple
    bass: int

    @property
    def pcs(self) -> set:
        return {(self.root + i) % 12 for i in self.ivs} | {self.bass}

    def tones(self, low: int, high: int) -> list:
        """Every pitch of this chord between low and high (inclusive), ascending."""
        return [p for p in range(low, high + 1) if p % 12 in {(self.root + i) % 12 for i in self.ivs}]


def chord(sym: str) -> Chord:
    m = re.fullmatch(r'([A-G][#b]?)([a-z0-9#]*)(?:/([A-G][#b]?))?', sym)
    if not m or m[2] not in QUALITIES:
        raise ValueError(f'bad chord {sym!r}')
    root = pc_of(m[1])
    return Chord(sym, root, QUALITIES[m[2]], pc_of(m[3]) if m[3] else root)


# ------------------------------------------------------------------------------------------------ song model

@dataclass
class Note:
    beat: float
    dur: float
    pitch: int
    vel: int


@dataclass
class Track:
    name: str
    bank: int
    program: int
    role: str  # lead | counter | arp | bass | pad | drums | perc | fx
    pan: int = 64
    send: float = 0.3  # reverb send
    level: float = 0.0  # dB on top of the role's level
    drum: bool = False
    reverse: bool = False  # render, then play backwards (reverse swells)
    notes: list = field(default_factory=list)
    ccs: list = field(default_factory=list)

    def note(self, beat: float, dur: float, p: int | str, vel: int = 80) -> Note:
        n = Note(beat, dur, pitch(p) if isinstance(p, str) else p, max(1, min(127, int(vel))))
        self.notes.append(n)
        return n

    def cc(self, beat: float, num: int, val: float) -> None:
        self.ccs.append((beat, num, max(0, min(127, int(round(val))))))

    def expression(self, beat: float, dur: float, lo: float, hi: float, shape: str = 'arc', steps: int = 24) -> None:
        """CC11 curve: 'arc' swells up and back, 'up' crescendo, 'down' diminuendo."""
        for i in range(steps + 1):
            t = i / steps
            k = {'arc': 1 - (2 * t - 1) ** 2, 'up': t, 'down': 1 - t}[shape]
            self.cc(beat + dur * t, 11, lo + (hi - lo) * k)


@dataclass
class Section:
    song: 'Song'
    name: str
    start: int  # bar index
    bars: list  # per bar: [(offset_in_bar, dur, Chord)]

    @property
    def beat0(self) -> float:
        return self.start * self.song.bar

    @property
    def n(self) -> int:
        return len(self.bars)

    @property
    def beats(self) -> float:
        return self.n * self.song.bar

    def bar_beat(self, i: int) -> float:
        return (self.start + i) * self.song.bar

    def spans(self):
        """(absolute beat, duration, chord) for every chord in the section."""
        for i, bar in enumerate(self.bars):
            for off, dur, ch in bar:
                yield self.bar_beat(i) + off, dur, ch


class Song:
    def __init__(self, slug: str, title: str, bpm: float, bar: int = 4, lufs: float = -17.5,
                 reverb: dict | None = None, grit: float = 0.3):
        self.slug, self.title, self.bar = slug, title, bar
        self.tempos = [(0.0, float(bpm))]
        self.tracks: list[Track] = []
        self.sections: list[Section] = []
        self.nbars = 0
        self.lufs = lufs
        self.reverb = reverb or {'rt': 2.6, 'wet': 0.28}
        self.grit = grit  # tape saturation amount in mastering
        self.warnings: list[str] = []
        self.loop: tuple | None = None  # (start_beat, end_beat) for pieces that loop seamlessly in game
        self.dyn: dict[str, float] = {}  # section name -> level in dB: the fader ride that shapes the piece

    # structure ------------------------------------------------------------------------------------
    def track(self, name: str, program: str, role: str, **kw) -> Track:
        bank, prog = (int(x) for x in program.split('-'))
        t = Track(name, bank, prog, role, **kw)
        self.tracks.append(t)
        return t

    def section(self, name: str, chart: str) -> Section:
        """chart: 'Dm | Bb | Gm A | ...'. Chords inside one bar split it evenly, or give beats: 'Gm:3 A:1'."""
        bars = []
        for cell in [c.strip() for c in chart.split('|')]:
            syms = cell.split()
            if not syms:
                raise ValueError(f'{self.slug}/{name}: empty bar in chart')
            if all(':' in s for s in syms):
                parts = [(s.split(':')[0], float(s.split(':')[1])) for s in syms]
            else:
                parts = [(s, self.bar / len(syms)) for s in syms]
            if abs(sum(d for _, d in parts) - self.bar) > 1e-6:
                raise ValueError(f'{self.slug}/{name}: chord bar {cell!r} does not fill {self.bar} beats')
            off, row = 0.0, []
            for s, d in parts:
                row.append((off, d, chord(s)))
                off += d
            bars.append(row)
        sec = Section(self, name, self.nbars, bars)
        self.sections.append(sec)
        self.nbars += len(bars)
        return sec

    def dynamics(self, **levels: float) -> None:
        """Level per section in dB (0 = the climax). Rises crescendo through the bar before the section,
        drops happen over the new section's first beat."""
        names = {sec.name for sec in self.sections}
        for k in levels:
            if k not in names:
                raise ValueError(f'{self.slug}: no section {k!r} for dynamics')
        self.dyn = levels

    def gain_points(self) -> list:
        """(beat, dB) breakpoints of the dynamics map."""
        pts, prev = [], None
        for sec in self.sections:
            v = self.dyn.get(sec.name, 0.0)
            if prev is None:
                pts.append((0.0, v))
            elif v > prev:
                pts += [(sec.beat0 - self.bar, prev), (sec.beat0, v)]
            elif v < prev:
                pts += [(sec.beat0, prev), (sec.beat0 + 1, v)]
            prev = v
        pts.append((self.end + 64, prev))
        return pts

    def chord_at(self, beat: float) -> Chord:
        for sec in self.sections:
            for b, d, ch in sec.spans():
                if b - 1e-6 <= beat < b + d - 1e-6:
                    return ch
        return self.sections[-1].bars[-1][-1][2]

    @property
    def end(self) -> float:
        return self.nbars * self.bar

    # tempo ----------------------------------------------------------------------------------------
    def ritard(self, start: float, end: float, bpm_end: float, steps: int = 8) -> None:
        bpm0 = self.bpm_at(start)
        for i in range(steps + 1):
            t = i / steps
            self.tempos.append((start + (end - start) * t, bpm0 + (bpm_end - bpm0) * t))
        self.tempos.sort()

    def bpm_at(self, beat: float) -> float:
        cur = self.tempos[0][1]
        for b, bpm in self.tempos:
            if b <= beat + 1e-9:
                cur = bpm
        return cur

    def seconds(self, beat: float) -> float:
        t, last_b, last_bpm = 0.0, 0.0, self.tempos[0][1]
        for b, bpm in self.tempos[1:]:
            if b >= beat:
                break
            t += (b - last_b) * 60 / last_bpm
            last_b, last_bpm = b, bpm
        return t + (beat - last_b) * 60 / last_bpm


# ------------------------------------------------------------------------------------------------ melody

def melody(t: Track, sec: Section, text: str, vel: int = 88, transpose: int = 0, legato: float = 0.98,
           bar_offset: int = 0, audit: bool = True, phrase_arc: bool = True) -> list[Note]:
    """Hand-written line: 'D4:1.5 E4:0.5 F4:1 A4:1 | Bb4:3 r:1 | ...'. Each bar must add up exactly."""
    song = sec.song
    out = []
    bars = [b.strip() for b in text.strip().strip('|').split('|')]
    for i, bar in enumerate(bars):
        beat = sec.bar_beat(bar_offset + i)
        total = 0.0
        for tok in bar.split():
            name, d = tok.split(':')
            d = float(d)
            if name != 'r':
                # Shape each 4-bar phrase: lean into the middle, relax at the cadence.
                pos = ((bar_offset + i) % 4 + total / song.bar) / 4
                v = vel + (8 * (1 - (2 * pos - 1) ** 2) - 4 if phrase_arc else 0)
                out.append(t.note(beat + total, d * legato, pitch(name) + transpose, v))
                out[-1].dur_written = d  # type: ignore[attr-defined]
            total += d
        if abs(total - song.bar) > 1e-6:
            raise ValueError(f'{song.slug}/{sec.name}/{t.name}: bar {bar_offset + i + 1} has {total} beats, not {song.bar}: {bar!r}')
    if bar_offset + len(bars) > sec.n:
        raise ValueError(f'{song.slug}/{sec.name}/{t.name}: melody runs past the section')
    if audit:
        audit_melody(t, sec, out)
    return out


def strong_beats(bar: int) -> tuple:
    return {4: (0, 2), 3: (0,), 6: (0, 3), 2: (0,)}.get(bar, (0,))


def audit_melody(t: Track, sec: Section, notes: list) -> None:
    """Long notes on strong beats must be chord tones."""
    song = sec.song
    for n in notes:
        written = getattr(n, 'dur_written', n.dur)
        in_bar = (n.beat - sec.beat0) % song.bar
        if written < 1.5 or not any(abs(in_bar - s) < 1e-6 for s in strong_beats(song.bar)):
            continue
        ch = song.chord_at(n.beat)
        if n.pitch % 12 not in ch.pcs:
            bar_no = int((n.beat - sec.beat0) // song.bar) + 1
            song.warnings.append(f'{song.slug}/{sec.name}/{t.name} bar {bar_no}: {name_of(n.pitch)} is not in {ch.sym}')


def harmony_below(t: Track, src: list, scale: str, song: 'Song', vel_scale: float = 0.8) -> list[Note]:
    """Harmony a diatonic third under the melody; a sixth under long notes where the third isn't a chord tone."""
    root, mode = scale.split()
    steps = {'minor': (0, 2, 3, 5, 7, 8, 10), 'major': (0, 2, 4, 5, 7, 9, 11), 'phrygian': (0, 1, 3, 5, 7, 8, 10),
             'harmonic': (0, 2, 3, 5, 7, 8, 11)}[mode]
    pcs = [(pc_of(root) + s) % 12 for s in steps]

    def down(p: int, k: int) -> int:
        q = p
        for _ in range(k):
            q -= 1
            while q % 12 not in pcs:
                q -= 1
        return q

    out = []
    for n in src:
        written = getattr(n, 'dur_written', n.dur)
        chord_pcs = song.chord_at(n.beat).pcs
        h = n.pitch - 3 if n.pitch % 12 not in pcs else down(n.pitch, 2)
        if written >= 1.5 and h % 12 not in chord_pcs:
            six = down(n.pitch, 5) if n.pitch % 12 in pcs else n.pitch - 8
            if six % 12 in chord_pcs:
                h = six
            else:
                h = next((h - k for k in range(1, 5) if (h - k) % 12 in chord_pcs), h)
        out.append(t.note(n.beat, n.dur, h, n.vel * vel_scale))
    return out


# ------------------------------------------------------------------------------------------------ parts

def _voicings(ch: Chord, low: int, high: int, voices: int):
    tones = ch.tones(low, high)
    want = {(ch.root + i) % 12 for i in ch.ivs}
    for combo in itertools.combinations(tones, voices):
        got = {p % 12 for p in combo}
        # Keep the colour: the third (or the sus/fifth) must be there, and no more doubling than needed.
        if len(got) < min(voices, len(want)):
            continue
        if combo[-1] - combo[0] > 19:
            continue
        yield combo


def pad(t: Track, sec: Section, low: str, high: str, voices: int = 3, vel: int = 62,
        prev: list | None = None, restrike: bool = False) -> list:
    """Sustained chords with smooth voice leading. Notes shared with the previous chord are held, not restruck."""
    lo, hi = pitch(low), pitch(high)
    active: dict[int, Note] = {}
    cur = prev
    for beat, dur, ch in sec.spans():
        cands = list(_voicings(ch, lo, hi, voices)) or [tuple(ch.tones(lo, hi)[:voices])]
        if cur:
            best = min(cands, key=lambda c: sum(abs(a - b) for a, b in zip(sorted(c), sorted(cur))))
        else:
            mid = (lo + hi) / 2
            best = min(cands, key=lambda c: abs(sum(c) / len(c) - mid))
        for p in list(active):
            if p not in best or restrike:
                active.pop(p)
        for p in best:
            if p in active:
                active[p].dur += dur
            else:
                active[p] = t.note(beat, dur, p, vel)
        cur = list(best)
    return cur or []


def bass(t: Track, sec: Section, octave: int = 2, rhythm: list | None = None, vel: int = 84,
         tie: bool = True, fifth: bool = False) -> None:
    """Chord bass notes. rhythm=None holds each chord (tying repeats); else [(offset, dur), ...] per bar."""
    last = None
    for beat, dur, ch in sec.spans():
        p = 12 * (octave + 1) + ch.bass
        if rhythm is None:
            if tie and last is not None and last.pitch == p and abs(last.beat + last.dur - beat) < 1e-6:
                last.dur += dur
            else:
                last = t.note(beat, dur, p, vel)
        else:
            bar_start = beat - ((beat - sec.beat0) % sec.song.bar)
            for off, d in rhythm:
                b = bar_start + off
                if beat - 1e-6 <= b < beat + dur - 1e-6:
                    q = p + (7 if fifth and off % 2 == 1 else 0)
                    t.note(b, d, q, vel + (6 if off == 0 else 0))


def riff(t: Track, sec: Section, steps: list, octave: int = 2, vel: int = 84, accents: tuple = (0,),
         from_bass: bool = True, bars: range | None = None, pedal: str | None = None) -> None:
    """Ostinato: steps = [(dur, semitones above the chord's bass, or None for a rest), ...].
    With pedal='D' the figure stays on that note whatever the chord (a pedal ostinato)."""
    total = sum(d for d, _ in steps)
    rng = bars if bars is not None else range(sec.n)
    for i in rng:
        b0 = sec.bar_beat(i)
        pos = 0.0
        while pos < sec.song.bar - 1e-6:
            for d, iv in steps:
                if pos >= sec.song.bar - 1e-6:
                    break
                if iv is not None:
                    ch = sec.song.chord_at(b0 + pos)
                    base = 12 * (octave + 1) + (pc_of(pedal) if pedal else ch.bass if from_bass else ch.root)
                    acc = any(abs(pos % total - a) < 1e-6 for a in accents)
                    t.note(b0 + pos, d * 0.9, base + iv, vel + (12 if acc else 0))
                pos += d


def arp(t: Track, sec: Section, pattern: list, step: float, low: str, vel: int = 70, span: int = 24,
        bars: range | None = None, rest_last: bool = False) -> None:
    """Arpeggio over chord tones from `low` upward; pattern indexes those tones (wrapping)."""
    lo = pitch(low)
    rng = bars if bars is not None else range(sec.n)
    for i in rng:
        b0 = sec.bar_beat(i)
        n = int(round(sec.song.bar / step))
        for k in range(n):
            if rest_last and k == n - 1:
                continue
            beat = b0 + k * step
            ch = sec.song.chord_at(beat)
            tones = ch.tones(lo, lo + span)
            idx = pattern[k % len(pattern)]
            if idx is None:
                continue
            p = tones[idx % len(tones)] + 12 * (idx // len(tones))
            t.note(beat, step * 1.6, p, vel - (0 if k % 2 == 0 else 8))


def grid(t: Track, sec: Section, rows: dict, vel: tuple = (104, 78, 50), steps_per_beat: int = 4,
         bars: range | None = None, humanize: int = 6) -> None:
    """Drum grid, one bar per string: 'x' accent, 'o' normal, '-' ghost, '.' rest."""
    rng = bars if bars is not None else range(sec.n)
    for i in rng:
        b0 = sec.bar_beat(i)
        for note, row in rows.items():
            p = pitch(note) if isinstance(note, str) else note
            row = row.replace(' ', '')
            if len(row) != sec.song.bar * steps_per_beat:
                raise ValueError(f'{sec.song.slug}/{sec.name}/{t.name}: grid row {row!r} is not one bar')
            for k, c in enumerate(row):
                if c in 'xo-':
                    v = {'x': vel[0], 'o': vel[1], '-': vel[2]}[c] + ((k * 7919 + i * 31) % (2 * humanize + 1)) - humanize
                    t.note(b0 + k / steps_per_beat, 1 / steps_per_beat, p, v)


def roll(t: Track, beat: float, dur: float, p: str | int, v0: float, v1: float, rate: int = 6) -> None:
    """Timpani/drum roll: rate strokes per beat with a velocity ramp."""
    n = max(1, int(dur * rate))
    for k in range(n):
        x = k / max(1, n - 1)
        t.note(beat + k / rate, 1 / rate, p, v0 + (v1 - v0) * x + (3 if k % 2 else -3))


def swell(t: Track, peak_beat: float, song: Song, p: str = 'C4', vel: int = 90, length_beats: float | None = None) -> None:
    """A reverse-cymbal swell that peaks on `peak_beat` (Track should be the GM Reverse Cymbal)."""
    # Measured: the GeneralUser reverse cymbal (played at C4) peaks 1.36 s after note-on.
    lead_s = 1.36
    bpm = song.bpm_at(peak_beat)
    start = peak_beat - lead_s * bpm / 60
    t.note(max(0, start), length_beats or lead_s * bpm / 60, p, vel)


# ------------------------------------------------------------------------------------------------ MIDI

def write_midi(song: Song, t: Track, path: str, ppq: int = 480) -> None:
    mid = mido.MidiFile(ticks_per_beat=ppq)
    trk = mido.MidiTrack()
    mid.tracks.append(trk)
    ch = 9 if t.drum else 0
    ev = []  # (tick, order, msg)
    for b, bpm in song.tempos:
        ev.append((int(round(b * ppq)), 0, mido.MetaMessage('set_tempo', tempo=mido.bpm2tempo(bpm))))
    if not t.drum:
        ev.append((0, 1, mido.Message('control_change', channel=ch, control=0, value=t.bank)))
        ev.append((0, 1, mido.Message('control_change', channel=ch, control=32, value=0)))
    ev.append((0, 2, mido.Message('program_change', channel=ch, program=t.program)))
    ev.append((0, 3, mido.Message('control_change', channel=ch, control=7, value=110)))
    ev.append((0, 3, mido.Message('control_change', channel=ch, control=10, value=t.pan)))
    if not any(c[1] == 11 for c in t.ccs):
        ev.append((0, 3, mido.Message('control_change', channel=ch, control=11, value=120)))
    for b, num, val in t.ccs:
        ev.append((int(round(b * ppq)), 4, mido.Message('control_change', channel=ch, control=num, value=val)))
    last = 0
    for n in t.notes:
        on = int(round(n.beat * ppq))
        off = max(on + 1, int(round((n.beat + n.dur) * ppq)))
        last = max(last, off)
        ev.append((on, 6, mido.Message('note_on', channel=ch, note=n.pitch, velocity=n.vel)))
        ev.append((off, 5, mido.Message('note_off', channel=ch, note=n.pitch, velocity=0)))
    # A harmless event well after the last note, so the renderer keeps going through the release tail.
    ev.append((last + 8 * ppq, 7, mido.Message('control_change', channel=ch, control=110, value=0)))
    ev.sort(key=lambda e: (e[0], e[1]))
    now = 0
    for tick, _, msg in ev:
        trk.append(msg.copy(time=tick - now))
        now = tick
    mid.save(path)
