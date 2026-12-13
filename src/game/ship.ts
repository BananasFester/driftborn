import { Vec, vec, add, rotate, sub, fromAngle, len, clamp, wrapAngle } from '../core/vec';
import { CELL, GRID_LIMIT, MAX_SPEED, SPACE_DRAG } from './constants';
import { MODULES } from './modules';
import type { FactionId, ModuleType } from './types';
import type { AIState } from './ai';

export interface ModuleCell {
  x: number;
  y: number;
  type: ModuleType;
}

export interface PlacedModule extends ModuleCell {
  cooldown: number;
  /** Render-only: current turret heading in ship-local radians. */
  turret?: number;
}

export interface ShipStats {
  mass: number;
  thrust: number;
  accel: number;
  topSpeed: number;
  turnRate: number;
  cargo: number;
  maxShield: number;
  shieldRegen: number;
  maxHull: number;
  powerGen: number;
  powerUse: number;
  radius: number;
  dps: number;
  miningRate: number;
  miningRange: number;
  weaponRange: number;
}

export function computeStats(cells: ModuleCell[]): ShipStats {
  let mass = 0, thrust = 0, turn = 0, cargo = 0, maxShield = 0, shieldRegen = 0, maxHull = 0;
  let powerGen = 0, powerUse = 0, radius = 0, dps = 0, miningRate = 0, miningRange = 0, weaponRange = 0;
  for (const c of cells) {
    const d = MODULES[c.type];
    mass += d.mass;
    thrust += d.thrust ?? 0;
    turn += d.turn ?? 0;
    cargo += d.cargo ?? 0;
    maxShield += d.shield ?? 0;
    shieldRegen += d.shieldRegen ?? 0;
    maxHull += d.hp;
    if (d.power < 0) powerGen -= d.power;
    else powerUse += d.power;
    radius = Math.max(radius, Math.hypot(c.x, c.y) * CELL + CELL * 0.75);
    if (d.weapon) {
      dps += d.weapon.damage / d.weapon.cooldown;
      weaponRange = Math.max(weaponRange, d.weapon.range);
    }
    if (d.mining) {
      miningRate += d.mining.rate;
      miningRange = Math.max(miningRange, d.mining.range);
    }
  }
  // Underpowered ships limp along.
  const powered = powerUse > powerGen ? powerGen / powerUse : 1;
  const accel = ((thrust * powered) / Math.max(1, mass)) * 40;
  return {
    mass,
    thrust,
    accel,
    topSpeed: Math.min(MAX_SPEED, accel / SPACE_DRAG),
    turnRate: clamp((turn / Math.sqrt(Math.max(1, mass))) * 0.35, 0.8, 3.5),
    cargo,
    maxShield,
    shieldRegen: shieldRegen * powered,
    maxHull,
    powerGen,
    powerUse,
    radius,
    dps: dps * powered,
    miningRate: miningRate * powered,
    miningRange,
    weaponRange,
  };
}

export const cellKey = (x: number, y: number) => `${x},${y}`;
const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** True when every module links back to the core through edge-adjacent modules. */
export function isConnected(cells: ModuleCell[]): boolean {
  const set = new Set(cells.map((c) => cellKey(c.x, c.y)));
  if (!set.has(cellKey(0, 0))) return false;
  const seen = new Set([cellKey(0, 0)]);
  const stack: [number, number][] = [[0, 0]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    for (const [dx, dy] of DIRS) {
      const k = cellKey(x + dx, y + dy);
      if (set.has(k) && !seen.has(k)) {
        seen.add(k);
        stack.push([x + dx, y + dy]);
      }
    }
  }
  return seen.size === set.size;
}

/** A free cell inside the build grid that touches an existing module. */
export function canAttach(cells: ModuleCell[], x: number, y: number): boolean {
  if (Math.abs(x) > GRID_LIMIT || Math.abs(y) > GRID_LIMIT) return false;
  const set = new Set(cells.map((c) => cellKey(c.x, c.y)));
  if (set.has(cellKey(x, y))) return false;
  return DIRS.some(([dx, dy]) => set.has(cellKey(x + dx, y + dy)));
}

export interface ShipControl {
  /** -1..1, negative is reverse thrust. */
  thrust: number;
  /** -1..1, positive turns clockwise. */
  turn: number;
}

let NEXT_ID = 1;

