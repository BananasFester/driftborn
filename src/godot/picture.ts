import type { Vec } from '../core/vec';
import type { Rock } from '../game/entities';
import { Bursts } from './bursts';
import type { Rgb } from './colors';
import { Lights } from './lights';
import type { HullView } from './views';

/** A line of light that stays for a moment: a rail slug's path, or lightning. */
export interface Streak {
  from: Vec;
  to: Vec;
  color: Rgb;
  width: number;
  born: number;
  life: number;
  /** Straight (0) or forked like lightning (1). */
  forked: number;
}

/** A piece of a rock that broke up. */
export interface Shard {
  rock: Rock;
  pos: Vec;
  vel: Vec;
  angle: number;
  spin: number;
  radius: number;
  at: number;
  half: number;
  size: number;
  born: number;
}

export interface Ripple {
  view: HullView;
  dir: Vec;
  born: number;
  strength: number;
}

export interface Loose {
  kind: number;
  seed: number;
  size: number;
  color: Rgb;
  pos: Vec;
  spin: number;
}

/** A rock that isn't one of the game's: the middle of a station. */
export interface Stone {
  cell: number;
  pos: Vec;
  angle: number;
  radius: number;
}

/** A place drawn by site.gdshader: a gravity well (0), an ion storm (1), a beacon's song (2). */
export interface Haze {
  kind: number;
  pos: Vec;
  radius: number;
  seed: number;
  color: Rgb;
}

export interface Beam {
  from: Vec;
  to: Vec;
  color: Rgb;
  width: number;
  power: number;
  mining: number;
}

export interface Wave {
  at: Vec;
  born: number;
  reach: number;
  push: number;
  life: number;
}

/** One ring buffer of bursts per batch in Godot, in its order: under, puffs, sparks, chips, flares, bolts, trails. */
export const pools = (): Bursts[] => [64, 96, 96, 64, 144, 224, 256].map((n) => new Bursts(n));

/**
 * What there is to draw: the world (show.ts), the shipyard (yard.ts) or the title screen (title.ts). link.ts packs
 * whichever one is up. This is an empty one; the others fill it in, once a frame.
 */
export class Picture {
  /** The time the shaders see. */
  clock = 1;
  /** The middle of the view, and the page's pixels per world unit. */
  cam: Vec = { x: 0, y: 0 };
  zoom = 1;
  /** Where the sky is seen from (the camera without its shake), and how bright it is. */
  eye: Vec = { x: 0, y: 0 };
  sky = 1;
  /** Colour fringes after a hard hit. */
  jolt = 0;
  readonly pools = pools();
  readonly under = this.pools[0];
  readonly puffs = this.pools[1];
  readonly sparks = this.pools[2];
  readonly chips = this.pools[3];
  readonly flares = this.pools[4];
  readonly bolts = this.pools[5];
  readonly trails = this.pools[6];
  readonly lights = new Lights();

  /** On screen this frame, bottom first. */
  hulls: HullView[] = [];
  rocks: Rock[] = [];
  stones: Stone[] = [];
  hazes: Haze[] = [];
  shards: Shard[] = [];
  loose: Loose[] = [];
  darts: Loose[] = [];
  beams: Beam[] = [];
  streaks: Streak[] = [];
  ripples: Ripple[] = [];
  waves: Wave[] = [];

  /** The gravity well on screen, if there is one: light bends around it (screen.gdshader). */
  get lens(): Haze | null {
    return this.hazes.find((h) => h.kind === 0) ?? null;
  }
}
