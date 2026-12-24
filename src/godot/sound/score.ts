import { loadLayer, PIECES, type Piece } from './files';
import { hold, type Mixer } from './mixer';

/**
 * The score. A piece is one loop in layers that all run in step, so they can come and go at any beat:
 *
 *   bed (always), song and song2 (tunes, taking turns while it's quiet), tension, fight, fury
 *
 * Danger decides which are heard. Drums come in hard, on the beat; the rest fades. After a few times round a piece
 * bows out, there's nothing but the reactor for a while, and then another begins.
 */

/** How bad things are: 0 alone, 1 someone's coming, 2 fighting, 3 it's going badly, or it's a big one. */
export type Danger = 0 | 1 | 2 | 3;
export type Place = 'title' | 'drift' | 'deep' | 'hollow' | 'docked';

const MIX: Record<string, readonly [number, number, number, number]> = {
  bed: [1.4, 1.35, 1.1, 0.9],
  tension: [0, 1.45, 1.1, 0.85],
  fight: [0, 0, 1.25, 1.2],
  fury: [0, 0, 0, 1.15],
};
/** Layers that start hard. */
const DRUMS = new Set(['fight', 'fury']);
const FULL = [...Object.keys(MIX)];

/** Which tune each time round has. When the list runs out, the piece is over; the title's never is. */
const TUNES = ['song', '', 'song2', ''], WALTZ = ['song', 'song2', '', 'song', 'song2', ''];

interface Layer {
  src: AudioBufferSourceNode;
  gain: GainNode;
  want: number;
}

/** A piece that's playing. */
export class Score {
  readonly piece: Piece;
  readonly layers = new Map<string, Layer>();
  private readonly t0: number;
  private readonly bar: number;
  private readonly tunes: string[];
  private danger: Danger = 0;
  private pass = -1;
  private struck = -99;
  private fading = false;

  constructor(private readonly mixer: Mixer, readonly slug: string, buffers: Map<string, AudioBuffer>) {
    this.piece = PIECES[slug];
    this.tunes = slug === 'title' ? ['song'] : slug === 'haven' ? WALTZ : TUNES;
    this.bar = (this.piece.beats * 60) / this.piece.bpm;
    this.t0 = mixer.ctx.currentTime + 0.12;
    // Effects with notes in them follow the piece's key: up a tone for E, down a fourth for A.
    mixer.key = 2 ** (({ E: 2, A: -5 }[this.piece.key] ?? 0) / 12);
    for (const [name, buffer] of buffers) this.add(name, buffer);
  }

  /** Another layer joins in, in step with the rest. */
  add(name: string, buffer: AudioBuffer): void {
    const ctx = this.mixer.ctx, { seconds, lead } = this.piece, src = ctx.createBufferSource(), gain = ctx.createGain();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = 0.1;
    src.loopEnd = 0.1 + seconds;
    gain.gain.value = 0;
    src.connect(gain).connect(this.mixer.score);
    const when = Math.max(this.t0, ctx.currentTime + 0.05), at = lead + ((when - this.t0) % seconds);
    src.start(when, at > src.loopEnd ? at - seconds : at);
    this.layers.set(name, { src, gain, want: 0 });
    if (this.pass >= 0) this.plan(ctx.currentTime, this.danger);
  }

  private drop(name: string): void {
    const l = this.layers.get(name);
    if (!l) return;
    this.layers.delete(name);
    l.src.stop();
    l.gain.disconnect();
  }

  private tune(pass: number): string {
    return this.tunes[pass % this.tunes.length];
  }

  /** Called every frame. */
  follow(danger: Danger): void {
    if (this.fading) return;
    // The turn of the loop is noticed a little early, so that what changes there can be planned.
    const now = this.mixer.ctx.currentTime, pass = Math.max(0, Math.floor((now - this.t0 + 0.3) / this.piece.seconds));
    if (danger === this.danger && pass === this.pass) return;
    const before = this.danger;
    this.danger = danger;
    this.pass = pass;
    this.plan(now, before);
  }

