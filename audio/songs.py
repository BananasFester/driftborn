"""
Driftborn's score: six pieces, written by hand. Dark, gritty sci-fi: low strings, horns and low brass, choir,
taiko and timpani, distorted guitar for grit, celesta and music box for the cold and the eerie.

Each function returns a Song. Melodies use `NOTE:beats` with `|` bar lines (see compose.melody); every bar is
checked to add up, and long notes on strong beats are checked against the chord chart.
"""
from __future__ import annotations

from compose import (Song, Section, Track, arp, bass, grid, harmony_below, melody, pad, pitch, riff, roll,
                     swell)  # noqa: F401


# ------------------------------------------------------------------------------------------------ shared bits

def arcs(t: Track, sec: Section, lo: int = 72, hi: int = 118, bars: int = 4) -> None:
    """Expression swell over every `bars`-bar phrase."""
    for i in range(0, sec.n, bars):
        t.expression(sec.bar_beat(i), min(bars, sec.n - i) * sec.song.bar, lo, hi, 'arc')


def bed(song: Song, level: float = 0.0) -> None:
    """A faint, moving wind/static bed under the whole piece (recorded 'Howling Winds' sample)."""
    t = song.track('static', '11-122', 'fx', send=0.1, level=level)
    beat, step = 0.0, 8 * song.bar
    i = 0
    while beat < song.end:
        t.note(beat, step + song.bar, ['C4', 'B3', 'D4', 'A#3'][i % 4], 70)
        beat += step
        i += 1
    t.expression(0, 2 * song.bar, 30, 110, 'up')
    t.expression(song.end - 2 * song.bar, 2 * song.bar, 110, 20, 'down')


def power(t: Track, sec: Section, hits: list, octave: int = 2, vel: int = 96, bars: range | None = None) -> None:
    """Distorted-guitar power chords (root, fifth, octave) at [(offset, dur), ...] in each bar."""
    for i in bars if bars is not None else range(sec.n):
        for off, d in hits:
            b = sec.bar_beat(i) + off
            ch = sec.song.chord_at(b)
            r = 12 * (octave + 1) + ch.root
            for k, iv in enumerate((0, 7, 12)):
                t.note(b, d, r + iv, vel - 4 * k)


def stabs(t: Track, sec: Section, hits: dict, low: str, voices: int = 4, vel: int = 100, dur: float = 0.5) -> None:
    """Brass chord stabs: hits = {bar_index: [beat offsets]}."""
    lo = pitch(low)
    for i, offs in hits.items():
        for off in offs:
            b = sec.bar_beat(i) + off
            tones = sec.song.chord_at(b).tones(lo, lo + 19)[:voices]
            for p in tones:
                t.note(b, dur, p, vel)


def toll(t: Track, sec: Section, bars: list, p: str, vel: int = 70, dur: float = 4.0) -> None:
    for i in bars:
        t.note(sec.bar_beat(i), dur, p, vel)


def tp(song: Song, beat: float) -> int:
    """Timpani note for the chord at `beat`, kept inside the drums' real range (D2 to C#3)."""
    p = 36 + song.chord_at(beat).root
    return p + 12 if p < 38 else p


def ritard_end(song: Song, bars: int, bpm_end: float) -> None:
    song.ritard(song.end - bars * song.bar, song.end, bpm_end)


# ------------------------------------------------------------------------------------------------ 1. title

