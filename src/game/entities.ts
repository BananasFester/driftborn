import { Vec, vec } from '../core/vec';
import type { Rng } from '../core/rng';
import type { CargoResource, FactionId, ModuleType, Resource } from './types';
import type { PlacedModule, Ship } from './ship';
import type { WeaponDef } from './modules';

export type RockKind = 'asteroid' | 'crystal' | 'wreck';

export interface WreckPlate {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  shade: string;
}

/** Angle steps in a rock's surface profile (Rock.profile). */
export const PROFILE_N = 96;

/** A cut made by a mining laser, in the rock's sprite space: world units at full size, before rotation. */
export interface Scar {
  x: number;
  y: number;
  r: number;
  /** Shapes the cut's jagged outline, the same every time it's drawn. */
  seed: number;
  /** Game time of the cut: its edge glows for a moment. */
  t: number;
}

/** A piece cut out of a sprite into a pool canvas (render/pieces.ts), drawn by a 'piece' particle. */
export interface PieceRef {
  slot: number;
  gen: number;
  /** Pixels used in the slot. */
  pw: number;
  ph: number;
  /** Size in the world. */
  w: number;
  h: number;
}

let ROCK_ID = 1;

/** Anything you can point a mining laser at: asteroids (ore), crystal rocks, and wrecks (scrap). */
export class Rock {
  readonly id = ROCK_ID++;
  kind: RockKind;
  pos: Vec;
  baseRadius: number;
  vel: Vec;
  angle: number;
  spin: number;
  shape: number[] = [];
  plates: WreckPlate[] = [];
  resource: CargoResource;
  maxAmount: number;
  amount: number;
  blueprint: ModuleType | null = null;
  /** Render-only: wrecks overgrown by the Rust. */
  infested = false;
  /** A crystal rock of void glass (resource 'voidglass'), drawn violet. */
  exotic = false;
  /** The chunk of generated space it belongs to (unloaded with it), or null in the Drift. */
  chunk: string | null = null;
  dead = false;
  hitFlash = 0;
  /** Cuts made by mining. The renderer cuts them out of the sprite (again, if the sprite is ever regenerated). */
  scars: Scar[] = [];
  /**
   * The outermost solid radius at PROFILE_N angles, in sprite space: read from the sprite the first time a
   * mining laser touches the rock, and lowered by every cut, so the laser stops at the surface it has cut.
   */
  profile: Float32Array | null = null;
  /** The profile before any mining, to tell how deep a spot has been cut. */
  profile0: Float32Array | null = null;
  /** Mining progress towards the next cut. */
  carve = 0;

  constructor(kind: RockKind, pos: Vec, baseRadius: number, amount: number, r: Rng) {
    this.kind = kind;
    this.pos = { ...pos };
    this.baseRadius = baseRadius;
    this.resource = kind === 'asteroid' ? 'ore' : kind === 'crystal' ? 'crystal' : 'scrap';
    this.amount = this.maxAmount = amount;
    this.vel = vec(r.range(-4, 4), r.range(-4, 4));
    this.angle = r.range(0, Math.PI * 2);
    this.spin = r.range(-0.15, 0.15) * (kind === 'wreck' ? 0.4 : 1);
    const n = r.int(8, 12);
    for (let i = 0; i < n; i++) this.shape.push(r.range(0.72, 1.12));
    if (kind === 'wreck') {
      const count = r.int(4, 8);
      for (let i = 0; i < count; i++) {
        this.plates.push({
          x: r.range(-0.55, 0.55) * baseRadius,
          y: r.range(-0.55, 0.55) * baseRadius,
          w: r.range(0.35, 0.8) * baseRadius,
          h: r.range(0.2, 0.5) * baseRadius,
          rot: r.range(-0.7, 0.7),
          shade: r.pick(['#3b4048', '#454b55', '#2f343b', '#52483f', '#3d3a44']),
        });
      }
    }
  }

  /** Rocks shrink as they're mined out. */
  get radius(): number {
    return this.baseRadius * (0.55 + 0.45 * (this.amount / this.maxAmount));
  }
}

/** bolt: an ordinary round; pellet: flak shrapnel; rail: a piercing slug; missile: a homing missile. */
export type ProjectileKind = 'bolt' | 'pellet' | 'rail' | 'missile';

export interface Projectile {
  kind: ProjectileKind;
  pos: Vec;
  vel: Vec;
  life: number;
  damage: number;
  faction: FactionId;
  owner: Ship | null;
  color: string;
  size: number;
  dead: boolean;
  /** Rail: modules it can still punch through, and the ones already hit (not hit twice). */
  pierce?: number;
  struck?: Set<PlacedModule>;
  /** Missile: what it's homing on, how hard it turns and accelerates, its top speed and splash radius. */
  target?: Ship | null;
  turn?: number;
  accel?: number;
  top?: number;
  splash?: number;
  /** Missile: seconds until the next puff of exhaust smoke. */
  puff?: number;
  /** Pitch of the weapon's sound (for the impact). */
  pitch?: number;
}

/**
 * A weapon beam this frame: a laser pulse (with any jumps a prism's makes), or a point-defense burst. Drawn by
 * the renderer, rebuilt every frame by combat.ts.
 */
export interface BeamFx {
  from: Vec;
  to: Vec;
  color: string;
  width: number;
  /** It's burning into something (a glowing spot at `to`). */
  hit: boolean;
  /** 0-1: fades in and out over a pulse. */
  alpha: number;
  /** Seconds left, for a flash that outlives the frame (point-defense tracers, a prism's jumps). */
  life?: number;
}

export type PickupKind = Resource | 'blueprint';

export interface Pickup {
  pos: Vec;
  vel: Vec;
  kind: PickupKind;
  amount: number;
  blueprint: ModuleType | null;
  life: number;
  dead: boolean;
}

export type ParticleKind = 'spark' | 'smoke' | 'flash' | 'ring' | 'debris' | 'ember' | 'piece' | 'dust' | 'nugget';

export interface Particle {
  pos: Vec;
  vel: Vec;
  life: number;
  maxLife: number;
  color: string;
  size: number;
  drag: number;
  /** Defaults to 'spark'. */
  kind?: ParticleKind;
  rot?: number;
  spin?: number;
  /** 'piece': the cut-out image it shows. */
  piece?: PieceRef;
  /** 'nugget': the ship it flies into. */
  home?: { pos: Vec; dead: boolean };
}

export interface FloatText {
  pos: Vec;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

/** A named location. Quests point at these; reaching one fires a `reached` event. */
export interface POI {
  id: string;
  name: string;
  pos: Vec;
  radius: number;
  known: boolean;
  inside: boolean;
  color: string;
}

export interface BlueprintOffer {
  type: ModuleType;
  price: number;
}

export class Station {
  id: string;
  name: string;
  faction: FactionId;
  pos: Vec;
  radius: number;
  weapon: WeaponDef | null;
  offers: BlueprintOffer[];
  blurb: string;
  angle = 0;
  cooldown = 0;
  /** One of the player's own stations: the ship it's built as (see base.ts). Drawn and hit as that ship. */
  hulk?: Ship;

  constructor(opts: {
    id: string;
    name: string;
    faction: FactionId;
    pos: Vec;
    radius: number;
    weapon: WeaponDef | null;
    offers: BlueprintOffer[];
    blurb: string;
  }) {
    this.id = opts.id;
    this.name = opts.name;
    this.faction = opts.faction;
    this.pos = opts.pos;
    this.radius = opts.radius;
    this.weapon = opts.weapon;
    this.offers = opts.offers;
    this.blurb = opts.blurb;
  }
}
