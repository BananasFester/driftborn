/**
 * Driftborn's sound: streamed music, a seamlessly looping combat piece, and decoded sound effects.
 *
 * - Music streams through one <audio> element routed into Web Audio (iOS ignores an element's own volume, so
 *   the volume lives on a GainNode). The element's first play() happens inside a user gesture; every later piece
 *   reuses that element, which iOS then allows.
 * - The combat piece is decoded and looped sample-accurately with AudioBufferSourceNode loop points. The file
 *   runs 0.5 s past its loop end, so the window is shifted 0.1 s in to absorb any MP3 decoder padding.
 * - Effects come from one JSON pack of base64 MP3s, decoded up front (with an OfflineAudioContext, so no
 *   AudioContext exists until the player touches the page).
 * - The AudioContext is created and resumed in user gestures, and everything pauses while the page is hidden.
 *
 * The sources live in audio/ (Python): render_music.py writes public/audio/music/*.mp3 and musicData.ts,
 * render_sfx.py writes public/audio/sfx.json.
 */
import type { Camera } from '../core/camera';
import type { Vec } from '../core/vec';
import { PIECES, PieceId } from './musicData';

export type Sfx =
  | 'blaster' | 'cannon' | 'hit_hull' | 'hit_shield' | 'hit_rock' | 'explode_small' | 'explode_big' | 'rock_break'
  | 'wreck_break' | 'pickup_scrap' | 'pickup_ore' | 'pickup_crystal' | 'credits' | 'build_place' | 'build_remove'
  | 'repair' | 'jettison' | 'error' | 'dock' | 'undock' | 'click' | 'ui_open' | 'comm' | 'alarm' | 'quest_start'
  | 'quest_done' | 'blueprint' | 'death' | 'respawn' | 'laser' | 'missile' | 'flak' | 'railgun' | 'pointdef' | 'refit';

interface SfxDef {
  /** Base level, linear. */
  vol: number;
  /** Minimum seconds between two starts of this sound. */
  gap: number;
  /** Random playback-rate spread (+/-) so repeats don't sound identical. */
  spread: number;
  /** Most copies sounding at once. */
  max: number;
  /** Duck the music under this sound for this many seconds (fanfares). */
  duck?: number;
}

const SFX: Record<Sfx, SfxDef> = {
  blaster: { vol: 0.5, gap: 0.045, spread: 0.06, max: 5 },
  cannon: { vol: 0.75, gap: 0.07, spread: 0.04, max: 3 },
  hit_hull: { vol: 0.75, gap: 0.05, spread: 0.07, max: 4 },
  hit_shield: { vol: 0.7, gap: 0.05, spread: 0.06, max: 4 },
  hit_rock: { vol: 0.45, gap: 0.04, spread: 0.1, max: 3 },
  explode_small: { vol: 0.85, gap: 0.04, spread: 0.07, max: 4 },
  explode_big: { vol: 1, gap: 0.1, spread: 0.04, max: 2 },
  rock_break: { vol: 0.8, gap: 0.05, spread: 0.06, max: 3 },
  wreck_break: { vol: 0.8, gap: 0.05, spread: 0.06, max: 3 },
  pickup_scrap: { vol: 0.55, gap: 0.05, spread: 0.08, max: 3 },
  pickup_ore: { vol: 0.55, gap: 0.05, spread: 0.08, max: 3 },
  pickup_crystal: { vol: 0.6, gap: 0.06, spread: 0.05, max: 3 },
  credits: { vol: 0.6, gap: 0.08, spread: 0.05, max: 2 },
  build_place: { vol: 0.85, gap: 0.05, spread: 0.05, max: 2 },
  build_remove: { vol: 0.85, gap: 0.05, spread: 0.05, max: 2 },
  repair: { vol: 0.75, gap: 0.2, spread: 0.03, max: 1 },
  jettison: { vol: 0.8, gap: 0.25, spread: 0.05, max: 2 },
  error: { vol: 0.6, gap: 0.25, spread: 0, max: 1 },
  dock: { vol: 0.95, gap: 0.5, spread: 0, max: 1 },
  undock: { vol: 0.85, gap: 0.5, spread: 0, max: 1 },
  click: { vol: 0.5, gap: 0.04, spread: 0.04, max: 2 },
  ui_open: { vol: 0.5, gap: 0.1, spread: 0.03, max: 1 },
  comm: { vol: 0.6, gap: 0.3, spread: 0.02, max: 1 },
  alarm: { vol: 0.5, gap: 3.5, spread: 0, max: 1 },
  quest_start: { vol: 0.85, gap: 1, spread: 0, max: 1, duck: 2.0 },
  quest_done: { vol: 0.9, gap: 1, spread: 0, max: 1, duck: 2.4 },
  blueprint: { vol: 0.85, gap: 1, spread: 0, max: 1, duck: 2.4 },
  death: { vol: 0.95, gap: 1, spread: 0, max: 1, duck: 4 },
  respawn: { vol: 0.85, gap: 1, spread: 0, max: 1, duck: 3 },
  laser: { vol: 0.6, gap: 0.06, spread: 0.05, max: 4 },
  missile: { vol: 0.65, gap: 0.08, spread: 0.06, max: 3 },
  flak: { vol: 0.65, gap: 0.06, spread: 0.06, max: 3 },
  railgun: { vol: 0.8, gap: 0.1, spread: 0.03, max: 2 },
  pointdef: { vol: 0.45, gap: 0.05, spread: 0.08, max: 3 },
  refit: { vol: 0.85, gap: 0.3, spread: 0.03, max: 1 },
};

