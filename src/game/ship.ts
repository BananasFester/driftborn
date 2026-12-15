import { Vec, vec, add, rotate, sub, fromAngle, len, clamp, wrapAngle } from '../core/vec';
import { CELL, GRID_LIMIT, MAX_SPEED, SPACE_DRAG } from './constants';
import { defOf, weaponDps, type Mk } from './modules';
import type { FactionId, ModuleType } from './types';
import type { AIState } from './ai';
import type { TemplateId } from './templates';

export interface ModuleCell {
  x: number;
  y: number;
  type: ModuleType;
  /** Refit level (Mk II, Mk III); absent means Mk I. */
  mk?: Mk;
}

/** A plain copy of a cell (no hit points or cooldown), keeping its refit level. */
export const copyCell = ({ x, y, type, mk }: ModuleCell): ModuleCell => (mk && mk > 1 ? { x, y, type, mk } : { x, y, type });

/** A module's full hit points, at its refit level. */
export const maxHp = (c: ModuleCell): number => defOf(c).hp;

export interface PlacedModule extends ModuleCell {
  /** Hit points left. At 0 the module is destroyed and breaks off. */
  hp: number;
  cooldown: number;
  /** The cooldown the module's last shot set (NPCs reload slower than the weapon's own), for the turret's recoil. */
  fired?: number;
  /** Render-only: current turret heading in ship-local radians. */
  turret?: number;
  /**
   * A beam weapon mid-pulse: seconds left, the beam's heading (world radians), and the damage burnt in since the
   * last tick (see updateBeams).
   */
  pulse?: { left: number; angle: number; acc: number; tick: number };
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
    const d = defOf(c);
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
      dps += weaponDps(d.weapon);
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

/** The keys of the cells that link back to the core through edge-adjacent modules. */
function reachable(cells: ModuleCell[]): Set<string> {
  const set = new Set(cells.map((c) => cellKey(c.x, c.y)));
  const seen = new Set<string>();
  if (!set.has(cellKey(0, 0))) return seen;
  seen.add(cellKey(0, 0));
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
  return seen;
}

/** True when every module links back to the core through edge-adjacent modules. */
export function isConnected(cells: ModuleCell[]): boolean {
  return reachable(cells).size === new Set(cells.map((c) => cellKey(c.x, c.y))).size;
}

const sameCell = (a: ModuleCell, x: number, y: number) => a.x === x && a.y === y;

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
  /**
   * The ship as designed: every module fitted, whether or not it's still attached. Build mode edits it, saves
   * keep it, and a station rebuilds what's missing from it.
   */
  design: ModuleCell[] = [];
  /** The modules still attached, each with its own hit points. Always connected to the core. */
  modules: PlacedModule[] = [];
  /** Computed from the attached modules, except `maxHull`, which counts the whole design. */
  stats: ShipStats;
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
  /** Where its beams sweep to: the target itself, without the lead its guns need (set each time it fires). */
  beamAim: Vec | null = null;
  /** Set by quests so a ship is never despawned or counted against population caps. */
  questTag: string | null = null;
  /** A raider the player disarmed: it's running for home and already counts as beaten (see Game.modulesLost). */
  routed = false;
  /** Spawned out in the Deep (by the spawner or a site): culled once far from the player. */
  roamer = false;
  /** A flagship (see TemplateDef.elite): it carries a rare blueprint. */
  elite = false;
  /** Launched by a brood ship: it carries nothing worth salvaging. */
  drone = false;
  /** The design it was built from, for NPCs (see templates.ts). */
  template: TemplateId | null = null;

  constructor(name: string, faction: FactionId, pos: Vec, cells: ModuleCell[]) {
    this.name = name;
    this.faction = faction;
    this.pos = { ...pos };
    this.design = cells.map(copyCell);
    this.modules = this.design.map((c) => ({ ...c, hp: maxHp(c), cooldown: Math.random() * 0.5 }));
    this.stats = this.computeStats();
    this.shield = this.stats.maxShield;
  }

  /** Hit points left across the attached modules. */
  get hull(): number {
    return this.modules.reduce((n, m) => n + m.hp, 0);
  }

  /** The attached modules' cells. */
  get cells(): ModuleCell[] {
    return this.modules.map(copyCell);
  }