def title() -> Song:
    s = Song('title', 'Driftborn', 66, 4, lufs=-17.5, reverb={'rt': 3.0, 'wet': 0.30}, grit=0.35)
    intro = s.section('intro', 'Dm | Bb/D | Dm | A/D')
    a1 = s.section('a1', 'Dm | Bb | Gm | A | Dm | F | Gm A | Dm')
    a2 = s.section('a2', 'Dm | Bb | Gm | A | Dm | F | Gm A | Dm')
    b = s.section('b', 'Bb | C | Dm | Dm/C | Bb | Gm | Asus4 | A')
    a3 = s.section('a3', 'Dm | Bb | Gm | A | Dm | F | Gm A | Dm')
    out = s.section('outro', 'Dm | Bb/D | Gm/D | Dm')

    theme_a = ('D4:1.5 E4:0.5 F4:1 A4:1 | Bb4:3 A4:0.5 F4:0.5 | G4:1.5 A4:0.5 Bb4:1 D5:1 | C#5:2 A4:2 | '
               'D4:1.5 E4:0.5 F4:1 A4:1 | C5:3 Bb4:0.5 A4:0.5 | G4:1 Bb4:1 A4:1 E4:1 | D4:4')
    theme_b = ('F4:1 Bb4:1 D5:2 | E5:1.5 D5:0.5 C5:2 | D5:1 F5:1 A5:2 | F5:1.5 E5:0.5 D5:1 C5:1 | '
               'D5:3 Bb4:1 | Bb4:1.5 A4:0.5 G4:1 Bb4:1 | A4:2 D5:2 | C#5:4')

    horn = s.track('horn', '1-60', 'lead', pan=56, send=0.45)
    cello = s.track('cellos', '0-42', 'counter', pan=80, send=0.35)
    viola = s.track('violas', '0-41', 'counter', pan=74, send=0.35, level=-2)
    brass = s.track('brass', '0-61', 'lead', pan=70, send=0.4)
    horns = s.track('horns', '0-60', 'counter', pan=50, send=0.45)
    trumpet = s.track('trumpets', '0-56', 'lead', pan=60, send=0.4, level=-1)
    strings_hi = s.track('violins', '0-48', 'counter', pan=46, send=0.4, level=-3)
    celesta = s.track('celesta', '0-8', 'lead', pan=84, send=0.55, level=-3)
    strings = s.track('strings', '0-49', 'pad', pan=58, send=0.4)
    choir = s.track('choir', '0-53', 'pad', pan=66, send=0.5, level=-1)
    aahs = s.track('choir_aahs', '0-52', 'pad', pan=62, send=0.5, level=1)
    harp = s.track('harp', '0-46', 'arp', pan=36, send=0.45, level=-3)
    pizz = s.track('pizzicato', '0-45', 'arp', pan=70, send=0.3, level=-2)
    fast = s.track('string_ostinato', '0-48', 'arp', pan=40, send=0.3, level=-1)
    contra = s.track('basses', '0-43', 'bass', pan=64, send=0.25)
    low_brass = s.track('low_brass', '0-57', 'bass', pan=72, send=0.3, level=-2)
    guitar = s.track('guitar', '0-30', 'pad', pan=30, send=0.2, level=-1)
    guitar2 = s.track('guitar2', '0-30', 'pad', pan=98, send=0.2, level=-1)
    taiko = s.track('taiko', '0-116', 'drums', pan=64, send=0.35)
    timp = s.track('timpani', '0-47', 'drums', pan=64, send=0.4, level=-2)
    kit = s.track('orch_kit', '0-48', 'perc', drum=True, send=0.45)
    rev = s.track('reverse_cymbal', '0-119', 'fx', send=0.6, level=6)

    # Intro: one low hit, then a D pedal with shifting harmony above and distant drums.
    taiko.note(0, 2, 'C2', 112)
    timp.note(0, 4, 'D2', 108)
    kit.note(0, 4, 57, 92)
    for p in ('D2', 'A2', 'D3'):
        low_brass.note(0, 3, p, 92)
    low_brass.expression(0, 4, 120, 30, 'down')
    bass(contra, intro, octave=1, vel=70)
    pad(strings, intro, 'D3', 'A4', 3, vel=48)
    strings.expression(0, intro.beats, 40, 100, 'up')
    pad(choir, intro, 'A3', 'D5', 3, vel=46)
    for i, offs in ((2, [0]), (3, [0, 2.5, 3])):
        for o in offs:
            taiko.note(intro.bar_beat(i) + o, 1, 'C2', 64 + 10 * o)
    swell(rev, a1.beat0, s)

    # A1: the lone horn over strings, harp turning slowly.
    melody(horn, a1, theme_a, vel=82)
    arcs(horn, a1, 80, 120)
    prev = pad(strings, a1, 'D3', 'D5', 3, vel=56)
    arcs(strings, a1, 60, 105)
    pad(choir, a1, 'A3', 'D5', 3, vel=44)
    bass(contra, a1, octave=2, vel=72)
    arp(harp, a1, [0, 1, 2, 3, 4, 3, 2, 1], 0.5, 'D3', vel=56)
    for i in range(a1.n):
        taiko.note(a1.bar_beat(i), 1, 'C2', 66 if i % 4 else 76)

    # A2: cellos take the theme with the horn, violas in harmony; a heartbeat in the drums.
    line = melody(cello, a2, theme_a, vel=86, transpose=-12)
    melody(horn, a2, theme_a, vel=80, audit=False)
    harmony_below(viola, line, 'D minor', s, vel_scale=0.82)
    arcs(cello, a2, 78, 122)
    pad(strings, a2, 'D3', 'D5', 3, vel=60, prev=prev)
    pad(choir, a2, 'A3', 'F5', 3, vel=50)
    bass(contra, a2, octave=2, vel=78)
    riff(pizz, a2, [(0.5, 0), (0.5, 7), (0.5, 12), (0.5, 7)], octave=2, vel=70)
    grid(taiko, a2, {'C2': 'x.......o.......', 'G2': '............o...'}, vel=(92, 74, 56))
    for i in range(a2.n):
        timp.note(a2.bar_beat(i), 2, tp(s, a2.bar_beat(i)), 78)
    roll(timp, a2.bar_beat(7) + 2, 2, 'A2', 60, 110)
    swell(rev, b.beat0, s)

    # B: rising brass and choir, grit from distorted guitar, drums driving.
    tb = melody(brass, b, theme_b, vel=100)
    harmony_below(horns, tb, 'D minor', s, vel_scale=0.85)
    arcs(brass, b, 90, 125)
    arcs(horns, b, 80, 118)
    pad(aahs, b, 'A3', 'A5', 4, vel=72)
    arcs(aahs, b, 70, 120, 8)
    arp(fast, b, [0, 2, 1, 3, 2, 4, 3, 1], 0.5, 'D4', vel=70)
    bass(low_brass, b, octave=2, vel=86)
    bass(contra, b, octave=1, vel=86)
    power(guitar, b, [(0, 3.5)], octave=2, vel=84)
    power(guitar2, b, [(0, 3.5)], octave=2, vel=80)
    grid(taiko, b, {'C2': 'x.....o.x.....o.', 'G2': '....o.......o.o.'}, vel=(104, 84, 60))
    grid(kit, b, {35: 'x...............'}, vel=(96, 80, 60))
    kit.note(b.bar_beat(0), 4, 57, 100)
    for i in range(b.n):
        timp.note(b.bar_beat(i), 1, tp(s, b.bar_beat(i)), 92)
    roll(timp, b.bar_beat(7), 4, 'A2', 70, 124)
    swell(rev, a3.beat0, s, vel=110)

    # A3: the theme at full strength.
    melody(trumpet, a3, theme_a, vel=104)
    melody(horns, a3, theme_a, vel=96, audit=False)
    melody(strings_hi, a3, theme_a, vel=88, transpose=12, audit=False)
    arcs(trumpet, a3, 95, 127)
    pad(aahs, a3, 'A3', 'A5', 4, vel=80)
    pad(strings, a3, 'D3', 'D5', 4, vel=70)
    arp(fast, a3, [0, 2, 1, 3, 2, 4, 3, 1], 0.5, 'D4', vel=74)
    bass(low_brass, a3, octave=2, vel=92)
    bass(contra, a3, octave=1, vel=92)
    power(guitar, a3, [(0, 1.75), (2, 1.75)], octave=2, vel=88)
    power(guitar2, a3, [(0, 1.75), (2, 1.75)], octave=2, vel=84)
    grid(taiko, a3, {'C2': 'x.o...o.x.o...o.', 'G2': '....x.......x.oo'}, vel=(110, 88, 64))
    grid(kit, a3, {35: 'x.......x.......'}, vel=(104, 86, 60))
    kit.note(a3.bar_beat(0), 4, 57, 110)
    kit.note(a3.bar_beat(4), 4, 57, 96)
    roll(timp, a3.bar_beat(3) + 2, 2, 'A2', 80, 118)
    roll(timp, a3.bar_beat(7), 2, 'D3', 90, 120)
    timp.note(a3.bar_beat(7) + 2, 2, 'D2', 120)

    # Outro: the opening phrase once more, alone, high and cold.
    melody(celesta, out, 'D5:1.5 E5:0.5 F5:1 A5:1 | Bb5:3 A5:0.5 F5:0.5 | G5:1.5 A5:0.5 Bb5:1 G5:1 | D5:4', vel=70)
    bass(contra, out, octave=1, vel=64)
    pad(choir, out, 'A3', 'D5', 3, vel=42)
    choir.expression(out.beat0, out.beats, 100, 20, 'down')
    contra.expression(out.beat0, out.beats, 110, 30, 'down')
    taiko.note(out.bar_beat(0), 2, 'C2', 70)
    ritard_end(s, 2, 54)
    bed(s, level=-4)
    s.dynamics(intro=-6, a1=-6, a2=-4.5, b=-2.5, a3=0, outro=-7)
    return s