type LoopName = 'engine' | 'mining';

export type Mood = 'title' | 'explore' | 'docked' | 'hollow';

export type VolumeKind = 'master' | 'music' | 'sfx';
export type Volumes = Record<VolumeKind, number>;

/** What the game tells the audio system every frame. */
export interface AudioFrame {
  mood: Mood;
  /** Hostiles close: the combat piece takes over (with hysteresis). */
  combat: boolean;
  /** The ship is flying under the player's control (not paused, docked or dead). */
  flying: boolean;
  /** Engine thrust, 0..1. */
  thrust: number;
  /** Mining laser: 0 off, about 0.6 firing at nothing, 1 cutting rock. */
  mining: number;
}

interface Clip {
  buf: AudioBuffer;
  /** Decoder padding to skip at the start, seconds. */
  lead: number;
}

interface Pack {
  loops: Record<string, number>;
  margin: number;
  clips: Record<string, string>;
}

/** Exploration pieces, played with silence between them. */
const EXPLORE: PieceId[] = ['drift', 'iron', 'title'];
const MOOD_PIECE: Record<Exclude<Mood, 'explore'>, PieceId> = { title: 'title', docked: 'haven', hollow: 'hollow' };
/** Slider positions 0..1; the gain is the square. Music sits well under the effects by default. */
export const VOLUME_DEFAULTS: Readonly<Volumes> = { master: 1, music: 0.4, sfx: 0.8 };
const SETTINGS_KEY = 'driftborn.audio';
/** v1 settings had no master volume and a louder music default. */
const SETTINGS_VERSION = 2;
/** How far into a loop's 0.5 s run-on the loop window starts (absorbs MP3 decoder padding). */
const LOOP_SHIFT = 0.1;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

function ramp(p: AudioParam, ctx: BaseAudioContext, to: number, secs: number): void {
  const now = ctx.currentTime;
  const from = p.value;
  p.cancelScheduledValues(now);
  p.setValueAtTime(from, now);
  p.linearRampToValueAtTime(to, now + Math.max(0.01, secs));
}

/** Callback-style decode (older Safari has no promise form); the promise form's rejection is swallowed. */
function decode(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((ok, fail) => {
    const p = ctx.decodeAudioData(data, ok, fail) as Promise<AudioBuffer> | undefined;
    p?.catch?.(() => undefined);
  });
}