  /** Designed modules that have been shot off. */
  get missing(): ModuleCell[] {
    return this.design.filter((c) => !this.moduleAt(c.x, c.y));
  }

  /** True if any attached module is below full health. */
  get damaged(): boolean {
    return this.modules.some((m) => m.hp < maxHp(m));
  }

  moduleAt(x: number, y: number): PlacedModule | undefined {
    return this.modules.find((m) => sameCell(m, x, y));
  }

  designAt(x: number, y: number): ModuleCell | undefined {
    return this.design.find((c) => sameCell(c, x, y));
  }

  /** How many of a module the design has (shot-off ones included). */
  count(type: ModuleType): number {
    return this.design.reduce((n, m) => n + (m.type === type ? 1 : 0), 0);
  }

  private computeStats(): ShipStats {
    const s = computeStats(this.modules);
    s.maxHull = this.design.reduce((n, c) => n + maxHp(c), 0);
    return s;
  }

  private refresh(): void {
    this.stats = this.computeStats();
    this.shield = Math.min(this.shield, this.stats.maxShield);
  }

  /**
   * Replace the whole layout, design and attached modules alike. Modules already attached keep their hit
   * points; new ones arrive at full health.
   */
  setModules(cells: ModuleCell[]): void {
    const old = new Map(this.modules.map((m) => [cellKey(m.x, m.y), m]));
    this.design = cells.map(copyCell);
    this.modules = this.design.map((c) => {
      const prev = old.get(cellKey(c.x, c.y));
      return prev && prev.type === c.type && (prev.mk ?? 1) === (c.mk ?? 1) ? prev : { ...c, hp: maxHp(c), cooldown: 0 };
    });
    this.refresh();
  }

  /**
   * Set which modules are attached, and their hit points (from a save). Entries outside the design, or cut off
   * from the core, are dropped.
   */
  setAttached(state: { x: number; y: number; hp: number }[]): void {
    const hp = new Map(state.map((m) => [cellKey(m.x, m.y), m.hp]));
    const kept = this.design.filter((c) => hp.has(cellKey(c.x, c.y)));
    const linked = reachable(kept);
    this.modules = kept
      .filter((c) => linked.has(cellKey(c.x, c.y)))
      .map((c) => ({ ...c, hp: clamp(hp.get(cellKey(c.x, c.y))!, 1, maxHp(c)), cooldown: 0 }));
    if (!this.moduleAt(0, 0)) this.restore();
    this.refresh();
  }

  /** Fit a module: added to the design and attached at full health (a shot-off one is rebuilt in place). */
  fit(cell: ModuleCell): void {
    if (!this.designAt(cell.x, cell.y)) this.design.push(copyCell(cell));
    const c = this.designAt(cell.x, cell.y)!;
    if (!this.moduleAt(cell.x, cell.y)) this.modules.push({ ...c, hp: maxHp(c), cooldown: 0 });
    this.refresh();
  }

  /** Refit a module to a new level, design and attached module alike: it comes out of the yard at full health. */
  refit(x: number, y: number, mk: Mk): void {
    const c = this.designAt(x, y);
    if (!c) return;
    if (mk > 1) c.mk = mk;
    else delete c.mk;
    const m = this.moduleAt(x, y);
    if (m) {
      if (mk > 1) m.mk = mk;
      else delete m.mk;
      m.hp = maxHp(m);
    }
    this.refresh();
  }

  /** Take a module out of the design (and off the ship, if it's still attached). */
  unfit(x: number, y: number): void {
    this.design = this.design.filter((c) => !sameCell(c, x, y));
    this.modules = this.modules.filter((m) => !sameCell(m, x, y));
    this.refresh();
  }

  /** Every designed module attached and at full health. */
  restore(): void {
    const cd = new Map(this.modules.map((m) => [cellKey(m.x, m.y), m.cooldown]));
    this.modules = this.design.map((c) => ({ ...c, hp: maxHp(c), cooldown: cd.get(cellKey(c.x, c.y)) ?? 0 }));
    this.refresh();
  }

  /** Scale every attached module's hit points to a share of its maximum. */
  setHealth(frac: number): void {
    for (const m of this.modules) m.hp = Math.max(1, maxHp(m) * frac);
  }