# ------------------------------------------------------------------------------------------------ 2. drift

def drift() -> Song:
    s = Song('drift', 'Graveyard Drift', 72, 4, lufs=-19, reverb={'rt': 3.4, 'wet': 0.34}, grit=0.25)
    intro = s.section('intro', 'Am | Bb/A | Am | Bb/A')
    a1 = s.section('a1', 'Am | Bb/A | Am | Gm/A | F/A | Bb/A | Am | Am')
    a2 = s.section('a2', 'Am | Bb/A | Am | Gm/A | F/A | Bb/A | Am | Am')
    b = s.section('b', 'F | G | Am | Em | F | G | Esus4 | E')
    a3 = s.section('a3', 'Am | Bb/A | Am | Gm/A')
    out = s.section('outro', 'Am | Bb/A | Am | Am')

    theme_a = 'E5:2 A4:2 | F5:3 E5:1 | C5:2 B4:1 A4:1 | Bb4:3 r:1 | A4:1 C5:1 F5:2 | D5:2 F5:1 E5:1 | E5:3 D5:0.5 C5:0.5 | A4:4'
    theme_b = 'A4:2 C5:2 | B4:3 D5:1 | C5:2 E5:2 | B4:4 | A4:1.5 G4:0.5 F4:1 A4:1 | G4:2 B4:1 D5:1 | A4:4 | G#4:4'

    piano = s.track('piano', '0-0', 'lead', pan=58, send=0.55)
    piano_lo = s.track('piano_arp', '0-0', 'arp', pan=52, send=0.5, level=-3)
    celesta = s.track('celesta', '0-8', 'lead', pan=80, send=0.6, level=-2)
    cello = s.track('cellos', '0-42', 'lead', pan=76, send=0.4)
    glass = s.track('bowed_glass', '0-92', 'pad', pan=40, send=0.6, level=-4)
    strings = s.track('strings', '0-49', 'pad', pan=58, send=0.45)
    choir = s.track('choir', '0-53', 'pad', pan=70, send=0.55, level=-2)
    harp = s.track('harp', '0-46', 'arp', pan=34, send=0.5, level=-2)
    pizz = s.track('pizzicato', '0-45', 'arp', pan=66, send=0.35, level=-4)
    contra = s.track('basses', '0-43', 'bass', pan=64, send=0.3)
    timp = s.track('timpani', '0-47', 'drums', pan=64, send=0.5, level=-6)
    taiko = s.track('taiko', '0-116', 'drums', pan=64, send=0.5, level=-6)
    rev = s.track('reverse_cymbal', '0-119', 'fx', send=0.7, level=4)

    pad(glass, intro, 'A3', 'E5', 3, vel=60)
    glass.expression(0, intro.beats, 20, 100, 'up')
    bass(contra, intro, octave=1, vel=66)
    pad(choir, intro, 'A3', 'E5', 3, vel=40)
    swell(rev, a1.beat0, s, vel=80)

    melody(piano, a1, theme_a, vel=70, legato=1.0)
    prev = pad(strings, a1, 'C3', 'A4', 3, vel=50)
    arcs(strings, a1, 55, 100)
    bass(contra, a1, octave=1, vel=66)
    pad(choir, a1, 'A3', 'E5', 3, vel=40)
    for i in (0, 4):
        timp.note(a1.bar_beat(i), 4, 'A2', 64)

    melody(celesta, a2, theme_a, vel=66, transpose=12)
    arp(piano_lo, a2, [0, 2, 1, 3], 1.0, 'A3', vel=52)
    pad(strings, a2, 'C3', 'A4', 3, vel=54, prev=prev)
    arcs(strings, a2, 60, 105)
    bass(contra, a2, octave=1, vel=70)
    riff(pizz, a2, [(1, 0), (1, None), (1, 0), (1, None)], octave=2, vel=64)
    pad(glass, a2, 'A4', 'E6', 3, vel=44)
    for i in (0, 4):
        taiko.note(a2.bar_beat(i), 2, 'A1', 60)
    swell(rev, b.beat0, s, vel=84)

    melody(cello, b, theme_b, vel=84, transpose=-12)
    arcs(cello, b, 75, 122)
    pad(strings, b, 'E4', 'C6', 3, vel=56)
    arcs(strings, b, 60, 112)
    arp(harp, b, [0, 1, 2, 3, 4, 3, 2, 1], 0.5, 'A3', vel=58)
    bass(contra, b, octave=2, vel=74)
    pad(choir, b, 'A3', 'E5', 3, vel=52)
    arcs(choir, b, 50, 110, 8)
    for i in range(b.n):
        taiko.note(b.bar_beat(i), 2, 'A1', 58 + 2 * i)
    roll(timp, b.bar_beat(7), 4, 'E2', 50, 90)

    melody(piano, a3, 'E5:2 A4:2 | F5:3 E5:1 | C5:2 B4:1 A4:1 | Bb4:3 r:1', vel=66, legato=1.0)
    pad(strings, a3, 'C3', 'A4', 3, vel=48)
    bass(contra, a3, octave=1, vel=62)

    melody(celesta, out, 'E6:2 A5:2 | F6:3 r:1 | E6:4 | r:4', vel=54)
    pad(glass, out, 'A3', 'E5', 3, vel=56)
    glass.expression(out.beat0, out.beats, 100, 10, 'down')
    bass(contra, out, octave=1, vel=60)
    contra.expression(out.beat0, out.beats, 100, 20, 'down')
    ritard_end(s, 2, 60)
    bed(s, level=-2)
    s.dynamics(intro=-7, a1=-5, a2=-3.5, b=0, a3=-4, outro=-7)
    return s


