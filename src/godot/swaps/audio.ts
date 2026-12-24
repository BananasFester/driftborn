import type { AudioFrame, Mood, Sfx, VolumeKind, Volumes } from '../../audio/audio';
import type { Camera } from '../../core/camera';
import type { Vec } from '../../core/vec';
import type { Game } from '../../game/game';
import type { Ship } from '../../game/ship';
import { Ears } from '../sound/ears';
import { loadClips, loadLayer, PIECES } from '../sound/files';
import { EFFECTS, Mixer, type Clips, type EffectName } from '../sound/mixer';
import { Director, Score } from '../sound/score';

/**
 * Stands in for audio/audio.ts: the same calls, played through the new mixer (sound/). The rules say "a hit on the
 * hull"; what that sounds like depends on what hit it and how hard, which `struck` hears from the show.
 *
 * Browsers only allow sound after a tap or a key press, so everything is fetched and decoded early and starts with the
 * first one.
 */

export type { AudioFrame, Mood, Sfx, VolumeKind, Volumes };

export const VOLUME_DEFAULTS: Readonly<Volumes> = { master: 1, music: 0.4, sfx: 0.8 };
const SETTINGS_KEY = 'driftborn.audio', SETTINGS_VERSION = 2;

const NAMES: Record<Sfx, EffectName> = {
  blaster: 'blaster', cannon: 'cannon', laser: 'laser', missile: 'missile', flak: 'flak', railgun: 'railgun', pointdef: 'pointdef',
  hit_hull: 'hit', hit_shield: 'shield_hit', hit_rock: 'rock_hit', explode_small: 'blast', explode_big: 'explosion', rock_break: 'rock_break', wreck_break: 'wreck_break',
  pickup_scrap: 'pickup', pickup_ore: 'pickup_ore', pickup_crystal: 'pickup_crystal', credits: 'credits', build_place: 'build_place', build_remove: 'build_remove',
  repair: 'repair', jettison: 'jettison', error: 'deny', dock: 'dock', undock: 'undock', click: 'click', ui_open: 'ui_open', comm: 'comm', alarm: 'alarm',
  quest_start: 'quest_start', quest_done: 'quest_done', blueprint: 'blueprint', death: 'death', respawn: 'launch', refit: 'refit',
};
const GUNS = new Set<Sfx>(['blaster', 'cannon', 'laser', 'missile', 'flak', 'railgun', 'pointdef']);
/** What `struck` plays instead. */
const HITS = new Set<Sfx>(['hit_hull', 'hit_shield', 'explode_small', 'explode_big']);

const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));
const share = (v: unknown, d: number): number => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
const rand = (a: number, b: number): number => a + Math.random() * (b - a);

type Options = Parameters<Mixer['play']>[1];

class Sound {
  volume: Volumes = { ...VOLUME_DEFAULTS };
  /** Above 0: hits and blasts the rules ask for belong to something `struck` is about to describe. */
  hushed = 0;
  /** How hard the ship was just hit, 0 to 1 (the show's). */
  jolt = 0;
  /** For tools/godot/soundcheck.mjs, which plays a scene through them. */
  readonly parts = { Mixer, Score, Director, EFFECTS, PIECES, loadClips, loadLayer };

  private ctx: AudioContext | null = null;
  private mixer: Mixer | null = null;
  private clips: Clips | null = null;
  private director: Director | null = null;
  private readonly ears = new Ears();
  private game: Game | null = null;
  private readonly small = matchMedia('(pointer: coarse)').matches;
  /** The page is up: from here on, the score may be fetched. */
  private up = false;
  /** An effect asked for by the tap that also wakes the sound up, which takes a moment. */
  private held: { name: EffectName; o: Options; at: number } | null = null;