/** Seconds of near-silence (decoder padding) before the first sound. */
function leadIn(buf: AudioBuffer): number {
  const d = buf.getChannelData(0);
  let i = 0;
  while (i < d.length && Math.abs(d[i]) < 0.004) i++;
  return i >= d.length ? 0 : Math.max(0, i - 24) / buf.sampleRate;
}

function base64ToBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

type Ctor<T> = new (...args: never[]) => T;
function ctor<T>(name: string, legacy: string): Ctor<T> | undefined {
  const w = window as unknown as Record<string, Ctor<T> | undefined>;
  return w[name] ?? w[legacy];
}

class AudioSystem {
  volume: Volumes = { ...VOLUME_DEFAULTS };

  private ctx: AudioContext | null = null;
  private masterBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private duck: GainNode | null = null;
  private meter: AnalyserNode | null = null;
  private camera: Camera | null = null;

  // ---- effects
  private pack: Pack | null = null;
  private clips = new Map<string, Clip[]>();
  private loopClips = new Map<LoopName, { clip: Clip; period: number }>();
  private loops = new Map<LoopName, { src: AudioBufferSourceNode; gain: GainNode; level: number; rate: number }>();
  private lastAt = new Map<Sfx, number>();
  private lastVariant = new Map<Sfx, number>();
  private voices = new Map<Sfx, number>();
  private totalVoices = 0;
  private duckUntil = 0;
  private decoding = false;

  // ---- music
  private el: HTMLAudioElement | null = null;
  private elGain: GainNode | null = null;
  /** The piece loaded in the element. */
  private piece: PieceId | null = null;
  /** on: playing (or should be); out: fading out, then off; off: silent. */
  private elMode: 'off' | 'on' | 'out' = 'off';
  private outLeft = 0;
  /** What to play once the element is off, after `wait` seconds of silence. */
  private next: { piece: PieceId; wait: number; at?: number } | null = null;
  private starting = false;
  private everPlayed = false;
  private mood: Mood = 'title';
  private history: PieceId[] = [];
  private hidden = false;

  // ---- combat piece
  private combatBuf: AudioBuffer | null = null;
  private combatLead = 0;
  private combatLoading = false;
  private combat: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private hotFor = 0;
  private calmFor = 0;
  /** Where the element was when a fight interrupted it. */
  private held: { piece: PieceId; at: number } | null = null;

