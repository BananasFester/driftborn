import type { Vec } from '../../core/vec';

/**
 * The mixing desk.
 *
 * - Every effect is placed: panned, and quieter, duller and more echoing with distance. Far blasts arrive late.
 * - Loops follow what makes them: the reactor, thrusters, the mining laser, other ships, stations, storms.
 * - The score (score.ts) comes in here too, so that a big blast can push it down for a moment.
 *
 * Works on a live context or an offline one: tools/godot/soundcheck.mjs renders a whole scene through it to measure.
 * The clips are made by audio/port_sfx.py, dry and at even loudness; `gain` below is the balance between them.
 */

export interface Clip {
  buffer: AudioBuffer;
  /** Near silence before it begins (the encoder's padding), s. */
  lead: number;
  /** A loop's length, s. The file repeats the start after the end, which hides the padding. */
  period?: number;
}
export type Clips = Map<string, Clip[]>;

interface Effect {
  gain: number;
  /** Shortest time between two, s. */
  gap: number;
  /** Most at once. */
  max: number;
  /** Where to find it, if not under its own name. */
  clip?: string;
  /** Distance at which it's half as loud. */
  far?: number;
  /** How far the music steps back, and for how long (s). */
  duck?: number;
  hold?: number;
  /** The sound takes time to arrive. */
  late?: boolean;
  /** Share sent to the reverb. */
  echo?: number;
  /** Random spread of the pitch. */
  vary?: number;
  /** cabin: inside the ship, so nothing outside muffles it. score: part of the music. */
  bus?: 'cabin' | 'score';
  /** Has notes in it: moved into the key of the piece that's playing. */
  tuned?: boolean;
}

const table = <T extends string>(t: Record<T, Effect>): Record<T, Effect> => t;

export const EFFECTS = table({
  // guns
  blaster: { gain: 0.66, gap: 0.035, max: 5, far: 420 },
  reaver: { gain: 0.8, gap: 0.035, max: 5, far: 460 },
  cannon: { gain: 0.95, gap: 0.05, max: 3, far: 620, duck: 0.85 },
  laser: { gain: 0.8, gap: 0.05, max: 4, far: 480 },
  missile: { gain: 0.8, gap: 0.07, max: 3, far: 620 },
  flak: { gain: 0.85, gap: 0.05, max: 3, far: 560, duck: 0.9 },
  railgun: { gain: 1.05, gap: 0.08, max: 2, far: 950, duck: 0.7, echo: 1.4 },
  pointdef: { gain: 0.8, gap: 0.05, max: 3, far: 380 },
  // hits
  hit: { gain: 0.8, gap: 0.03, max: 5, far: 420 },
  hit_heavy: { gain: 0.95, gap: 0.05, max: 3, far: 600, duck: 0.85 },
  sear: { clip: 'weld', gain: 1.5, gap: 0.24, max: 2, far: 420 },
  shield_hit: { gain: 0.8, gap: 0.03, max: 4, far: 420 },
  shield_down: { gain: 0.9, gap: 1, max: 1, far: 600, duck: 0.7 },
  shield_up: { gain: 0.6, gap: 4, max: 1, vary: 0 },
  bump: { gain: 0.85, gap: 0.15, max: 2, far: 500 },
  rock_hit: { gain: 0.85, gap: 0.04, max: 3, far: 420 },
  // blasts
  blast: { gain: 0.95, gap: 0.04, max: 4, far: 800, duck: 0.8, echo: 1.2 },
  module_break: { gain: 1, gap: 0.06, max: 4, far: 900, duck: 0.65, echo: 1.3 },
  explosion: { gain: 1.15, gap: 0.1, max: 3, far: 1500, duck: 0.4, late: true, echo: 1.6 },
  thunder: { gain: 1, gap: 0.2, max: 3, far: 1200, duck: 0.75, late: true, echo: 1.6 },
  // rocks and wrecks
  rock_crack: { gain: 0.8, gap: 0.09, max: 3, far: 420 },
  rock_break: { gain: 0.95, gap: 0.1, max: 2, far: 700, duck: 0.8, echo: 1.2 },
  wreck_break: { gain: 0.95, gap: 0.1, max: 2, far: 700, duck: 0.8, echo: 1.3 },
  creak: { gain: 0.8, gap: 3, max: 1, far: 500, echo: 1.8, vary: 0.12 },
  // the ship
  pickup: { gain: 0.7, gap: 0.06, max: 3, vary: 0.06 },
  pickup_ore: { gain: 0.7, gap: 0.06, max: 3, vary: 0.06 },
  pickup_crystal: { gain: 0.75, gap: 0.06, max: 3, vary: 0.05 },
  jettison: { gain: 0.9, gap: 0.25, max: 2, far: 600 },
  weld: { gain: 0.75, gap: 0.6, max: 1, vary: 0.1 },
  dock: { gain: 1, gap: 0.5, max: 1, vary: 0, duck: 0.7, bus: 'cabin' },
  undock: { gain: 0.95, gap: 0.5, max: 1, vary: 0, duck: 0.8, bus: 'cabin' },
  launch: { gain: 0.8, gap: 1, max: 1, vary: 0, bus: 'cabin' },
  alarm: { gain: 0.6, gap: 3.5, max: 1, vary: 0, bus: 'cabin' },
  contact: { gain: 0.75, gap: 20, max: 1, far: 3000, vary: 0, duck: 0.7, echo: 1.2, tuned: true },
  // the interface
  click: { gain: 1, gap: 0.04, max: 2, bus: 'cabin' },
  ui_open: { gain: 0.8, gap: 0.1, max: 1, bus: 'cabin' },
  deny: { gain: 0.7, gap: 0.3, max: 1, vary: 0, bus: 'cabin' },
  comm: { gain: 0.9, gap: 0.3, max: 1, vary: 0.02, bus: 'cabin' },
  credits: { gain: 0.8, gap: 0.08, max: 2, bus: 'cabin' },
  build_place: { gain: 0.8, gap: 0.05, max: 2, bus: 'cabin' },
  build_remove: { gain: 0.8, gap: 0.05, max: 2, bus: 'cabin' },
  refit: { gain: 0.85, gap: 0.3, max: 1, duck: 0.8, bus: 'cabin' },
  repair: { gain: 0.8, gap: 0.2, max: 1, bus: 'cabin' },
  // the story
  quest_start: { gain: 0.85, gap: 1, max: 1, vary: 0, duck: 0.4, hold: 2, tuned: true, bus: 'cabin' },
  quest_done: { gain: 0.95, gap: 1, max: 1, vary: 0, duck: 0.3, hold: 2.4, tuned: true, bus: 'cabin' },
  blueprint: { gain: 0.85, gap: 1, max: 1, vary: 0, duck: 0.4, hold: 2, tuned: true, bus: 'cabin' },
  death: { gain: 1, gap: 1, max: 1, vary: 0, duck: 0.2, hold: 3.5, tuned: true, bus: 'cabin' },
  strike: { gain: 1.1, gap: 0.5, max: 2, vary: 0, tuned: true, bus: 'score' },
});
export type EffectName = keyof typeof EFFECTS;

