import { audio } from '../audio/audio';
import { rng } from '../core/rng';
import { Vec, add, dist, fromAngle, rotate } from '../core/vec';
import { makeAI } from './ai';
import { BALANCE } from './balance';
import type { PlayerBase } from './base';
import type { Game } from './game';
import { HULLS, type HullClass } from './hulls';
import { fittedCost } from './modules';
import { type ModuleCell, type PlacedModule, Ship, copyCell } from './ship';
import type { Cost, Resource } from './types';

/**
 * The player's fleet: ships you design and build at a shipyard of your own, flying with you under simple orders.
 *
 * - follow: keep formation on you, and fight anything that comes at you or them
 * - engage: hunt every hostile within reach of you
 * - hold: stay where you gave the order, and defend that spot
 * - home: go back to the nearest station of yours and wait there
 *
 * Fleet ships patch themselves between fights like yours does. One that's destroyed is lost, but its design stays
 * on file at your shipyards, to be rebuilt for half its materials.
 */
export type FleetOrder = 'follow' | 'engage' | 'hold' | 'home';

export const ORDER_LABEL: Record<FleetOrder, string> = {
  follow: 'Follow me',
  engage: 'Engage at will',
  hold: 'Hold here',
  home: 'Return to station',
};

/** Most ships a fleet can have, however many shipyards there are, and how many each yard adds. */
export const FLEET_MAX = 8;
export const PER_YARD = 2;

const NAMES = ['Ember', 'Kestrel', 'Slow Burn', 'Tinder', 'Wick', 'Halfmoon', 'Last Light', 'Gutter Saint', 'Patchwork', 'Long Odds', 'Brass Nail', 'Quiet Word'];

export interface LostShip {
  name: string;
  hullClass: HullClass;
  design: ModuleCell[];
}

export interface FleetSave {
  order: FleetOrder;
  holdAt: Vec | null;
  ships: { name: string; hullClass: HullClass; design: ModuleCell[]; modules: { x: number; y: number; hp: number; off?: boolean }[]; pos: Vec; angle: number }[];
  lost: LostShip[];
}

export class Fleet {
  ships: Ship[] = [];
  lost: LostShip[] = [];
  order: FleetOrder = 'follow';
  holdAt: Vec | null = null;

  reset(): void {
    this.ships = [];
    this.lost = [];
    this.order = 'follow';
    this.holdAt = null;
  }

  /** How many ships the player can command: two for each working shipyard, up to FLEET_MAX. */
  cap(game: Game): number {
    return Math.min(FLEET_MAX, PER_YARD * game.bases.reduce((n, b) => n + b.count('yard'), 0));
  }

  setOrder(game: Game, order: FleetOrder): void {
    this.order = order;
    if (order === 'hold') this.holdAt = { ...game.player.pos };
    for (const s of this.ships) if (s.ai) s.ai.target = null;
  }

  /** Where the fleet's ships gather when there's nothing to fight. */
  anchor(game: Game): Vec {
    if (this.order === 'hold' && this.holdAt) return this.holdAt;
    if (this.order === 'home') return this.homeBase(game)?.hulk.pos ?? game.player.pos;
    return game.player.pos;
  }

  homeBase(game: Game): PlayerBase | null {
    let best: PlayerBase | null = null;
    for (const b of game.bases) if (!best || dist(b.hulk.pos, game.player.pos) < dist(best.hulk.pos, game.player.pos)) best = b;
    return best;
  }

  /** A fleet ship's place in formation, in world space: rows behind the player, alternating sides. */
  slot(game: Game, ship: Ship): Vec {
    const p = game.player;
    const i = Math.max(0, this.ships.indexOf(ship));
    const row = Math.floor(i / 2) + 1;
    const side = i % 2 ? 1 : -1;
    const gap = 40 + p.stats.radius * 0.6 + ship.stats.radius;
    return add(p.pos, rotate({ x: -row * gap, y: side * (gap * 0.6 + row * 18) }, p.angle));
  }

  /** A new hull of a class, at a station's yard: just a core, parked beside it, for the player to build on. */
  commission(game: Game, base: PlayerBase, hullClass: HullClass, design: ModuleCell[] = [{ x: 0, y: 0, type: 'core' }], name?: string): Ship {
    const s = new Ship(name ?? this.freeName(), 'player', this.berth(base), design);
    s.hullClass = hullClass;
    s.ai = makeAI('escort', base.hulk.pos);
    s.angle = rng.range(-Math.PI, Math.PI);
    this.ships.push(s);
    game.ships.push(s);
    return s;
  }