  init(): void {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as (Partial<Volumes> & { v?: number }) | null;
      if (s) {
        const d = VOLUME_DEFAULTS;
        this.volume = { master: clamp01(s.master ?? d.master), music: clamp01(s.music ?? d.music), sfx: clamp01(s.sfx ?? d.sfx) };
        // Settings from before v2 were saved against a louder music default: bring the music down to today's.
        if ((s.v ?? 1) < SETTINGS_VERSION) this.volume.music = Math.min(this.volume.music, d.music);
      }
    } catch {
      // Unreadable settings: keep the defaults.
    }
    // pointerdown counts as a user gesture for mice; for touch only pointerup/touchend/click do (iOS).
    const unlock = () => this.unlock();
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
      window.addEventListener(ev, unlock, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => this.onVisibility());
    void this.loadPack();
  }

  setCamera(camera: Camera): void {
    this.camera = camera;
  }

  // ------------------------------------------------------------------------------------------ settings

  setVolume(kind: VolumeKind, v: number): void {
    this.volume[kind] = clamp01(v);
    this.volumesChanged();
  }

  resetVolumes(): void {
    this.volume = { ...VOLUME_DEFAULTS };
    this.volumesChanged();
  }

  /** Music is audible at all (both its own and the master volume are up). */
  musicOn(): boolean {
    return this.volume.music > 0 && this.volume.master > 0;
  }

  private volumesChanged(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ v: SETTINGS_VERSION, ...this.volume }));
    } catch {
      // Private mode etc: the setting just won't persist.
    }
    this.applyVolumes();
    if (!this.el) return;
    if (!this.musicOn()) {
      this.el.pause();
    } else if (!this.everPlayed) {
      // Music was off from the start, so nothing has played yet: this slider move is the gesture that starts it.
      this.unlock();
    } else if (this.elMode === 'on' && this.el.paused && !this.hidden && !this.combat) {
      this.el.play().catch(() => undefined);
    }
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    // Squared, so the slider feels even across its travel.
    const t = this.ctx.currentTime;
    this.masterBus!.gain.setTargetAtTime(this.volume.master ** 2, t, 0.03);
    this.musicBus!.gain.setTargetAtTime(this.volume.music ** 2, t, 0.03);
    this.sfxBus!.gain.setTargetAtTime(this.volume.sfx ** 2, t, 0.03);
  }

  /** Title of what is playing, or null in a silence between pieces. */
  nowPlaying(): string | null {
    if (!this.musicOn()) return null;
    if (this.combat) return PIECES.combat.title;
    return this.elMode === 'on' && this.piece ? PIECES[this.piece].title : null;
  }

  canSkip(): boolean {
    return this.mood === 'explore' && !this.combat && this.musicOn();
  }

  /** Move on to another exploration piece now. */
  nextPiece(): void {
    if (!this.canSkip() || !this.el) return;
    const piece = this.pickExplore(this.piece);
    this.fadeOut(0.8);
    this.next = { piece, wait: 0.9 };
  }

  // ------------------------------------------------------------------------------------------ setup

  private unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state !== 'running' && !this.hidden) ctx.resume().catch(() => undefined);
    if (this.hidden || !this.el || !this.musicOn()) return;
    if (!this.everPlayed) {
      // The first play() must happen inside the gesture: start the mood's piece right here.
      if (!this.starting) this.startPiece(this.mood === 'explore' ? this.pickExplore(null) : MOOD_PIECE[this.mood], 1.5);
    } else if (this.elMode === 'on' && this.el.paused && !this.combat) {
      this.el.play().catch(() => undefined);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AC = ctor<AudioContext>('AudioContext', 'webkitAudioContext');
    if (!AC) return null;
    const ctx = new AC();
    const out = ctx.createGain();
    this.masterBus = out;
    // Safety limiter on the output: music and a pile of explosions can sum past full scale.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 4;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    out.connect(limiter);
    limiter.connect(ctx.destination);
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 2048;
    limiter.connect(this.meter);
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(out);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(out);
    this.duck = ctx.createGain();
    this.duck.connect(this.musicBus);

    const el = new Audio();
    el.preload = 'auto';
    el.addEventListener('ended', () => this.onEnded());
    const src = ctx.createMediaElementSource(el);
    this.elGain = ctx.createGain();
    src.connect(this.elGain);
    this.elGain.connect(this.duck);
    this.el = el;
    this.ctx = ctx;
    this.applyVolumes();
    return ctx;
  }

  private async loadPack(): Promise<void> {
    try {
      const res = await fetch('audio/sfx.json');
      if (!res.ok) throw new Error(`sfx.json: ${res.status}`);
      this.pack = (await res.json()) as Pack;
      await this.decodePack();
    } catch (e) {
      console.warn('Sound effects unavailable:', e);
    }
  }

  private async decodePack(): Promise<void> {
    const pack = this.pack;
    if (!pack || this.decoding) return;
    this.decoding = true;
    // Decode without an AudioContext (none may exist yet): buffers play in any context.
    const OAC = ctor<OfflineAudioContext>('OfflineAudioContext', 'webkitOfflineAudioContext');
    const dec: BaseAudioContext | null =
      this.ctx ?? (OAC ? new (OAC as unknown as new (c: number, l: number, r: number) => OfflineAudioContext)(1, 1, 44100) : null);
    if (!dec) return;
    await Promise.all(
      Object.entries(pack.clips).map(async ([key, b64]) => {
        try {
          const buf = await decode(dec, base64ToBuffer(b64));
          const [name] = key.split('.');
          const clip = { buf, lead: leadIn(buf) };
          if (name in pack.loops) this.loopClips.set(name as LoopName, { clip, period: pack.loops[name] });
          else this.clips.set(name, [...(this.clips.get(name) ?? []), clip]);
        } catch {
          console.warn(`Could not decode sound ${key}`);
        }
      }),
    );
  }

  private async loadCombat(): Promise<void> {
    if (!this.ctx || this.combatLoading) return;
    this.combatLoading = true;
    try {
      const res = await fetch(PIECES.combat.url);
      if (!res.ok) throw new Error(`${PIECES.combat.url}: ${res.status}`);
      const buf = await decode(this.ctx, await res.arrayBuffer());
      this.combatLead = leadIn(buf);
      this.combatBuf = buf;
    } catch (e) {
      console.warn('Combat music unavailable:', e);
    }
  }

  private onVisibility(): void {
    this.hidden = document.hidden;
    if (this.hidden) {
      this.el?.pause();
      this.ctx?.suspend().catch(() => undefined);
    } else {
      this.ctx?.resume().catch(() => undefined);
      if (this.el && this.elMode === 'on' && !this.combat && this.musicOn()) this.el.play().catch(() => undefined);
    }
  }

  // ------------------------------------------------------------------------------------------ effects

  /** Play an effect. vol scales its level; pan is -1 (left) to 1 (right). */
  sfx(name: Sfx, opts: { vol?: number; pan?: number; rate?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.volume.sfx <= 0 || this.volume.master <= 0) return;
    const def = SFX[name];
    const set = this.clips.get(name);
    if (!set?.length) return;
    const now = ctx.currentTime;
    if (now - (this.lastAt.get(name) ?? -1e9) < def.gap) return;
    if ((this.voices.get(name) ?? 0) >= def.max || this.totalVoices >= 32) return;
    this.lastAt.set(name, now);

    let k = Math.floor(Math.random() * set.length);
    if (set.length > 1 && k === this.lastVariant.get(name)) k = (k + 1) % set.length;
    this.lastVariant.set(name, k);
    const clip = set[k];

    const src = ctx.createBufferSource();
    src.buffer = clip.buf;
    src.playbackRate.value = (opts.rate ?? 1) * (1 + (Math.random() * 2 - 1) * def.spread);
    const gain = ctx.createGain();
    gain.gain.value = def.vol * (opts.vol ?? 1);
    src.connect(gain);
    let tail: AudioNode = gain;
    if (opts.pan && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, opts.pan));
      gain.connect(p);
      tail = p;
    }
    tail.connect(this.sfxBus!);
    this.voices.set(name, (this.voices.get(name) ?? 0) + 1);
    this.totalVoices++;
    src.onended = () => {
      this.voices.set(name, (this.voices.get(name) ?? 1) - 1);
      this.totalVoices--;
      tail.disconnect();
    };
    src.start(now, clip.lead);
    if (def.duck) this.duckFor(def.duck);
  }

  /** Play an effect at a world position: panned by where it is on screen, quieter (then silent) off screen. */
  sfxAt(name: Sfx, pos: Vec, vol = 1, rate = 1): void {
    const cam = this.camera;
    if (!cam || !this.ctx) return;
    const s = cam.toScreen(pos);
    const dx = s.x < 0 ? -s.x : s.x > cam.w ? s.x - cam.w : 0;
    const dy = s.y < 0 ? -s.y : s.y > cam.h ? s.y - cam.h : 0;
    const off = Math.hypot(dx, dy);
    if (off > 700) return;
    const pan = Math.max(-1, Math.min(1, (s.x / Math.max(1, cam.w)) * 2 - 1)) * 0.7;
    this.sfx(name, { vol: (vol * Math.min(1, 0.6 + cam.zoom * 0.4)) / (1 + off / 180), pan, rate });
  }

  private duckFor(secs: number): void {
    const ctx = this.ctx!;
    const g = this.duck!.gain;
    const now = ctx.currentTime;
    const until = now + secs;
    if (until <= this.duckUntil) return;
    const already = this.duckUntil > now;
    this.duckUntil = until;
    g.cancelScheduledValues(now);
    g.setValueAtTime(already ? 0.4 : g.value, now);
    g.linearRampToValueAtTime(0.4, now + 0.12);
    g.setValueAtTime(0.4, until);
    g.linearRampToValueAtTime(1, until + 1.2);
  }

  private setLoop(name: LoopName, level: number, rate: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    let v = this.loops.get(name);
    if (!v) {
      const lc = this.loopClips.get(name);
      if (!lc || level <= 0.001) return;
      const src = ctx.createBufferSource();
      src.buffer = lc.clip.buf;
      src.loop = true;
      src.loopStart = lc.clip.lead + LOOP_SHIFT;
      src.loopEnd = src.loopStart + lc.period;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(this.sfxBus!);
      src.start(ctx.currentTime, src.loopStart);
      v = { src, gain, level: 0, rate: 1 };
      this.loops.set(name, v);
    }
    if (Math.abs(level - v.level) > 0.005) {
      v.gain.gain.setTargetAtTime(level, ctx.currentTime, 0.07);
      v.level = level;
    }
    if (Math.abs(rate - v.rate) > 0.005) {
      v.src.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.12);
      v.rate = rate;
    }
  }

  // ------------------------------------------------------------------------------------------ music

  private pickExplore(avoid: PieceId | null): PieceId {
    const recent = new Set([avoid, ...this.history.slice(-1)]);
    const options = EXPLORE.filter((p) => !recent.has(p));
    const pool = options.length ? options : EXPLORE;
    // The main theme comes round less often than the two exploration pieces.
    const weights = pool.map((p) => (p === 'title' ? 0.5 : 1));
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  private startPiece(piece: PieceId, fadeIn: number, at = 0): void {
    const el = this.el;
    const ctx = this.ctx;
    if (!el || !ctx) return;
    const url = new URL(PIECES[piece].url, document.baseURI).href;
    if (el.src !== url) {
      el.src = url;
      if (at > 0) el.addEventListener('loadedmetadata', () => (el.currentTime = at), { once: true });
    } else {
      el.currentTime = at;
    }
    this.elGain!.gain.cancelScheduledValues(ctx.currentTime);
    this.elGain!.gain.setValueAtTime(0, ctx.currentTime);
    ramp(this.elGain!.gain, ctx, 1, fadeIn);
    this.piece = piece;
    this.elMode = 'on';
    if (EXPLORE.includes(piece)) this.history.push(piece);
    this.starting = true;
    el.play()
      .then(() => {
        this.everPlayed = true;
      })
      .catch(() => undefined) // Not allowed yet (no gesture): unlock() tries again on the next one.
      .finally(() => {
        this.starting = false;
      });
  }

  private fadeOut(secs: number): void {
    if (!this.ctx || this.elMode !== 'on') return;
    ramp(this.elGain!.gain, this.ctx, 0, secs);
    this.elMode = 'out';
    this.outLeft = secs;
  }

  private onEnded(): void {
    this.elMode = 'off';
    const m = this.mood;
    if (m === 'explore') this.next = { piece: this.pickExplore(this.piece), wait: rand(20, 45) };
    else this.next = { piece: MOOD_PIECE[m], wait: m === 'title' ? 3 : rand(10, 18) };
  }

  private changeMood(m: Mood): void {
    const prev = this.mood;
    this.mood = m;
    if (m !== 'explore' && this.combat) this.stopCombat(1.5);
    this.held = null;
    if (m === 'explore' && prev === 'title' && this.piece === 'title' && this.elMode === 'on') {
      // The main theme carries on into the start of play.
      this.history.push('title');
      return;
    }
    this.fadeOut(m === 'explore' ? 3 : 1.2);
    this.next =
      m === 'explore'
        ? { piece: this.pickExplore(this.piece), wait: rand(5, 10) }
        : { piece: MOOD_PIECE[m], wait: m === 'docked' ? 0.6 : 0.3 };
  }

  private startCombat(): void {
    const ctx = this.ctx!;
    const buf = this.combatBuf!;
    const loop = PIECES.combat.loop!;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = this.combatLead + loop.start + LOOP_SHIFT;
    src.loopEnd = this.combatLead + loop.end + LOOP_SHIFT;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain);
    gain.connect(this.duck!);
    src.start(ctx.currentTime + 0.02, this.combatLead);
    ramp(gain.gain, ctx, 1, 1.0);
    this.combat = { src, gain };
    // Hold the current piece under the fight, to pick it up again afterwards.
    if (this.elMode === 'on' && this.piece && this.el) {
      this.held = { piece: this.piece, at: this.el.currentTime };
      this.fadeOut(1.5);
    }
  }

  private stopCombat(secs: number): void {
    const ctx = this.ctx;
    const c = this.combat;
    if (!ctx || !c) return;
    ramp(c.gain.gain, ctx, 0, secs);
    c.src.stop(ctx.currentTime + secs + 0.05);
    this.combat = null;
    if (this.held && this.mood === 'explore') {
      this.next = { piece: this.held.piece, wait: 2, at: this.held.at };
    }
    this.held = null;
  }

  // ------------------------------------------------------------------------------------------ per frame

  update(dt: number, f: AudioFrame): void {
    const ctx = this.ctx;
    if (!ctx) {
      this.mood = f.mood;
      return;
    }
    if (f.mood !== 'title' && !this.combatBuf) void this.loadCombat();
    if (f.mood !== this.mood) this.changeMood(f.mood);

    // Combat comes in quickly and leaves slowly, so a brief lull doesn't cut it off.
    this.hotFor = f.combat ? this.hotFor + dt : 0;
    this.calmFor = f.combat ? 0 : this.calmFor + dt;
    if (!this.combat && this.hotFor > 0.3 && this.combatBuf && this.musicOn() && ctx.state === 'running') {
      this.startCombat();
    } else if (this.combat && this.calmFor > 6) {
      this.stopCombat(3);
    }

    if (this.elMode === 'out') {
      this.outLeft -= dt;
      if (this.outLeft <= 0) {
        if (this.held && this.el) this.held.at = this.el.currentTime;
        this.el?.pause();
        this.elMode = 'off';
      }
    }
    if (this.elMode === 'off' && this.next && !this.combat && this.musicOn() && !this.hidden && this.everPlayed) {
      this.next.wait -= dt;
      if (this.next.wait <= 0) {
        const n = this.next;
        this.next = null;
        this.startPiece(n.piece, n.at ? 4 : 1.5, n.at ?? 0);
      }
    }

    this.setLoop('engine', f.flying ? 0.05 + 0.3 * f.thrust : 0, 0.92 + 0.16 * f.thrust);
    this.setLoop('mining', f.flying ? 0.5 * f.mining : 0, 1);
  }

  /** Output level right now (dBFS RMS over ~40 ms), for tests and the console. */
  level(): number {
    if (!this.meter) return -Infinity;
    const d = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(d);
    let sum = 0;
    for (const v of d) sum += v * v;
    return 10 * Math.log10(sum / d.length + 1e-12);
  }

  /** State for tests and the console. */
  debug(): Record<string, unknown> {
    return {
      ctx: this.ctx?.state ?? 'none',
      clips: this.clips.size,
      loops: [...this.loopClips.keys()],
      piece: this.piece,
      elMode: this.elMode,
      paused: this.el?.paused ?? true,
      time: this.el?.currentTime ?? 0,
      next: this.next,
      mood: this.mood,
      combat: !!this.combat,
      combatLoaded: !!this.combatBuf,
      voices: this.totalVoices,
      volume: this.volume,
      nowPlaying: this.nowPlaying(),
    };
  }
}

export const audio = new AudioSystem();