export class Ship {
  readonly id = NEXT_ID++;
  name: string;
  faction: FactionId;
  pos: Vec;
  vel: Vec = vec();
  angle = 0;
  modules: PlacedModule[] = [];
  stats: ShipStats;
  hull: number;
  shield: number;
  shieldDelay = 0;
  control: ShipControl = { thrust: 0, turn: 0 };
  dead = false;
  isPlayer = false;
  ai: AIState | null = null;
  hitFlash = 0;
  lastAttacker: Ship | null = null;
  lastAttackedAt = -999;
  /** When anything last damaged the ship, collisions included (game time). */
  damagedAt = -999;
  /** A mining beam this frame. `hot`: it's touching rock (a molten spot where it cuts). */
  beam: { from: Vec; to: Vec; color: string; hot?: boolean } | null = null;
  /** Where the turrets point (world space) and when that was last set. Render-only. */
  aim: Vec | null = null;
  aimAt = -99;
  /** Set by quests so a ship is never despawned or counted against population caps. */
  questTag: string | null = null;

  constructor(name: string, faction: FactionId, pos: Vec, cells: ModuleCell[]) {
    this.name = name;
    this.faction = faction;
    this.pos = { ...pos };
    this.modules = cells.map((c) => ({ x: c.x, y: c.y, type: c.type, cooldown: Math.random() * 0.5 }));
    this.stats = computeStats(this.modules);
    this.hull = this.stats.maxHull;
    this.shield = this.stats.maxShield;
  }

  get cells(): ModuleCell[] {
    return this.modules.map(({ x, y, type }) => ({ x, y, type }));
  }

  moduleAt(x: number, y: number): PlacedModule | undefined {
    return this.modules.find((m) => m.x === x && m.y === y);
  }

  count(type: ModuleType): number {
    return this.modules.reduce((n, m) => n + (m.type === type ? 1 : 0), 0);
  }

  /** Replace the layout. Added modules arrive at full health; removed ones take their HP with them. */
  setModules(cells: ModuleCell[]): void {
    const prevMax = this.stats.maxHull;
    const cooldowns = new Map(this.modules.map((m) => [cellKey(m.x, m.y), m.cooldown]));
    this.modules = cells.map((c) => ({ ...c, cooldown: cooldowns.get(cellKey(c.x, c.y)) ?? 0 }));
    this.stats = computeStats(this.modules);
    this.hull = clamp(this.hull + (this.stats.maxHull - prevMax), 1, this.stats.maxHull);
    this.shield = Math.min(this.shield, this.stats.maxShield);
  }

  moduleWorldPos(m: ModuleCell): Vec {
    return add(this.pos, rotate({ x: m.x * CELL, y: m.y * CELL }, this.angle));
  }

  /** Precise hit test against the module grid. */
  hitTest(p: Vec, pad = 0): boolean {
    const local = rotate(sub(p, this.pos), -this.angle);
    const h = CELL / 2 + pad;
    return this.modules.some((m) => Math.abs(local.x - m.x * CELL) <= h && Math.abs(local.y - m.y * CELL) <= h);
  }

  /** Returns true if this hit destroyed the ship. */
  applyDamage(amount: number, from: Ship | null, now: number): boolean {
    if (this.dead) return false;
    this.shieldDelay = 2.5;
    this.hitFlash = 0.1;
    this.damagedAt = now;
    if (from && from !== this) {
      this.lastAttacker = from;
      this.lastAttackedAt = now;
    }
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount);
      this.shield -= absorbed;
      amount -= absorbed;
    }
    this.hull -= amount;
    if (this.hull <= 0) {
      this.hull = 0;
      this.dead = true;
      return true;
    }
    return false;
  }

  update(dt: number): void {
    const s = this.stats;
    this.angle = wrapAngle(this.angle + clamp(this.control.turn, -1, 1) * s.turnRate * dt);
    const t = clamp(this.control.thrust, -1, 1);
    const a = t >= 0 ? s.accel * t : s.accel * 0.5 * t;
    const f = fromAngle(this.angle);
    this.vel.x += f.x * a * dt;
    this.vel.y += f.y * a * dt;
    const drag = Math.max(0, 1 - SPACE_DRAG * dt);
    this.vel.x *= drag;
    this.vel.y *= drag;
    const sp = len(this.vel);
    if (sp > MAX_SPEED) {
      this.vel.x *= MAX_SPEED / sp;
      this.vel.y *= MAX_SPEED / sp;
    }
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;

    for (const m of this.modules) if (m.cooldown > 0) m.cooldown -= dt;
    if (this.shieldDelay > 0) this.shieldDelay -= dt;
    else this.shield = Math.min(s.maxShield, this.shield + s.shieldRegen * dt);
    this.hitFlash = Math.max(0, this.hitFlash - dt);
  }
}