# ------------------------------------------------------------------------------------------------ 3. cold iron

def iron() -> Song:
    s = Song('iron', 'Cold Iron', 84, 4, lufs=-18.5, reverb={'rt': 2.6, 'wet': 0.28}, grit=0.3)
    intro = s.section('intro', 'Em | C | Am | B')
    a1 = s.section('a1', 'Em | C | Am | B | Em | C | F | B')
    a2 = s.section('a2', 'Em | C | Am | B | Em | C | F | B')
    b = s.section('b', 'Am | Em | F | C | Am | Em | F | B')
    a3 = s.section('a3', 'Em | C | Am | B | Em | C | F | B')
    out = s.section('outro', 'Em | C | Am | Em')

    theme_a = 'E3:1 G3:1 B3:2 | C4:3 B3:1 | A3:2 C4:1 E4:1 | D#4:3 r:1 | E4:2 B3:2 | G3:1.5 A3:0.5 C4:2 | A3:2 F3:2 | F#3:2 B3:2'
    theme_b = 'E4:2 A4:2 | G4:3 F#4:1 | A4:2 C5:2 | G4:4 | E4:1 A4:1 C5:2 | B4:3 A4:1 | A4:2 F4:2 | F#4:4'

    cello = s.track('cellos', '0-42', 'lead', pan=76, send=0.35)
    viola = s.track('violas', '0-41', 'counter', pan=70, send=0.35)
    horn = s.track('horns', '0-60', 'lead', pan=54, send=0.45)
    trem = s.track('tremolo', '0-44', 'pad', pan=44, send=0.45, level=-2)
    strings = s.track('strings', '0-49', 'pad', pan=58, send=0.4)
    pizz = s.track('pizzicato', '0-45', 'arp', pan=66, send=0.3)
    harp = s.track('harp', '0-46', 'arp', pan=36, send=0.35, level=-4)
    choir = s.track('choir', '0-53', 'pad', pan=64, send=0.5, level=-2)
    contra = s.track('basses', '0-43', 'bass', pan=64, send=0.25)
    toms = s.track('toms', '0-117', 'drums', pan=60, send=0.35, level=-3)
    timp = s.track('timpani', '0-47', 'drums', pan=64, send=0.45, level=-3)
    taiko = s.track('taiko', '0-116', 'drums', pan=64, send=0.4, level=-3)
    rev = s.track('reverse_cymbal', '0-119', 'fx', send=0.6, level=4)

    osti = [0, 1, 2, 1, 0, 1, 2, 3]
    tom_row = {'C3': 'x.....o.........', 'G2': '........o.....o.'}

    arp(pizz, intro, osti, 0.5, 'E3', vel=70)
    bass(contra, intro, octave=1, vel=70)
    contra.expression(0, intro.beats, 50, 110, 'up')
    grid(toms, intro, tom_row, vel=(84, 66, 50), bars=range(2, 4))

    melody(cello, a1, theme_a, vel=88)
    arcs(cello, a1, 80, 122)
    arp(pizz, a1, osti, 0.5, 'E3', vel=72)
    prev = pad(strings, a1, 'G3', 'E5', 3, vel=50)
    arcs(strings, a1, 50, 100)
    bass(contra, a1, octave=1, vel=74)
    grid(toms, a1, tom_row, vel=(86, 68, 50))

    line = melody(cello, a2, theme_a, vel=90)
    harmony_below(viola, line, 'E minor', s, vel_scale=0.85)
    arcs(cello, a2, 82, 124)
    arp(pizz, a2, osti, 0.5, 'E3', vel=74)
    arp(harp, a2, [0, 2, 4, 2], 1.0, 'E3', vel=58)
    pad(trem, a2, 'B4', 'G6', 3, vel=44)
    trem.expression(a2.beat0, a2.beats, 40, 110, 'up')
    pad(strings, a2, 'G3', 'E5', 3, vel=54, prev=prev)
    bass(contra, a2, octave=1, vel=78)
    grid(toms, a2, tom_row, vel=(90, 70, 52))
    roll(timp, a2.bar_beat(7) + 2, 2, 'B2', 60, 105)
    swell(rev, b.beat0, s, vel=92)

    melody(horn, b, theme_b, vel=88)
    arcs(horn, b, 80, 122)
    pad(strings, b, 'A3', 'A5', 4, vel=60)
    arcs(strings, b, 60, 112)
    pad(choir, b, 'A3', 'E5', 3, vel=50)
    arcs(choir, b, 50, 112, 8)
    arp(pizz, b, osti, 0.5, 'A2', vel=70)
    bass(contra, b, octave=1, vel=80)
    for i in range(b.n):
        timp.note(b.bar_beat(i), 2, tp(s, b.bar_beat(i)), 80)
    grid(taiko, b, {'C2': 'x.......o.......'}, vel=(90, 72, 50))
    roll(timp, b.bar_beat(7), 4, 'B2', 70, 118)
    swell(rev, a3.beat0, s, vel=104)

    melody(cello, a3, theme_a, vel=96)
    melody(horn, a3, theme_a, vel=92, transpose=12, audit=False)
    arcs(horn, a3, 90, 126)
    arp(pizz, a3, osti, 0.5, 'E3', vel=78)
    pad(trem, a3, 'B4', 'G6', 3, vel=58)
    pad(strings, a3, 'G3', 'E5', 4, vel=64)
    pad(choir, a3, 'B3', 'G5', 3, vel=56)
    bass(contra, a3, octave=1, vel=86)
    grid(toms, a3, {'C3': 'x.....o...x.....', 'G2': '........o.....oo'}, vel=(96, 76, 54))
    grid(taiko, a3, {'C2': 'x.......x.......'}, vel=(100, 80, 60))
    roll(timp, a3.bar_beat(7), 4, 'B2', 80, 124)

    arp(pizz, out, osti, 0.5, 'E3', vel=66, bars=range(0, 3))
    pizz.expression(out.beat0, out.beats, 110, 30, 'down')
    bass(contra, out, octave=1, vel=64)
    contra.expression(out.beat0, out.beats, 100, 20, 'down')
    cello.note(out.bar_beat(3), 4, 'E3', 70)
    taiko.note(out.bar_beat(3), 2, 'C2', 76)
    ritard_end(s, 2, 70)
    bed(s, level=-3)
    s.dynamics(intro=-6, a1=-4, a2=-2.5, b=-1, a3=0, outro=-6)
    return s


