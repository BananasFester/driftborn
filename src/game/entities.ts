import { Vec, vec } from '../core/vec';
import type { Rng } from '../core/rng';
import type { CargoResource, FactionId, ModuleType, Resource } from './types';
import type { Ship } from './ship';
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
  dead = false;
  hitFlash = 0;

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

export interface Projectile {
  pos: Vec;
  vel: Vec;
  life: number;
  damage: number;
  faction: FactionId;
  owner: Ship | null;
  color: string;
  size: number;
  dead: boolean;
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

export type ParticleKind = 'spark' | 'smoke' | 'flash' | 'ring' | 'debris' | 'ember';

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