  /** A spot beside a station for a new or rebuilt ship. */
  private berth(base: PlayerBase): Vec {
    return add(base.hulk.pos, fromAngle(rng.range(0, Math.PI * 2), base.hulk.stats.radius + 120));
  }

  private freeName(): string {
    const taken = new Set([...this.ships.map((s) => s.name), ...this.lost.map((l) => l.name)]);
    const free = NAMES.filter((n) => !taken.has(n));
    return free.length ? rng.pick(free) : `Escort ${this.ships.length + 1}`;
  }

  /** Half the materials of a lost ship's design (MOTH's salvage drones recovered the rest). */
  rebuildCost(l: LostShip): Cost {
    const out: Cost = {};
    for (const c of l.design) {
      for (const [r, n] of Object.entries(fittedCost(c))) out[r as Resource] = (out[r as Resource] ?? 0) + (n ?? 0);
    }
    for (const r of Object.keys(out) as Resource[]) out[r] = Math.ceil((out[r] ?? 0) / 2);
    const hull = HULLS[l.hullClass].cost;
    for (const [r, n] of Object.entries(hull)) out[r as Resource] = (out[r as Resource] ?? 0) + Math.ceil((n ?? 0) / 2);
    return out;
  }

  rebuild(game: Game, base: PlayerBase, i: number): Ship | null {
    const l = this.lost[i];
    if (!l) return null;
    this.lost.splice(i, 1);
    return this.commission(game, base, l.hullClass, l.design, l.name);
  }

  update(game: Game, dt: number): void {
    for (const s of this.ships) {
      if (s.dead) continue;
      if (s.damaged && game.time - s.damagedAt > BALANCE.repairDelay) s.heal(s.stats.maxHull * BALANCE.repairRate * dt);
      // Left far behind (a long run, a respawn): it catches up out of sight.
      if (this.order !== 'hold' && this.order !== 'home' && !game.player.dead && dist(s.pos, game.player.pos) > 6000) {
        s.pos = add(game.player.pos, fromAngle(game.player.angle + Math.PI + rng.range(-0.5, 0.5), 1400));
        s.vel = { ...game.player.vel };
      }
    }
  }

  /** A fleet ship destroyed: its design goes on file for a rebuild. */
  shipLost(game: Game, s: Ship): void {
    this.ships = this.ships.filter((o) => o !== s);
    this.lost.push({ name: s.name, hullClass: s.hullClass, design: s.design.map(copyCell) });
    audio.sfx('alarm');
    game.msg(`The ${s.name} is lost. Its design is on file at your shipyards: a rebuild costs half.`, '#ff4d5e');
  }

  /** A fleet ship's module knocked out: the player hears about it (now and then). */
  modulesDown(game: Game, s: Ship, down: PlacedModule[]): void {
    if (!this.ships.includes(s)) return;
    game.warn(`fleet-${s.id}`, `The ${s.name} is taking hits: its ${down[0].type === 'core' ? 'core' : 'modules'} are going dark.`, '#ff9a5e', 12);
  }

  /** After the player respawns: the fleet regroups on them. */
  regroup(game: Game): void {
    for (const s of this.ships) {
      s.pos = add(game.player.pos, fromAngle(rng.range(0, Math.PI * 2), 200 + s.stats.radius));
      s.vel = { x: 0, y: 0 };
      s.restore();
      if (s.ai) s.ai.target = null;
    }
    if (this.order === 'hold') this.order = 'follow';
  }

  save(): FleetSave {
    return {
      order: this.order,
      holdAt: this.holdAt,
      ships: this.ships.filter((s) => !s.dead).map((s) => ({ name: s.name, hullClass: s.hullClass, design: s.design, modules: s.saveState(), pos: { ...s.pos }, angle: s.angle })),
      lost: this.lost,
    };
  }

  load(game: Game, d: FleetSave | undefined): void {
    this.reset();
    if (!d) return;
    this.order = d.order ?? 'follow';
    this.holdAt = d.holdAt ?? null;
    this.lost = d.lost ?? [];
    for (const e of d.ships ?? []) {
      const s = new Ship(e.name, 'player', e.pos, e.design);
      s.hullClass = e.hullClass ?? 0;
      s.angle = e.angle ?? 0;
      s.setAttached(e.modules);
      s.ai = makeAI('escort', e.pos);
      this.ships.push(s);
      game.ships.push(s);
    }
  }
}