# ------------------------------------------------------------------------------------------------ 4. combat

def combat() -> Song:
    s = Song('combat', 'Reaver Run', 140, 4, lufs=-16.5, reverb={'rt': 1.8, 'wet': 0.2}, grit=0.5)
    intro = s.section('intro', 'Dm | Dm | Dm | Dm')
    a1 = s.section('a1', 'Dm | Dm | Bb | C | Dm | Dm | Eb | C')
    a2 = s.section('a2', 'Dm | Dm | Bb | C | Dm | Dm | Eb | C')
    b1 = s.section('b1', 'Bb | C | Dm | Dm | Bb | C | A | A')
    brk = s.section('break', 'Dm | Dm | Eb | Eb')
    b2 = s.section('b2', 'Bb | C | Dm | Dm | Bb | C | A | A')
    a3 = s.section('a3', 'Dm | Dm | Bb | C | Dm | Dm | Eb | C')
    out = s.section('outro', 'Dm | Dm | Eb | Dm')

    theme_a = ('D3:1.5 D3:0.5 F3:1 A3:1 | D4:2 C4:1 A3:1 | Bb3:1.5 A3:0.5 F3:2 | G3:1.5 A3:0.5 E3:2 | '
               'D3:1.5 D3:0.5 F3:1 A3:1 | F4:2 E4:1 D4:1 | Eb4:1.5 D4:0.5 Bb3:2 | C4:2 E3:2')
    theme_b = ('F4:1 D4:1 F4:1 Bb4:1 | G4:1.5 E4:0.5 C4:2 | A4:2 F4:1 D4:1 | D5:3 C5:1 | '
               'Bb4:2 D5:2 | C5:1.5 Bb4:0.5 G4:2 | A4:2 C#5:2 | E5:4')

    bones = s.track('trombones', '0-57', 'lead', pan=70, send=0.25)
    horns = s.track('horns', '0-60', 'lead', pan=52, send=0.3)
    trumpet = s.track('trumpets', '0-56', 'lead', pan=60, send=0.3, level=-1)
    brass = s.track('brass_stabs', '0-61', 'counter', pan=64, send=0.25)
    choir = s.track('choir', '0-52', 'pad', pan=64, send=0.4)
    osti = s.track('string_ostinato', '0-48', 'arp', pan=44, send=0.2)
    fast = s.track('violins', '0-48', 'arp', pan=34, send=0.25, level=-2)
    low = s.track('low_strings', '0-43', 'bass', pan=64, send=0.15)
    tuba = s.track('tuba', '0-58', 'bass', pan=70, send=0.2, level=-3)
    gtr = s.track('guitar', '0-30', 'pad', pan=24, send=0.15, level=1)
    gtr2 = s.track('guitar2', '0-30', 'pad', pan=104, send=0.15, level=1)
    taiko = s.track('taiko', '0-116', 'drums', pan=64, send=0.3)
    kit = s.track('kit', '0-16', 'drums', drum=True, send=0.2, level=-2)
    timp = s.track('timpani', '0-47', 'drums', pan=64, send=0.3, level=-3)
    rev = s.track('reverse_cymbal', '0-119', 'fx', send=0.5, level=6)

    # D-phrygian ostinato: D D D Eb D D C D.
    phry = [(0.5, 0), (0.5, 0), (0.5, 0), (0.5, 1), (0.5, 0), (0.5, 0), (0.5, -2), (0.5, 0)]
    chug = [(0, 0.4), (0.75, 0.4), (1.5, 0.4), (2.5, 0.4), (3, 0.4), (3.5, 0.4)]
    drums_a = {36: 'x.....x...x.....', 38: '....x.......x...', 42: 'o.o.o.o.o.o.o.o.'}
    taiko_a = {'C2': 'x..o..x.x..o..x.', 'G2': '....o.......o..o'}

    # Intro: drums gather, the ostinato starts underneath.
    grid(taiko, intro, {'C2': 'x.o.x.o.x.o.x.o.'}, vel=(80, 62, 46), bars=range(0, 2))
    grid(taiko, intro, {'C2': 'xooox.o.xooox.oo', 'G2': '....o.......o.o.'}, vel=(100, 78, 56), bars=range(2, 4))
    riff(low, intro, phry, octave=1, vel=82, pedal='D')
    riff(osti, intro, phry, octave=3, vel=70, bars=range(2, 4), pedal='D')
    power(gtr, intro, chug, octave=2, vel=80, bars=range(2, 4))
    swell(rev, a1.beat0, s)
    roll(timp, intro.bar_beat(3), 4, 'D2', 60, 115)

    for sec in (a1, a2, a3):
        riff(osti, sec, phry, octave=3, vel=78, pedal='D')
        riff(low, sec, phry, octave=1, vel=88, pedal='D')
        power(gtr, sec, chug, octave=2, vel=88)
        power(gtr2, sec, [(0, 0.4), (0.75, 0.4), (1.5, 1.9), (3.5, 0.4)], octave=2, vel=84)
        grid(kit, sec, drums_a)
        grid(taiko, sec, taiko_a, vel=(108, 86, 60))
        stabs(brass, sec, {3: [3.5], 7: [3, 3.5]}, 'F3', vel=104, dur=0.4)
        kit.note(sec.beat0, 2, 49, 110)
    melody(bones, a1, theme_a, vel=100)
    arcs(bones, a1, 95, 127)
    melody(bones, a2, theme_a, vel=104)
    melody(horns, a2, theme_a, vel=98, transpose=12, audit=False)
    pad(choir, a2, 'A3', 'A5', 4, vel=78)
    arcs(choir, a2, 70, 120)
    melody(trumpet, a3, theme_a, vel=110, transpose=12)
    melody(horns, a3, theme_a, vel=104, transpose=12, audit=False)
    melody(bones, a3, theme_a, vel=104, audit=False)
    pad(choir, a3, 'A3', 'A5', 4, vel=86)
    arp(fast, a3, [0, 1, 2, 3, 2, 1, 2, 3], 0.25, 'D5', vel=72)
    swell(rev, b1.beat0, s)

    for sec in (b1, b2):
        tb = melody(horns, sec, theme_b, vel=102)
        melody(trumpet, sec, theme_b, vel=100, audit=False)
        harmony_below(bones, tb, 'D harmonic', s, vel_scale=0.9)
        arp(fast, sec, [0, 1, 2, 3, 2, 1, 2, 3], 0.25, 'D4', vel=76)
        bass(tuba, sec, octave=1, rhythm=[(0, 1.5), (1.5, 1), (2.5, 1.5)], vel=92)
        riff(low, sec, [(0.5, 0)] * 8, octave=1, vel=90)
        power(gtr, sec, [(0, 1.9), (2, 1.9)], octave=2, vel=90)
        power(gtr2, sec, [(0, 1.9), (2, 1.9)], octave=2, vel=86)
        grid(kit, sec, {36: 'x...x...x...x...', 38: '....x.......x...', 42: 'x.o.x.o.x.o.x.o.'})
        grid(taiko, sec, {'C2': 'x.oox.oox.oox.oo'}, vel=(110, 84, 60))
        pad(choir, sec, 'A3', 'A5', 4, vel=84)
        for i in range(sec.n):
            timp.note(sec.bar_beat(i), 1, tp(s, sec.bar_beat(i)), 100)
        kit.note(sec.beat0, 2, 49, 112)
    swell(rev, a3.beat0, s, vel=112)

    # Break: the melody drops out; drums, a low pulse and the choir wind the tension up again.
    grid(taiko, brk, {'C2': 'x..x..x.x..x..x.', 'G2': '..........o...o.'}, vel=(108, 86, 60))
    grid(kit, brk, {36: 'x.....x...x.....', 42: 'o.o.o.o.o.o.o.o.'}, vel=(96, 72, 50))
    riff(low, brk, [(0.5, 0)] * 8, octave=1, vel=88)
    riff(osti, brk, phry, octave=3, vel=74, bars=range(2, 4), pedal='D')
    power(gtr, brk, chug, octave=2, vel=80, bars=range(2, 4))
    pad(choir, brk, 'D4', 'A5', 3, vel=70)
    choir.expression(brk.beat0, brk.beats, 70, 120, 'up')
    roll(timp, brk.bar_beat(2), 8, 'D2', 50, 120)
    swell(rev, b2.beat0, s, vel=110)

    # Outro: hits and a last snarl of the ostinato, then the same build the intro ends with, so the loop back
    # to A1 sounds like the first arrival (the piece loops for as long as a fight lasts).
    riff(low, out, phry, octave=1, vel=90, pedal='D')
    riff(osti, out, phry, octave=3, vel=80, bars=range(0, 3), pedal='D')
    stabs(brass, out, {0: [0], 1: [0], 2: [0, 2]}, 'F3', vel=112, dur=0.8)
    power(gtr, out, [(0, 0.8)], octave=2, vel=94, bars=range(0, 3))
    power(gtr, out, chug, octave=2, vel=84, bars=range(3, 4))
    grid(taiko, out, {'C2': 'x.......x.......'}, vel=(112, 90, 60), bars=range(0, 3))
    grid(taiko, out, {'C2': 'xooox.o.xooox.oo', 'G2': '....o.......o.o.'}, vel=(100, 78, 56), bars=range(3, 4))
    roll(timp, out.bar_beat(3), 4, 'D2', 60, 115)
    swell(rev, s.end, s)
    s.loop = (a1.beat0, s.end)
    bed(s, level=-6)
    s.dynamics(intro=-3, a1=-1, a2=0, b1=0, **{'break': -1}, b2=0, a3=0, outro=-1)
    return s


