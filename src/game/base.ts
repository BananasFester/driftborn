import { audio } from '../audio/audio';
import { rng } from '../core/rng';
import { Vec, add, dist, fromAngle } from '../core/vec';
import { makeAI, staggerWingmen } from './ai';
import { BALANCE } from './balance';
import { Station } from './entities';
import type { Game } from './game';
import { type ModuleCell, Ship } from './ship';
import { deepGroup, reaverPack, spawnGroup } from './spawner';
import { CARGO_RESOURCES, type CargoResource, type ModuleType } from './types';
import { inDrift, tierAt } from './universe';

/**
 * Stations of the player's own. Each is a Ship that never moves (`anchored`), built from station modules on its
 * own grid, with a Station entry beside it for docking. A station is a home base: dock, repair, save and respawn
 * there, keep cargo in its storage (builds docked there draw on it), and let its refinery and mining drones earn
 * while you're out. Its hub can be battered down but never destroyed. Raiders come for it now and then, only
 * while you're near enough to see it.
 */

/** Credits for a charter: the first costs this, and each one after costs `CHARTER_STEP` more. */
export const CHARTER_PRICE = 1500;
export const CHARTER_STEP = 1000;
/** A new station must be this far from any other station. */
export const FOUND_CLEARANCE = 2500;
/** Seconds between raids on a station, counted only while the player is within RAID_WATCH of it. */
const RAID_EVERY: [number, number] = [300, 480];
const RAID_WATCH = 5000;
/** Drones fly only while the player is this close (they're for show: the bay's yield is counted either way). */
const DRONE_WATCH = 5000;
/** Your ships this close to a station with a repair bay are patched while they wait. */
export const BAY_REACH = 700;

const NAMES = ['Lantern\'s Rest', 'Second Chance', 'Cinder Hold', 'Moth\'s Nest', 'Driftwood', 'Hearthstone', 'Low Ember', 'Stillwater', 'Kettle Rock', 'Far Lamp'];

export interface BaseSave {
  id: string;
  name: string;
  pos: Vec;
  design: ModuleCell[];
  modules: { x: number; y: number; hp: number; off?: boolean }[];
  storage: Record<CargoResource, number>;
  bank: number;
  raidIn: number;
}

export class PlayerBase {
  readonly id: string;
  name: string;
  readonly hulk: Ship;
  readonly dock: Station;
  storage: Record<CargoResource, number> = { scrap: 0, ore: 0, crystal: 0, voidglass: 0 };
  /** Credits the refinery has made, paid out when the player docks. */
  bank = 0;
  raidIn = rng.range(RAID_EVERY[0], RAID_EVERY[1]);
  private refineAcc = 0;
  private mineAcc = 0;
  private drones: Ship[] = [];
  private droneWait = 0;

  constructor(id: string, name: string, pos: Vec, design: ModuleCell[]) {
    this.id = id;
    this.name = name;
    this.hulk = new Ship(name, 'player', pos, design);
    this.hulk.anchored = true;
    this.hulk.ai = makeAI('station', pos);
    this.dock = new Station({
      id,
      name,
      faction: 'player',
      pos: this.hulk.pos,
      radius: 60,
      weapon: null,
      offers: [],
      blurb: 'Your own station.',
    });
    this.dock.hulk = this.hulk;
    this.syncDock();
  }

  /** Working modules of a type. */
  count(type: ModuleType): number {
    let n = 0;
    for (const m of this.hulk.modules) if (m.type === type) n++;
    return n;
  }

  /** Storage room, from the hub and silos (knocked-out silos still hold what's in them). */
  get capacity(): number {
    return this.hulk.stats.cargo;
  }

  get stored(): number {
    return CARGO_RESOURCES.reduce((n, r) => n + this.storage[r], 0);
  }

  get free(): number {
    return Math.max(0, this.capacity - this.stored);
  }

  /** Put cargo into storage, as much as fits. Returns how much went in. */
  deposit(r: CargoResource, n: number): number {
    const k = Math.max(0, Math.min(n, this.free));
    this.storage[r] += k;
    return k;
  }

  private syncDock(): void {
    this.dock.radius = Math.max(40, this.hulk.stats.radius * 0.7);
    this.dock.name = this.name;
    this.hulk.name = this.name;
  }

  rename(name: string): void {
    this.name = name;
    this.syncDock();
  }