  /** It has been through all its tunes, and nothing is going on. */
  get over(): boolean {
    return this.slug !== 'title' && !this.danger && this.pass >= this.tunes.length;
  }

  /**
   * The tune that's needed next and isn't here yet. One that has had its turn is let go first, once it has died away.
   */
  missing(): string | null {
    if (this.pass > 0 && this.mixer.ctx.currentTime < this.t0 + this.pass * this.piece.seconds + 8) return null;
    const last = this.slug !== 'title' && !this.danger && this.pass + 1 >= this.tunes.length;
    const soon = [this.tune(this.pass), last ? '' : this.tune(this.pass + 1)].filter((t) => t);
    for (const t of ['song', 'song2']) if (this.layers.has(t) && !soon.includes(t)) this.drop(t);
    return soon.find((t) => !this.layers.has(t)) ?? null;
  }

  /** The next line of this many bars. */
  private line(now: number, bars: number): number {
    const step = this.bar * bars;
    return this.t0 + Math.ceil((now + 0.06 - this.t0) / step) * step;
  }

  private plan(now: number, before: Danger): void {
    const d = this.danger, into = d >= 2 && before < 2, outOf = d < 2 && before >= 2, start = now < this.t0 + 0.01;
    const t = this.line(now, this.piece.beats === 4 ? 0.5 : 1);
    /** The loop is about to begin: a tune comes in as written, without fading its first notes away. */
    const top = Math.abs(t - this.t0 - this.pass * this.piece.seconds) < 0.01;
    for (const [name, l] of this.layers) {
      const want = MIX[name]?.[d] ?? (name === this.tune(this.pass) && !d ? (this.slug === 'title' ? 1 : 1.3) : 0);
      if (want === l.want) continue;
      const g = l.gain.gain, up = want > l.want;
      hold(g, now);
      if (top && up && !(name in MIX)) g.setTargetAtTime(want, t, 0.08);
      else if (start) g.setTargetAtTime(want, this.t0, DRUMS.has(name) ? 0.01 : 0.9);
      else if (DRUMS.has(name) && up && l.want === 0) {
        g.setValueAtTime(0, t - 0.03);
        g.linearRampToValueAtTime(want, t);
      } else g.setTargetAtTime(want, t, DRUMS.has(name) ? 0.14 : up ? 0.5 : 1.1);
      l.want = want;
    }
    // One big stroke as a fight breaks out, and another as it ends.
    if ((into || outOf) && t - this.struck > 3) {
      this.struck = t;
      this.mixer.play('strike', { when: t, level: outOf ? 1 : 0.7 });
    }
  }

  fade(seconds: number): void {
    this.fading = true;
    const now = this.mixer.ctx.currentTime;
    for (const l of this.layers.values()) {
      hold(l.gain.gain, now);
      l.gain.gain.setTargetAtTime(0, now, seconds / 4);
      l.want = 0;
    }
  }

  stop(): void {
    for (const name of [...this.layers.keys()]) this.drop(name);
  }
}

const POOLS: Record<Place, string[]> = { title: ['title'], drift: ['reach', 'ember'], deep: ['vast', 'ember'], hollow: ['hollow'], docked: ['haven'] };
const OPEN = ['reach', 'ember', 'vast'];
/** Coming here: how fast the old piece goes, and how long the new one waits, s. */
const ENTER: Record<Place, [number, number]> = { title: [1.5, 0.2], drift: [1.5, 1.5], deep: [1.5, 1.5], hollow: [2, 0.5], docked: [1.2, 0.3] };

/** Chooses the pieces, and keeps only what's playing in memory. */
export class Director {
  score: Score | null = null;
  /** The piece that's playing, or on its way. */
  private slug = '';
  private place: Place = 'title';
  /** The last piece out in the open, and whose it was. */
  private last: { slug: string; place: Place } | null = null;
  private ready: Map<string, AudioBuffer> | null = null;
  private wait = 0;
  private leaving: { score: Score; until: number } | null = null;
  private job = 0;
  private busy = false;
  private tuning = false;
  /** Files that didn't come are asked for again after this (ms). */
  private again = 0;
  /** The player asked for this one, so it may play anywhere out in the open. */
  private chosen = false;