# ------------------------------------------------------------------------------------------------ 5. haven

def haven() -> Song:
    s = Song('haven', 'Haven', 76, 3, lufs=-19, reverb={'rt': 2.2, 'wet': 0.26}, grit=0.15)
    intro = s.section('intro', 'F | Am | Bb | C')
    aq = s.section('a_question', 'F | Am | Bb | F | Dm | Bb | C | C')
    aa = s.section('a_answer', 'F | Am | Bb | Gm | Dm | Bb | C | F')
    b1 = s.section('b1', 'Dm | Bb | F | C | Dm | Bb | Gm | A')
    b2 = s.section('b2', 'Dm | Bb | F | C | Bb | F/A | Gm | C')
    a2 = s.section('a_return', 'F | Am | Bb | Gm | Dm | Bb | C | F')
    out = s.section('outro', 'F | Bb | C | F')

    q = 'C5:2 A4:1 | E5:2 C5:1 | D5:3 | C5:2 F4:1 | A4:2 D5:1 | F5:1.5 E5:0.5 D5:1 | G5:2 F5:1 | E5:3'
    a = 'C5:2 A4:1 | E5:2 C5:1 | D5:2 F5:1 | Bb4:3 | A4:2 D5:1 | F5:2 D5:1 | E5:1.5 D5:0.5 C5:1 | A4:3'
    cb1 = 'D4:2 A3:1 | Bb3:2 F3:1 | A3:2 C4:1 | G3:3 | F3:1 A3:1 D4:1 | D4:2 C4:1 | Bb3:2 A3:1 | A3:3'
    cb2 = 'D4:2 E4:1 | F4:2 D4:1 | C4:3 | E4:2 C4:1 | D4:2 Bb3:1 | A3:2 C4:1 | G3:1.5 A3:0.5 Bb3:1 | C4:3'

    piano = s.track('piano', '0-0', 'lead', pan=58, send=0.4)
    keys = s.track('piano_arp', '0-0', 'arp', pan=50, send=0.4, level=-2)
    cello = s.track('cello', '0-42', 'lead', pan=74, send=0.35)
    violins = s.track('violins', '0-49', 'counter', pan=44, send=0.45, level=-2)
    strings = s.track('strings', '0-49', 'pad', pan=60, send=0.4)
    horn = s.track('horn', '1-60', 'counter', pan=54, send=0.5, level=-3)
    harp = s.track('harp', '0-46', 'arp', pan=34, send=0.45, level=-3)
    contra = s.track('basses', '0-43', 'bass', pan=64, send=0.3, level=-2)

    rolling = [0, 1, 2, 3, 2, 1]
    arp(keys, intro, rolling, 0.5, 'F3', vel=62)
    keys.expression(0, intro.beats, 80, 110, 'up')
    pad(strings, intro, 'F3', 'C5', 3, vel=40)
    strings.expression(0, intro.beats, 40, 90, 'up')

    melody(piano, aq, q, vel=72, legato=1.0)
    melody(piano, aa, a, vel=74, legato=1.0)
    for sec in (aq, aa):
        arp(keys, sec, rolling, 0.5, 'F3', vel=56)
        bass(contra, sec, octave=1, vel=64)
        pad(strings, sec, 'F3', 'C5', 3, vel=44)
        arcs(strings, sec, 50, 95)

    melody(cello, b1, cb1, vel=82)
    melody(cello, b2, cb2, vel=86)
    for sec in (b1, b2):
        arcs(cello, sec, 78, 120)
        arp(harp, sec, rolling, 0.5, 'D3', vel=56)
        pad(strings, sec, 'A3', 'F5', 3, vel=52)
        arcs(strings, sec, 55, 110)
        bass(contra, sec, octave=1, vel=70)
    for i in (0, 4):
        horn.note(b2.bar_beat(i), 6, 12 * 4 + s.chord_at(b2.bar_beat(i)).root, 60)

    melody(piano, a2, a, vel=72, legato=1.0)
    melody(violins, a2, a, vel=66, transpose=12, audit=False)
    arcs(violins, a2, 60, 108)
    arp(harp, a2, rolling, 0.5, 'F3', vel=54)
    pad(strings, a2, 'F3', 'C5', 3, vel=46)
    bass(contra, a2, octave=1, vel=64)

    arp(keys, out, rolling, 0.5, 'F3', vel=54, bars=range(0, 3))
    piano.note(out.bar_beat(3), 3, 'F4', 60)
    piano.note(out.bar_beat(3), 3, 'A4', 56)
    piano.note(out.bar_beat(3), 3, 'C5', 56)
    pad(strings, out, 'F3', 'C5', 3, vel=42)
    strings.expression(out.beat0, out.beats, 90, 20, 'down')
    bass(contra, out, octave=1, vel=58)
    ritard_end(s, 2, 60)
    bed(s, level=-8)
    s.dynamics(intro=-3, a_question=-3, a_answer=-2.5, b1=-1, b2=0, a_return=-1.5, outro=-5)
    return s