/** What the walls do: open space, the cavern of the Hollow, a hangar. */
export type Room = 'open' | 'cavern' | 'hangar';
const ROOMS: Record<Room, { seconds: number; level: number; early: number; damp: number; cabin: number }> = {
  open: { seconds: 2.4, level: 1, early: 0.25, damp: 0.05, cabin: 0 },
  cavern: { seconds: 4.4, level: 1.5, early: 0.4, damp: 0.03, cabin: 0 },
  hangar: { seconds: 1.2, level: 1, early: 0.7, damp: 0.12, cabin: 0.2 },
};

const VOICES = 26;
const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));

/** Stops automation where it is. */
export function hold(p: AudioParam, now: number): void {
  if (p.cancelAndHoldAtTime) return void p.cancelAndHoldAtTime(now);
  const v = p.value;
  p.cancelScheduledValues(now);
  p.setValueAtTime(v, now);
}

/** Moves a parameter towards a value that changes every frame, skipping changes too small to hear. */
class Follow {
  last: number;

  constructor(private readonly param: AudioParam, private readonly tau = 0.05) {
    this.last = param.value;
  }

  to(v: number, now: number, tau = this.tau): void {
    if (Math.abs(v - this.last) <= 0.015 * Math.max(Math.abs(this.last), Math.abs(v)) + 1e-5) return;
    this.last = v;
    this.param.setTargetAtTime(v, now, tau);
  }
}

interface Voice {
  name: string;
  src: AudioBufferSourceNode;
  out: GainNode;
  loud: number;
  until: number;
}

interface Loop {
  src: AudioBufferSourceNode;
  end: AudioNode;
  gain: Follow;
  rate: Follow;
  tone: Follow;
  pan: Follow | null;
  /** When it was last asked for, by frame and by the clock. */
  tick: number;
  heard: number;
}

/** How a loop should sound right now. */
export interface Tone {
  gain: number;
  rate?: number;
  /** Everything above this many Hz is lost on the way. */
  tone?: number;
  /** Seconds it takes to get there. */
  tau?: number;
  /** Where it comes from, sideways from the listener. */
  dx?: number;
}