  constructor(private readonly mixer: Mixer, private readonly small: boolean) {}

  /** Once a frame. `on`: music can be heard at all. */
  update(dt: number, place: Place, danger: Danger, on: boolean): void {
    const now = this.mixer.ctx.currentTime;
    this.place = place;
    if (this.leaving && now > this.leaving.until) {
      this.leaving.score.stop();
      this.leaving = null;
    }
    if (!on) {
      if (this.slug) this.change('', 0.5, 0);
      return;
    }
    const pool = POOLS[place], open = pool.length > 1;
    if (!this.slug) this.change(this.pick(), 0, 0);
    else if (!pool.includes(this.slug) && !(open && this.chosen) && !(danger >= 2 && this.score)) {
      const [fade, wait] = ENTER[place];
      this.change(this.pick(), open && OPEN.includes(this.slug) ? 4 : fade, wait); // crossing into the Deep, or back
    }
    if (!this.score && !this.ready && !this.busy && !this.leaving && performance.now() > this.again) void this.load();
    this.wait -= dt;
    if (this.ready && (this.wait <= 0 || danger)) {
      this.score = new Score(this.mixer, this.slug, this.ready);
      this.ready = null;
    }
    if (!this.score) return;
    this.score.follow(danger);
    if (this.score.over) this.change(this.pick(), 3, 22 + Math.random() * 20);
    else if (!this.tuning) void this.nextTune(this.score);
  }

  /** A place's own piece comes first, then never the same one twice in a row. */
  private pick(): string {
    const pool = POOLS[this.place], others = pool.filter((p) => p !== this.last?.slug);
    return pool.length > 1 && this.last?.place === this.place ? others[Math.floor(Math.random() * others.length)] : pool[0];
  }

  private change(slug: string, fade: number, wait: number): void {
    this.job++;
    this.busy = this.chosen = false;
    this.slug = slug;
    if (OPEN.includes(slug)) this.last = { slug, place: this.place };
    this.ready = null;
    this.wait = wait;
    if (!this.score) return;
    this.leaving?.score.stop();
    this.score.fade(fade);
    this.leaving = { score: this.score, until: this.mixer.ctx.currentTime + fade * 1.3 };
    this.score = null;
  }

  private async load(): Promise<void> {
    const job = ++this.job, slug = this.slug;
    this.busy = true;
    try {
      const names = PIECES[slug].layers.filter((l) => l !== 'song2' && (l === 'song' || FULL.includes(l)));
      const got = await Promise.all(names.map(async (n): Promise<[string, AudioBuffer]> => [n, await loadLayer(slug, n, this.small)]));
      if (job === this.job) this.ready = new Map(got);
    } catch (e) {
      console.warn('No music:', e);
      this.again = performance.now() + 20000;
    }
    if (job === this.job) this.busy = false;
  }

  private async nextTune(score: Score): Promise<void> {
    const name = score.missing();
    if (!name) return;
    this.tuning = true;
    try {
      const buffer = await loadLayer(score.slug, name, this.small);
      if (score === this.score) score.add(name, buffer);
    } catch {
      await new Promise((r) => setTimeout(r, 20000));
    } finally {
      this.tuning = false;
    }
  }

  /** The title of what's playing, or null between pieces. */
  get playing(): string | null {
    return this.score?.piece.title ?? null;
  }

  /** On to another piece. */
  skip(): void {
    const others = OPEN.filter((p) => p !== this.slug);
    this.change(others[Math.floor(Math.random() * others.length)], 0.8, 0.2);
    this.chosen = true;
  }

  debug(): Record<string, unknown> {
    return {
      piece: this.slug, place: this.place, wait: Math.round(this.wait * 10) / 10, loading: this.busy,
      layers: this.score && Object.fromEntries([...this.score.layers].map(([k, l]) => [k, Math.round(l.gain.gain.value * 100) / 100])),
    };
  }
}