# ------------------------------------------------------------------------------------------------ 6. the hollow

def hollow() -> Song:
    s = Song('hollow', 'The Hollow', 54, 4, lufs=-19.5, reverb={'rt': 4.0, 'wet': 0.36}, grit=0.3)
    intro = s.section('intro', 'Em | F/E | Em | F/E')
    a1 = s.section('a1', 'Em | F/E | Em | F/E | Am/E | Bb/E | Em | Em')
    b = s.section('b', 'Am | Bb | Am | E | Am | Bb | F | E')
    a2 = s.section('a2', 'Em | F/E | Em | F/E | Am/E | Bb/E | Em | Em')
    out = s.section('outro', 'Em | F/E | Em | Em')

    lullaby = 'B5:2 G5:1 E5:1 | A5:2 F5:2 | G5:1.5 F#5:0.5 E5:2 | C6:3 r:1 | E5:2 C5:2 | D5:2 F5:2 | E5:1 G5:1 B5:2 | E5:4'
    rise = 'A3:4 | Bb3:4 | C4:4 | B3:4 | C4:2 E4:2 | D4:4 | C4:2 A3:2 | G#3:4'

    box = s.track('music_box', '0-10', 'lead', pan=70, send=0.65)
    celesta = s.track('celesta', '0-8', 'counter', pan=46, send=0.65, level=-3)
    low = s.track('low_strings', '0-49', 'lead', pan=60, send=0.5)
    trem = s.track('tremolo', '0-44', 'pad', pan=50, send=0.55)
    choir = s.track('choir', '0-53', 'pad', pan=66, send=0.6)
    glass = s.track('bowed_glass', '0-92', 'pad', pan=36, send=0.7, level=-4)
    bones = s.track('trombones', '0-57', 'counter', pan=72, send=0.5, level=-4)
    contra = s.track('basses', '0-43', 'bass', pan=64, send=0.35)
    bells = s.track('bells', '0-14', 'perc', pan=40, send=0.7, level=-2)
    taiko = s.track('taiko', '0-116', 'drums', pan=64, send=0.6, level=-6)
    rev = s.track('reverse_cymbal', '0-119', 'fx', send=0.7, level=4)

    bass(contra, intro, octave=1, vel=70)
    pad(trem, intro, 'E4', 'C6', 3, vel=40)
    trem.expression(0, intro.beats, 20, 95, 'up')
    pad(glass, intro, 'B3', 'F5', 3, vel=56)
    for i in (1, 3):
        swell(rev, intro.bar_beat(i) + 2, s, vel=70)
    swell(rev, a1.beat0, s, vel=84)

    melody(box, a1, lullaby, vel=72)
    pad(choir, a1, 'B3', 'G5', 3, vel=46)
    arcs(choir, a1, 40, 100)
    bass(contra, a1, octave=1, vel=72)
    pad(trem, a1, 'E4', 'C6', 3, vel=36)
    toll(bells, a1, [0, 4], 'E3', vel=62, dur=8)

    melody(low, b, rise, vel=80)
    arcs(low, b, 70, 120)
    pad(trem, b, 'A4', 'F6', 3, vel=50)
    trem.expression(b.beat0, b.beats, 40, 118, 'up')
    pad(choir, b, 'A3', 'F5', 3, vel=56)
    arcs(choir, b, 50, 115, 8)
    for i in (1, 5):
        bones.note(b.bar_beat(i), 8, 12 * 3 + s.chord_at(b.bar_beat(i)).root, 64)
        bones.note(b.bar_beat(i), 8, 12 * 3 + s.chord_at(b.bar_beat(i)).root + 7, 58)
    bones.expression(b.beat0, b.beats, 30, 115, 'arc')
    bass(contra, b, octave=1, vel=76)
    for i in range(b.n):
        taiko.note(b.bar_beat(i), 2, 'A1', 54 + 3 * i)
    toll(bells, b, [0, 4], 'A2', vel=60, dur=8)
    swell(rev, a2.beat0, s, vel=96)

    tl = melody(box, a2, lullaby, vel=74)
    harmony_below(celesta, tl, 'E minor', s, vel_scale=0.8)
    pad(glass, a2, 'B3', 'F5', 3, vel=50)
    pad(choir, a2, 'B3', 'G5', 3, vel=52)
    arcs(choir, a2, 45, 105)
    pad(trem, a2, 'E4', 'C6', 3, vel=42)
    bass(contra, a2, octave=1, vel=72)
    toll(bells, a2, [0, 4], 'E3', vel=64, dur=8)

    melody(box, out, 'B5:2 G5:1 E5:1 | A5:2 F5:2 | E5:4 | r:4', vel=60)
    pad(glass, out, 'B3', 'F5', 3, vel=50)
    glass.expression(out.beat0, out.beats, 100, 10, 'down')
    bass(contra, out, octave=1, vel=62)
    contra.expression(out.beat0, out.beats, 100, 20, 'down')
    ritard_end(s, 2, 44)
    bed(s, level=0)
    s.dynamics(intro=-6, a1=-4, b=0, a2=-2, outro=-6)
    return s


ALL = {'title': title, 'drift': drift, 'iron': iron, 'combat': combat, 'haven': haven, 'hollow': hollow}