  /**
   * Patch damaged modules with `amount` hit points, shared out by each module's size; nothing is rebuilt.
   * Returns the hit points used.
   */
  heal(amount: number): number {
    const hurt = this.modules.filter((m) => m.hp < maxHp(m));
    const total = hurt.reduce((n, m) => n + maxHp(m), 0);
    let used = 0;
    for (const m of hurt) {
      const max = maxHp(m);
      const add = Math.min(max - m.hp, (amount * max) / total);
      m.hp += add;
      used += add;
    }
    return used;
  }

  /** Hit points missing from the attached modules. */
  get wear(): number {
    return this.modules.reduce((n, m) => n + maxHp(m) - m.hp, 0);
  }

  /**
   * A station's repair, paid for out of `credits`: damaged modules are patched first (`perHp` credits a hit
   * point), then missing ones rebuilt at `price` each, nearest the core first, while the money lasts. Returns
   * the credits spent.
   */
  repairWith(credits: number, perHp: number, price: (cell: ModuleCell) => number): number {
    let spent = 0;
    // Patch everything, or share out what there is.
    if (this.wear > 0) spent += this.heal(credits / perHp) * perHp;
    for (;;) {
      const next = this.missing
        .filter((c) => DIRS.some(([dx, dy]) => this.moduleAt(c.x + dx, c.y + dy)))
        .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))[0];
      if (!next || spent + price(next) > credits + 1e-6) break;
      this.modules.push({ ...next, hp: maxHp(next), cooldown: 0 });
      spent += price(next);
    }
    this.refresh();
    return spent;
  }

  moduleWorldPos(m: ModuleCell): Vec {
    return add(this.pos, rotate({ x: m.x * CELL, y: m.y * CELL }, this.angle));
  }

  /** The module under a world point, if any (passing over those in `skip`). */
  moduleUnder(p: Vec, pad = 0, skip?: Set<PlacedModule>): PlacedModule | null {
    const local = rotate(sub(p, this.pos), -this.angle);
    const h = CELL / 2 + pad;
    let best: PlacedModule | null = null;
    let bd = Infinity;
    for (const m of this.modules) {
      if (skip?.has(m)) continue;
      const dx = Math.abs(local.x - m.x * CELL);
      const dy = Math.abs(local.y - m.y * CELL);
      if (dx > h || dy > h) continue;
      if (dx + dy < bd) {
        bd = dx + dy;
        best = m;
      }
    }
    return best;
  }

  /**
   * The first module a round travelling from `a` to `b` this frame runs into, and where, if any. Fast rounds
   * cross a whole cell in a frame, so the path is walked in short steps rather than tested only where it ends.
   */
  moduleHit(a: Vec, b: Vec, pad = 0, skip?: Set<PlacedModule>): { module: PlacedModule; at: Vec } | null {
    const steps = Math.max(1, Math.ceil(len(sub(b, a)) / 4));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const m = this.moduleUnder(at, pad, skip);
      if (m) return { module: m, at };
    }
    return null;
  }

  /** The attached module nearest a world point. */
  moduleNear(p: Vec): PlacedModule {
    let best = this.modules[0];
    let bd = Infinity;
    for (const m of this.modules) {
      const d = len(sub(this.moduleWorldPos(m), p));
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  /**
   * Damage one module (after the shield takes its share). A module brought to 0 breaks off, and so does
   * anything that was attached through it. The ship dies with its core. Overkill on a module is lost.
   * Returns the modules that broke off (the core last, if it went).
   */
  applyDamage(amount: number, from: Ship | null, now: number, at: PlacedModule | null): PlacedModule[] {
    if (this.dead) return [];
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
    const m = at && this.modules.includes(at) ? at : this.moduleNear(this.pos);
    if (amount <= 0 || !m) return [];
    m.hp -= amount;
    if (m.hp > 0) return [];
    m.hp = 0;
    if (m.type === 'core') {
      this.dead = true;
      const lost = this.modules.filter((o) => o !== m);
      this.modules = [];
      return [...lost, m];
    }
    const rest = this.modules.filter((o) => o !== m);
    const linked = reachable(rest);
    const lost = [m, ...rest.filter((o) => !linked.has(cellKey(o.x, o.y)))];
    this.modules = rest.filter((o) => linked.has(cellKey(o.x, o.y)));
    this.refresh();
    return lost;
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