  init(): void {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null') as (Partial<Volumes> & { v?: number }) | null;
      const d = VOLUME_DEFAULTS;
      if (s) this.volume = { master: share(s.master, d.master), music: share(s.music, d.music), sfx: share(s.sfx, d.sfx) };
      if (s && (s.v ?? 1) < SETTINGS_VERSION) this.volume.music = Math.min(this.volume.music, d.music);
    } catch {
      // Unreadable settings: keep the defaults.
    }
    for (const e of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(e, (ev) => this.unlock(ev), { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      (document.hidden ? this.ctx?.suspend() : this.ctx?.resume())?.catch(() => undefined);
    });
    loadClips(this.small).then(
      (c) => {
        this.clips = c;
        if (this.mixer) this.mixer.clips = c;
      },
      (e: unknown) => console.warn('No sound effects:', e),
    );
  }

  /** What to listen to. */
  watch(game: Game): void {
    this.game = game;
  }

  ready(): void {
    this.up = true;
  }

  setCamera(_camera: Camera): void {
    // The ears go by the ship.
  }

  private unlock(e: Event): void {
    // A finger going down doesn't count as a gesture, only lifting it does. A mouse button counts at once.
    if (e.type === 'pointerdown' && (e as PointerEvent).pointerType !== 'mouse') return;
    if (!this.ctx) {
      const Live = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Live) return;
      // Counts as playback on an iPhone, as the live game's music does. Otherwise the silent switch mutes everything.
      const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
      this.ctx = new Live({ latencyHint: 'interactive' });
      this.mixer = new Mixer(this.ctx, this.small);
      if (this.clips) this.mixer.clips = this.clips;
      this.director = new Director(this.mixer, this.small);
      this.applyVolumes();
    }
    if (this.ctx.state !== 'running' && !document.hidden) this.ctx.resume().catch(() => undefined);
  }

  // ------------------------------------------------------------------------------------------------ settings

  setVolume(kind: VolumeKind, v: number): void {
    this.volume[kind] = clamp(v);
    this.keep();
  }

  resetVolumes(): void {
    this.volume = { ...VOLUME_DEFAULTS };
    this.keep();
  }

  private keep(): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ v: SETTINGS_VERSION, ...this.volume }));
    } catch {
      // Private browsing: the setting won't last.
    }
    this.applyVolumes();
  }

  private applyVolumes(): void {
    this.mixer?.volume(this.volume.master, this.volume.music, this.volume.sfx);
  }

  musicOn(): boolean {
    return this.volume.music > 0 && this.volume.master > 0;
  }

  nowPlaying(): string | null {
    return this.musicOn() ? (this.director?.playing ?? null) : null;
  }

  canSkip(): boolean {
    return this.musicOn() && this.ears.danger < 2 && (this.ears.place === 'drift' || this.ears.place === 'deep');
  }

  nextPiece(): void {
    if (this.canSkip()) this.director?.skip();
  }

  // ------------------------------------------------------------------------------------------------ effects

  play(name: EffectName, o: Options = {}): void {
    if (this.volume.sfx <= 0 || this.volume.master <= 0) return;
    if (this.mixer && this.clips && this.ctx?.state === 'running') this.mixer.play(name, o);
    else this.held = { name, o, at: performance.now() };
  }

  sfx(name: Sfx, o: { vol?: number; pan?: number; rate?: number } = {}): void {
    if (this.hushed && HITS.has(name)) return;
    // The ship's own guns sound from where it is, so that they come back off the rocks around it.
    this.play(NAMES[name], { at: GUNS.has(name) ? this.game?.player.pos : undefined, level: o.vol, pitch: o.rate });
  }

  /** Out in the world. Which call means what follows from the levels the live game passes. */
  sfxAt(name: Sfx, pos: Vec, vol = 1, rate = 1): void {
    if (this.hushed && HITS.has(name)) return;
    const g = this.game;
    if (vol === 0.55 && GUNS.has(name)) return this.play('cannon', { at: pos, level: 0.75, pitch: 1.25 }); // a station's guns
    if (GUNS.has(name)) {
      // A Reaver's guns are badly kept, and the Rust's are worse. You can tell who's firing.
      const rough = name === 'blaster' && g?.ships.find((s) => (s.faction === 'reavers' || s.faction === 'rust') && Math.hypot(s.pos.x - pos.x, s.pos.y - pos.y) < s.stats.radius + 6);
      return this.play(rough ? 'reaver' : NAMES[name], { at: pos, level: vol / 0.65, pitch: rough && rough.faction === 'rust' ? rate * 0.78 : rate });
    }
    if (name === 'explode_small' && g?.explore.bolts.some((b) => b.to === pos)) return this.play('thunder', { at: pos });
    if (name === 'explode_small') return this.play('blast', { at: pos });
    if (name === 'hit_rock' && vol === 0.5) return this.play('blast', { at: pos, level: 0.4, pitch: 1.5 }); // a missile shot down
    if (name === 'hit_rock' && vol === 0.3) return this.play('rock_crack', { at: pos, level: 0.6 }); // the laser took a piece out
    if (name === 'hit_hull') return this.play('hit', { at: pos, level: vol === 0.3 ? 0.4 : 0.7 });
    this.play(NAMES[name], { at: pos, level: vol });
  }

  /** Something was hit (called by the show, which knows with what). */
  struck(s: Ship, power: number, at: Vec, how: { shielded: boolean; ray: boolean; splash: boolean; bump: boolean; down: Vec[] }): void {
    const me = s.isPlayer, hard = (0.5 + 0.5 * clamp(power / 22)) * (me ? 1.15 : 1);
    if (how.bump) this.play('bump', { at, level: clamp(power / 14, 0.3, 1.2) });
    else if (how.ray) this.play('sear', { at, level: (me ? 1 : 0.85) * (how.shielded ? 0.6 : 1), pitch: how.shielded ? 1.25 : 1 });
    else if (how.shielded) this.play('shield_hit', { at, level: hard, pitch: power > 22 ? 0.85 : 1 });
    else if (!how.splash) this.play(power > 22 ? 'hit_heavy' : 'hit', { at, level: hard });
    else if (me) this.play('hit_heavy', { at, level: 0.8 }); // the warhead has made its own noise already
    if (how.shielded && s.shield <= 0) this.play('shield_down', { at, level: me ? 1 : 0.6 });
    if (s.dead) {
      const n = s.design.length;
      if (n < 4) this.play('module_break', { at: s.pos, level: 0.85, pitch: 1.2 });
      else this.play('explosion', { at: s.pos, level: clamp(0.62 + n / 32, 0.7, 1.2), pitch: clamp(1.2 - 0.09 * Math.log(n), 0.82, 1.1) });
    } else if (how.down.length) this.play('module_break', { at: how.down[0], level: me ? 1.1 : 0.85 });
  }

  /** Something cooks off in the wreckage. */
  pop(at: Vec): void {
    this.play('blast', { at, level: rand(0.35, 0.65), pitch: rand(0.85, 1.3) });
  }

  // ------------------------------------------------------------------------------------------------ each frame

  update(dt: number, f: AudioFrame): void {
    const m = this.mixer, g = this.game;
    if (!m || !g || !this.clips || this.ctx!.state !== 'running') return;
    this.ears.listen(g, f, this.jolt, dt, m);
    if (this.held && performance.now() - this.held.at < 1500) m.play(this.held.name, this.held.o);
    this.held = null;
    if (this.up) this.director!.update(dt, this.ears.place, this.ears.danger, this.musicOn());
  }

  level(): number {
    return this.mixer?.level() ?? -Infinity;
  }

  debug(): Record<string, unknown> {
    return {
      ctx: this.ctx?.state ?? 'none', clips: this.clips?.size ?? 0, level: Math.round(this.level() * 10) / 10, danger: this.ears.danger,
      ...this.mixer?.playing(), music: this.director?.debug(), nowPlaying: this.nowPlaying(), volume: this.volume,
    };
  }
}

export const audio = new Sound();