  update(game: Game, dt: number): void {
    const h = this.hulk;
    this.syncDock();
    // The hub's crews patch everything once the shooting stops: quicker with repair bays.
    if (game.time - h.damagedAt > 8 && h.damaged) h.heal(h.stats.maxHull * 0.01 * (1 + this.count('repairbay')) * dt);

    // Refineries smelt ore (or crystal, if there's no ore) into credits.
    const ref = this.count('refinery');
    if (ref > 0) {
      this.refineAcc += ref * dt;
      while (this.refineAcc >= 1.2) {
        this.refineAcc -= 1.2;
        if (this.storage.ore > 0) {
          this.storage.ore--;
          this.bank += 5;
        } else if (this.storage.crystal > 0 && rng.chance(0.4)) {
          this.storage.crystal--;
          this.bank += 14;
        }
      }
    }

    // Drone bays fill storage with ore, and a little crystal.
    const bays = this.count('dronebay');
    if (bays > 0 && this.free > 0) {
      this.mineAcc += bays * 0.5 * dt;
      while (this.mineAcc >= 1) {
        this.mineAcc -= 1;
        this.deposit(rng.chance(0.08) ? 'crystal' : 'ore', 1);
      }
    }
    this.flyDrones(game, bays, dt);

    // Repair bays patch your ships waiting nearby (not while they're being shot at).
    const rb = Math.min(2, this.count('repairbay'));
    if (rb > 0) {
      for (const s of [game.player, ...game.fleet.ships]) {
        if (s.dead || !s.damaged || game.time - s.damagedAt < 3 || dist(s.pos, h.pos) > BAY_REACH + h.stats.radius) continue;
        s.heal(s.stats.maxHull * 0.03 * rb * dt);
      }
    }

    // Raids, while the player is near enough to see them coming.
    if (!game.player.dead && dist(game.player.pos, h.pos) < RAID_WATCH) {
      this.raidIn -= dt;
      if (this.raidIn <= 0) {
        this.raidIn = rng.range(RAID_EVERY[0], RAID_EVERY[1]);
        this.raid(game);
      }
    }
  }

  /** The drones a station's bays keep flying, for show: they cut rocks nearby while the player is close. */
  private flyDrones(game: Game, bays: number, dt: number): void {
    this.drones = this.drones.filter((d) => !d.dead);
    const near = !game.player.dead && dist(game.player.pos, this.hulk.pos) < DRONE_WATCH;
    if (!near) {
      for (const d of this.drones) d.dead = true;
      this.drones = [];
      return;
    }
    while (this.drones.length > bays) this.drones.pop()!.dead = true;
    this.droneWait -= dt;
    if (this.drones.length >= bays || this.droneWait > 0) return;
    this.droneWait = 6;
    const bay = this.hulk.modules.find((m) => m.type === 'dronebay');
    const at = bay ? this.hulk.moduleWorldPos(bay) : this.hulk.pos;
    const d = new Ship(`${this.name} drone`, 'player', at, [
      { x: 0, y: 0, type: 'core' },
      { x: 1, y: 0, type: 'miner' },
      { x: -1, y: 0, type: 'thruster' },
    ]);
    d.ai = makeAI('drone', this.hulk.pos);
    d.ai.roam = 1600;
    d.drone = true;
    d.angle = rng.range(-Math.PI, Math.PI);
    game.ships.push(d);
    this.drones.push(d);
  }

  /** A raid: a group like the ones roaming nearby, sent at the station from out of sight. */
  private raid(game: Game): void {
    const h = this.hulk;
    const pos = add(h.pos, fromAngle(rng.range(0, Math.PI * 2), 2600));
    const deep = !inDrift(h.pos);
    const group = deep
      ? deepGroup(tierAt(h.pos), game.flags.rustAwake ? 0.35 : 0)
      : { faction: 'reavers' as const, templates: reaverPack(game.flags.act1Complete ? 'packs' : 'pairs', !!game.flags.rustAwake), role: 'raider' as const };
    const ships = spawnGroup(game, group.templates, group.faction, pos, 0, 130, group.role);
    if (group.faction === 'reavers') staggerWingmen(ships, BALANCE.wingmanWait);
    for (const s of ships) {
      s.roamer = deep;
      s.ai!.home = { ...h.pos };
      s.ai!.target = h;
      s.ai!.aggroRange = Math.max(s.ai!.aggroRange, 2800);
    }
    audio.sfx('comm');
    game.msg(`MOTH: Contacts inbound on ${this.name}. ${group.faction === 'rust' ? 'Rust.' : group.faction === 'cartographers' ? 'Sentinels.' : 'Raiders.'} They want the station.`, '#ff9a5e');
  }

  save(): BaseSave {
    return {
      id: this.id,
      name: this.name,
      pos: { ...this.hulk.pos },
      design: this.hulk.design,
      modules: this.hulk.saveState(),
      storage: { ...this.storage },
      bank: Math.floor(this.bank),
      raidIn: this.raidIn,
    };
  }

  static load(d: BaseSave): PlayerBase {
    const b = new PlayerBase(d.id, d.name, d.pos, d.design);
    b.hulk.setAttached(d.modules);
    b.storage = Object.assign({ scrap: 0, ore: 0, crystal: 0, voidglass: 0 }, d.storage);
    b.bank = d.bank ?? 0;
    b.raidIn = d.raidIn ?? b.raidIn;
    return b;
  }
}

/** A name for a new station that none of the player's others has. */
export function baseName(taken: string[]): string {
  const free = NAMES.filter((n) => !taken.includes(n));
  return free.length ? rng.pick(free) : `Station ${taken.length + 1}`;
}