export class Mixer {
  clips: Clips = new Map();
  /** Where the listener is. */
  ear: Vec = { x: 0, y: 0 };
  /** What tuned effects are played at, to fit the piece. */
  key = 1;
  voices: Voice[] = [];
  /** The score plays into this; it's muffled and pushed down along with the rest of the music. */
  readonly score: BiquadFilterNode;

  private readonly master: GainNode;
  private readonly meter: AnalyserNode;
  private readonly fxBus: GainNode;
  private readonly fxMuffle: BiquadFilterNode;
  private readonly cabin: GainNode;
  private readonly cabinEcho: GainNode;
  private readonly musicBus: GainNode;
  private readonly duck: GainNode;
  private readonly echo: GainNode;
  private readonly slap: GainNode;
  private readonly rooms = new Map<Room, GainNode>();
  private room: Room | null = null;
  private readonly last = new Map<EffectName, number>();
  private readonly variant = new Map<EffectName, number>();
  private readonly loops = new Map<string, Loop>();
  private readonly follow: { slap: Follow; fx: Follow; music: Follow };
  private down = { to: 1, until: -1 };
  private tick = 0;

  constructor(readonly ctx: BaseAudioContext, private readonly small: boolean) {
    // Out: volume, a limiter, then a soft ceiling for what slips past the limiter's attack.
    this.master = this.gain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = (i / 2048 - 1) * 2, a = Math.abs(x); // the curve covers -2..2, so its input is halved below
      return Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27));
    });
    const half = this.gain(0.5 * 0.72); // the limiter adds its own make-up gain: 0.72 takes it off again
    // A phone's speaker can't play the bottom octave, but it would still set off the limiter.
    this.master.connect(this.filter('highpass', small ? 70 : 25)).connect(limiter).connect(half).connect(ceiling).connect(ctx.destination);
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 2048;
    ceiling.connect(this.meter);

    this.fxBus = this.gain();
    this.fxMuffle = this.filter('lowpass', 20000);
    this.fxMuffle.connect(this.fxBus).connect(this.master);
    this.cabin = this.gain();
    this.cabin.connect(this.fxBus);
    this.musicBus = this.gain();
    this.score = this.filter('lowpass', 20000);
    this.duck = this.gain();
    this.score.connect(this.duck).connect(this.musicBus).connect(this.master);

    // The place: a tail that depends on the room, and hard slaps off the rocks when there are rocks about.
    this.echo = this.gain();
    this.cabinEcho = this.gain(0);
    this.cabin.connect(this.cabinEcho);
    this.slap = this.gain(0);
    const back = this.gain(0.32), merge = ctx.createChannelMerger(2);
    [0.083, 0.131].forEach((t, side) => {
      const d = ctx.createDelay(0.5), lp = this.filter('lowpass', 1900);
      d.delayTime.value = t;
      this.echo.connect(d);
      d.connect(lp).connect(merge, 0, side);
      if (side) lp.connect(back).connect(d);
    });
    merge.connect(this.slap).connect(this.fxMuffle);
    this.follow = { slap: new Follow(this.slap.gain, 0.4), fx: new Follow(this.fxMuffle.frequency), music: new Follow(this.score.frequency, 0.2) };
    this.enter('open');
  }

  private gain(v = 1): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  private filter(type: BiquadFilterType, f: number, q = 0.5): BiquadFilterNode {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }

  /** Slider positions, 0 to 1. Squared, so that a slider feels even along its travel. */
  volume(master: number, music: number, sfx: number): void {
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(master ** 2, now, 0.03);
    this.musicBus.gain.setTargetAtTime(music ** 2, now, 0.03);
    this.fxBus.gain.setTargetAtTime(sfx ** 2, now, 0.03);
  }

  /** The listener comes into another kind of place. Its echo is worked out the first time. */
  enter(room: Room): void {
    if (room === this.room) return;
    const now = this.ctx.currentTime, first = !this.room, r = ROOMS[room];
    this.room = room;
    if (!this.rooms.has(room)) {
      const send = this.gain(0), tail = this.ctx.createConvolver();
      tail.normalize = false; // `impulse` does that
      tail.buffer = impulse(this.ctx, r.seconds * (this.small ? 0.7 : 1), r.early, r.damp);
      this.echo.connect(send);
      send.connect(tail).connect(this.fxMuffle);
      if (room === 'hangar') this.cabinEcho.connect(tail);
      this.rooms.set(room, send);
    }
    for (const [name, send] of this.rooms) {
      const level = name === room ? r.level : 0;
      if (first) send.gain.value = level;
      else send.gain.setTargetAtTime(level, now, 0.4);
    }
    this.cabinEcho.gain.setTargetAtTime(r.cabin, now, 0.2);
  }

  // ------------------------------------------------------------------------------------------------ effects

  /** Plays an effect. Without a place it's right here: dry and centred. */
  play(name: EffectName, o: { at?: Vec; level?: number; pitch?: number; when?: number } = {}): void {
    const spec: Effect = EFFECTS[name], set = this.clips.get(spec.clip ?? name), ctx = this.ctx, now = ctx.currentTime;
    if (!set || (!o.when && now - (this.last.get(name) ?? -99) < spec.gap)) return;
    const dx = o.at ? o.at.x - this.ear.x : 0, dist = o.at ? Math.hypot(dx, o.at.y - this.ear.y) : 0, off = Math.max(0, dist - 170);
    const loud = (spec.gain * (o.level ?? 1)) / (1 + (off / (spec.far ?? 500)) ** 1.6);
    if (loud < 0.012) return;

    this.voices = this.voices.filter((v) => v.until > now);
    const same = this.voices.filter((v) => v.name === name);
    if (same.length >= spec.max) this.steal(same[0], now);
    else if (this.voices.length >= VOICES) {
      const faint = this.voices.reduce((a, b) => (b.loud < a.loud ? b : a));
      if (faint.loud > loud) return;
      this.steal(faint, now);
    }
    this.last.set(name, now);

    let i = Math.floor(Math.random() * set.length);
    if (set.length > 1 && i === this.variant.get(name)) i = (i + 1) % set.length;
    this.variant.set(name, i);
    const clip = set[i], vary = spec.vary ?? 0.04, src = ctx.createBufferSource();
    src.buffer = clip.buffer;
    src.playbackRate.value = (o.pitch ?? 1) * (spec.tuned ? this.key : 1) * (1 + (Math.random() * 2 - 1) * vary);
    const when = Math.max(o.when ?? now, now) + (spec.late ? clamp((dist - 500) / 3000, 0, 0.35) : 0);
    const out = this.gain(loud * (vary ? 1 + (Math.random() - 0.5) * 0.2 : 1));
    let tip: AudioNode = src;
    if (off > 60) tip = src.connect(this.filter('lowpass', 18000 * 0.035 ** clamp(off / 2300), 0.4));
    tip.connect(out);
    const bus = spec.bus === 'score' ? this.duck : spec.bus === 'cabin' ? this.cabin : this.fxMuffle;
    let end: AudioNode = out;
    if (dx && bus === this.fxMuffle && typeof ctx.createStereoPanner === 'function') {
      const pan = ctx.createStereoPanner();
      pan.pan.value = side(dx);
      end = out.connect(pan);
    }
    end.connect(bus);
    if (o.at && bus === this.fxMuffle) {
      const send = this.gain((spec.echo ?? 1) * (0.16 + 0.5 * clamp(dist / 1200)));
      out.connect(send).connect(this.echo);
      src.onended = () => {
        end.disconnect();
        send.disconnect();
      };
    } else src.onended = () => end.disconnect();
    src.start(when, clip.lead);
    this.voices.push({ name, src, out, loud, until: when + (clip.buffer.duration - clip.lead) / src.playbackRate.value });
    if (spec.duck) {
      const deep = 1 - (1 - spec.duck) * clamp(loud / spec.gain);
      this.push(deep, when, spec.hold ?? 0.25 + 0.5 * (1 - deep));
    }
  }

  private steal(v: Voice, now: number): void {
    v.until = 0;
    hold(v.out.gain, now);
    v.out.gain.setTargetAtTime(0, now, 0.012);
    v.src.stop(now + 0.08);
  }

  /** The music steps back. A small push never cuts a bigger one short. */
  private push(to: number, when: number, seconds: number): void {
    const now = this.ctx.currentTime, g = this.duck.gain, on = this.down.until > when;
    if (on && this.down.to <= to && this.down.until >= when + seconds) return;
    this.down = { to: on ? Math.min(to, this.down.to) : to, until: Math.max(when + seconds, on ? this.down.until : 0) };
    hold(g, now);
    g.setTargetAtTime(this.down.to, when, seconds > 1 ? 0.07 : 0.02);
    g.setTargetAtTime(1, this.down.until, 0.35);
  }

  // ------------------------------------------------------------------------------------------------ loops

  /** Keeps a loop going, sounding like this. One that isn't asked for again fades away, and is let go. */
  loop(name: string, clip: string, t: Tone): void {
    const now = this.ctx.currentTime;
    let l = this.loops.get(name);
    if (!l) {
      if (t.gain < 0.003) return;
      const made = this.start(clip);
      if (!made) return;
      this.loops.set(name, (l = made));
    }
    l.tick = this.tick;
    if (t.gain >= 0.003) l.heard = now;
    l.gain.to(t.gain, now, t.tau ?? 0.1);
    l.rate.to(t.rate ?? 1, now);
    l.tone.to(t.tone ?? 18000, now);
    l.pan?.to(t.dx ? side(t.dx) : 0, now);
  }

  private start(clip: string): Loop | null {
    const c = this.clips.get(clip)?.[0], ctx = this.ctx, now = ctx.currentTime;
    if (!c?.period) return null;
    const src = ctx.createBufferSource(), tone = this.filter('lowpass', 18000), gain = this.gain(0);
    src.buffer = c.buffer;
    src.loop = true;
    src.loopStart = 0.15;
    src.loopEnd = 0.15 + c.period;
    let end: AudioNode = src.connect(tone).connect(gain), pan: Follow | null = null;
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      pan = new Follow(p.pan, 0.1);
      end = end.connect(p);
    }
    end.connect(this.fxMuffle);
    src.start(now, 0.15 + Math.random() * c.period * 0.9);
    return { src, end, gain: new Follow(gain.gain), rate: new Follow(src.playbackRate, 0.12), tone: new Follow(tone.frequency, 0.12), pan, tick: this.tick, heard: now };
  }

  /**
   * Once a frame, after the loops. `jolt`: how hard the ship was just hit, `rocks`: how closed in by rock the place
   * is, `hull`: what's left of the ship (all 0 to 1); `alive`: there's a ship at all.
   */
  settle(s: { jolt: number; rocks: number; hull: number; alive: boolean }): void {
    const now = this.ctx.currentTime;
    for (const [name, l] of this.loops) {
      if (l.tick !== this.tick) l.gain.to(0, now, 0.18);
      if (now - l.heard < 2) continue;
      l.src.stop();
      l.end.disconnect();
      this.loops.delete(name);
    }
    this.tick++;
    this.follow.slap.to(0.7 * clamp(s.rocks), now);
    // A bad hit leaves your ears ringing; losing the ship shuts the world out.
    const open = s.alive ? 20000 * 0.05 ** clamp(s.jolt * 1.6 - 0.6) ** 2 : 480;
    this.follow.fx.to(open, now, open < this.follow.fx.last ? 0.03 : 0.3);
    this.follow.music.to(s.alive ? Math.max(1400, open) * (s.hull < 0.3 ? 0.45 : 1) : 420, now, open < 20000 ? 0.05 : 0.5);
  }

  /** Output level right now (dBFS, RMS over about 45 ms). */
  level(): number {
    const d = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(d);
    return 20 * Math.log10(Math.hypot(...d) / Math.sqrt(d.length) + 1e-9);
  }

  /** What's sounding, for tests and the console. */
  playing(): { voices: string[]; loops: Record<string, number>; room: Room | null } {
    const now = this.ctx.currentTime;
    return {
      voices: this.voices.filter((v) => v.until > now).map((v) => v.name),
      loops: Object.fromEntries([...this.loops].map(([k, l]) => [k, Math.round(l.gain.last * 1000) / 1000])),
      room: this.room,
    };
  }
}

const side = (dx: number): number => (0.85 * dx) / (Math.abs(dx) + 330);

/** A made-up place to echo in: a few early returns, then noise that dies away, highs first. */
function impulse(ctx: BaseAudioContext, seconds: number, early: number, damp: number): AudioBuffer {
  const sr = ctx.sampleRate, n = Math.floor(seconds * sr), buf = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch), from = Math.floor(0.02 * sr);
    let lp = 0, power = 0;
    for (let i = from; i < n; i++) {
      const t = i / n;
      lp += 0.5 * damp ** t * ((Math.random() * 2 - 1) * 0.001 ** t - lp); // the filter closes along the tail
      d[i] = lp;
    }
    for (let e = 0; e < 7; e++) d[Math.floor((0.011 + 0.013 * e * (1 + 0.13 * ch) + 0.004 * Math.random()) * sr)] += (0.5 - e * 0.05) * (e % 2 ? -1 : 1) * early;
    for (let i = 0; i < n; i++) power += d[i] * d[i];
    const g = 1 / Math.sqrt(power);
    for (let i = 0; i < n; i++) d[i] *= g;
  }
  return buf;
}
