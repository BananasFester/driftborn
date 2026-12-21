import { Vec, vec, add, rotate, sub, fromAngle, len, clamp, wrapAngle } from '../core/vec';
import { CELL, GRID_LIMIT, MAX_SPEED, SPACE_DRAG } from './constants';
import { BALANCE } from './balance';
import { defOf, weaponDps, type Mk } from './modules';
import type { FactionId, ModuleType } from './types';
import type { AIState } from './ai';
import type { TemplateId } from './templates';
import { HULLS, STATION_LIMIT, type HullClass } from './hulls';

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
  /**
   * Hit points left. At 0 the module is knocked offline: it stays on the ship, scorched, and does nothing until
   * it's patched back up to `BALANCE.onlineAt` of its hit points.
   */
  hp: number;
  /** Knocked out (see Ship.offline). */
  down?: boolean;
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

/** A free cell inside the build grid (out to `limit` cells from the core) that touches an existing module. */
export function canAttach(cells: ModuleCell[], x: number, y: number, limit = GRID_LIMIT): boolean {
  if (Math.abs(x) > limit || Math.abs(y) > limit) return false;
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
  /** The working modules, each with its own hit points. Everything the ship does comes from these. */
  modules: PlacedModule[] = [];
  /**
   * Modules knocked out: still bolted on (they're hit, drawn and carry cargo), but they add nothing until
   * they're patched back up. A hit on one carries on into the module behind it, towards the core.
   */
  offline: PlacedModule[] = [];
  /** Computed from the working modules, except `maxHull` (the whole design) and `cargo` (offline holds still hold). */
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
  /** How big a frame it has (see hulls.ts): its build grid. */
  hullClass: HullClass = 0;
  /** A station (one of the player's): it never moves, and its hub can't be destroyed. */
  anchored = false;

  constructor(name: string, faction: FactionId, pos: Vec, cells: ModuleCell[]) {
    this.name = name;
    this.faction = faction;
    this.pos = { ...pos };
    this.design = cells.map(copyCell);
    this.modules = this.design.map((c) => ({ ...c, hp: maxHp(c), cooldown: Math.random() * 0.5 }));
    this.stats = this.computeStats();
    this.shield = this.stats.maxShield;
  }

  /** How far from the core the ship can be built out, in cells. */
  get gridLimit(): number {
    return this.anchored ? STATION_LIMIT : HULLS[this.hullClass].limit;
  }

  /** Hit points left across every module, offline ones included. */
  get hull(): number {
    let n = 0;
    for (const m of this.modules) n += m.hp;
    for (const m of this.offline) n += m.hp;
    return n;
  }

  /** Every module on the ship, working or not. */
  get parts(): PlacedModule[] {
    return this.offline.length ? [...this.modules, ...this.offline] : this.modules;
  }

  /** The design's cells (every module is always attached). */
  get cells(): ModuleCell[] {
    return this.design.map(copyCell);
  }

  /** True if any module is below full health. */
  get damaged(): boolean {
    return this.offline.length > 0 || this.modules.some((m) => m.hp < maxHp(m));
  }

  /** A working module at a cell. */
  moduleAt(x: number, y: number): PlacedModule | undefined {
    return this.modules.find((m) => sameCell(m, x, y));
  }

  /** Any module at a cell, working or offline. */
  partAt(x: number, y: number): PlacedModule | undefined {
    return this.moduleAt(x, y) ?? this.offline.find((m) => sameCell(m, x, y));
  }

  /** True while the module is still on this ship (working or offline). */
  holds(m: PlacedModule): boolean {
    return this.modules.includes(m) || this.offline.includes(m);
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
    // A knocked-out hold still holds what's in it, so nothing spills.
    s.cargo = this.design.reduce((n, c) => n + (defOf(c).cargo ?? 0), 0);
    return s;
  }

  private refresh(): void {
    this.stats = this.computeStats();
    this.shield = Math.min(this.shield, this.stats.maxShield);
    this.depth = null;
  }

  /** Steps from each cell to the core through the design (see inward). Rebuilt when the layout changes. */
  private depth: Map<string, number> | null = null;

  /**
   * Where a hit on an offline module carries on to: its neighbour one step nearer the core (a working one if
   * there's a choice). The core is never offline, so a chain of these always ends somewhere that can take it.
   */
  private inward(m: PlacedModule): PlacedModule | null {
    if (!this.depth) {
      const set = new Set(this.design.map((c) => cellKey(c.x, c.y)));
      const depth = new Map<string, number>([[cellKey(0, 0), 0]]);
      const queue: [number, number][] = [[0, 0]];
      for (let i = 0; i < queue.length; i++) {
        const [x, y] = queue[i];
        const d = depth.get(cellKey(x, y))!;
        for (const [dx, dy] of DIRS) {
          const k = cellKey(x + dx, y + dy);
          if (set.has(k) && !depth.has(k)) {
            depth.set(k, d + 1);
            queue.push([x + dx, y + dy]);
          }
        }
      }
      this.depth = depth;
    }
    const here = this.depth.get(cellKey(m.x, m.y)) ?? 1;
    let best: PlacedModule | null = null;
    for (const [dx, dy] of DIRS) {
      const n = this.partAt(m.x + dx, m.y + dy);
      if (!n || (this.depth.get(cellKey(n.x, n.y)) ?? 99) >= here) continue;
      if (!best || (best.down && !n.down)) best = n;
    }
    return best ?? this.moduleAt(0, 0) ?? null;
  }

  /**
   * Replace the whole layout, design and attached modules alike. Modules already attached keep their hit
   * points; new ones arrive at full health.
   */
  setModules(cells: ModuleCell[]): void {
    const old = new Map(this.parts.map((m) => [cellKey(m.x, m.y), m]));
    this.design = cells.map(copyCell);
    const all = this.design.map((c) => {
      const prev = old.get(cellKey(c.x, c.y));
      return prev && prev.type === c.type && (prev.mk ?? 1) === (c.mk ?? 1) ? prev : { ...c, hp: maxHp(c), cooldown: 0 };
    });
    this.modules = all.filter((m) => !m.down);
    this.offline = all.filter((m) => m.down);
    this.refresh();
  }

  /**
   * Set the modules' hit points (from a save): `off` marks one knocked out. A designed module the save doesn't
   * list (older saves dropped modules that had been shot off) comes back offline, at 0.
   */
  setAttached(state: { x: number; y: number; hp: number; off?: boolean }[]): void {
    const saved = new Map(state.map((m) => [cellKey(m.x, m.y), m]));
    this.modules = [];
    this.offline = [];
    for (const c of this.design) {
      const s = saved.get(cellKey(c.x, c.y));
      const down = (c.x !== 0 || c.y !== 0) && (!s || !!s.off);
      const hp = s ? clamp(s.hp, down ? 0 : 1, maxHp(c)) : 0;
      const m: PlacedModule = { ...c, hp, cooldown: 0 };
      if (down) {
        m.down = true;
        this.offline.push(m);
      } else this.modules.push(m);
    }
    if (!this.moduleAt(0, 0)) this.restore();
    this.refresh();
  }

  /** What a save keeps of each module: its hit points, and whether it's knocked out. */
  saveState(): { x: number; y: number; hp: number; off?: boolean }[] {
    return this.parts.map(({ x, y, hp, down }) => (down ? { x, y, hp, off: true } : { x, y, hp }));
  }

  /** Fit a module: added to the design and attached at full health. */
  fit(cell: ModuleCell): void {
    if (!this.designAt(cell.x, cell.y)) this.design.push(copyCell(cell));
    const c = this.designAt(cell.x, cell.y)!;
    if (!this.partAt(cell.x, cell.y)) this.modules.push({ ...c, hp: maxHp(c), cooldown: 0 });
    this.refresh();
  }

  /** Refit a module to a new level, design and attached module alike: it comes out of the yard at full health. */
  refit(x: number, y: number, mk: Mk): void {
    const c = this.designAt(x, y);
    if (!c) return;
    if (mk > 1) c.mk = mk;
    else delete c.mk;
    const m = this.partAt(x, y);
    if (m) {
      if (mk > 1) m.mk = mk;
      else delete m.mk;
      m.hp = maxHp(m);
      this.bringOnline(m);
    }
    this.refresh();
  }

  /** Take a module out of the design (and off the ship). */
  unfit(x: number, y: number): void {
    this.design = this.design.filter((c) => !sameCell(c, x, y));
    this.modules = this.modules.filter((m) => !sameCell(m, x, y));
    this.offline = this.offline.filter((m) => !sameCell(m, x, y));
    this.refresh();
  }

  /** Every designed module working and at full health. */
  restore(): void {
    const cd = new Map(this.parts.map((m) => [cellKey(m.x, m.y), m.cooldown]));
    this.modules = this.design.map((c) => ({ ...c, hp: maxHp(c), cooldown: cd.get(cellKey(c.x, c.y)) ?? 0 }));
    this.offline = [];
    this.refresh();
  }

  /** Scale every module's hit points to a share of its maximum (all working). */
  setHealth(frac: number): void {
    for (const m of [...this.offline]) this.bringOnline(m);
    for (const m of this.modules) m.hp = Math.max(1, maxHp(m) * frac);
    this.refresh();
  }

  private bringOnline(m: PlacedModule): void {
    if (!m.down) return;
    delete m.down;
    this.offline = this.offline.filter((o) => o !== m);
    this.modules.push(m);
  }

  /**
   * Patch damaged modules with `amount` hit points, shared out by each module's size. An offline module comes
   * back online once it's patched to `BALANCE.onlineAt` of its hit points. Returns the hit points used.
   */
  heal(amount: number): number {
    const hurt = this.parts.filter((m) => m.hp < maxHp(m));
    const total = hurt.reduce((n, m) => n + maxHp(m), 0);
    let used = 0;
    let woke = false;
    for (const m of hurt) {
      const max = maxHp(m);
      const add = Math.min(max - m.hp, (amount * max) / total);
      m.hp += add;
      used += add;
      if (m.down && m.hp >= max * BALANCE.onlineAt - 1e-6) {
        this.bringOnline(m);
        woke = true;
      }
    }
    if (woke) this.refresh();
    return used;
  }

  /** Hit points missing across every module. */
  get wear(): number {
    return this.parts.reduce((n, m) => n + maxHp(m) - m.hp, 0);
  }

  /** A station's repair, paid for out of `credits` at `perHp` a hit point. Returns the credits spent. */
  repairWith(credits: number, perHp: number): number {
    return this.wear > 0 ? this.heal(credits / perHp) * perHp : 0;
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
    for (const m of this.parts) {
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

  /** The module (working or offline) nearest a world point. */
  moduleNear(p: Vec): PlacedModule {
    let best = this.modules[0];
    let bd = Infinity;
    for (const m of this.parts) {
      const d = len(sub(this.moduleWorldPos(m), p));
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  /**
   * Damage one module (after the shield takes its share). A hit on an offline module carries on into the
   * module behind it, towards the core, at `BALANCE.passThrough` of its strength. A module brought to 0 is knocked offline (it stays on the ship); the
   * ship dies with its core. Overkill on a module is lost. Returns the modules knocked out (the core, if it went).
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
    let m: PlacedModule | null = at && this.holds(at) ? at : this.moduleNear(this.pos);
    if (m?.down) amount *= BALANCE.passThrough;
    for (let i = 0; m?.down && i < 64; i++) m = this.inward(m);
    if (amount <= 0 || !m || m.down) return [];
    m.hp -= amount;
    if (m.hp > 0) return [];
    m.hp = 0;
    if (m.x === 0 && m.y === 0) {
      // A station's hub is never destroyed: battered down to its last plate, it holds on until it's patched.
      if (this.anchored) {
        m.hp = 1;
        return [];
      }
      this.dead = true;
      return [m];
    }
    m.down = true;
    m.pulse = undefined;
    this.modules = this.modules.filter((o) => o !== m);
    this.offline.push(m);
    this.refresh();
    return [m];
  }

  update(dt: number): void {
    const s = this.stats;
    if (this.anchored) {
      this.vel.x = this.vel.y = 0;
      for (const m of this.modules) if (m.cooldown > 0) m.cooldown -= dt;
      if (this.shieldDelay > 0) this.shieldDelay -= dt;
      else this.shield = Math.min(s.maxShield, this.shield + s.shieldRegen * dt);
      this.hitFlash = Math.max(0, this.hitFlash - dt);
      return;
    }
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
