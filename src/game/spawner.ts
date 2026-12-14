import { Vec, add, dist, fromAngle } from '../core/vec';
import { BIOMES, inDrift, regionAt, tierAt } from './universe';
import { rng } from '../core/rng';
import { makeAI, staggerWingmen, AIRole } from './ai';
import { BALANCE } from './balance';
import { WORLD_RADIUS } from './constants';
import type { Game } from './game';
import { Ship } from './ship';
import { TemplateId, template } from './templates';
import type { FactionId } from './types';

const NAMES: Partial<Record<FactionId, string[]>> = {
  reavers: ['Knifewing', 'Blackfin', 'Grinder', "Hangman's Due", 'Tallow', 'Red Mercy', 'Scald', 'Gutterhawk', 'Last Laugh', 'Cinderjaw'],
  guild: ['Pickaxe', 'Ore Mule', 'Slow Mary', 'Deep Vein', 'Old Grit', 'Hauler Nine', 'Patience', 'Copper Kettle'],
  rust: ['Husk', 'Hollow Thing', 'Shell', 'Revenant Hull', 'Thing That Was Ship'],
  cartographers: ['Meridian', 'Plumb Line', 'Azimuth', 'Parallax', 'Datum', 'Isobar', 'Transit', 'Vigil'],
};

export function spawnShip(game: Game, id: TemplateId, faction: FactionId, pos: Vec, role: AIRole): Ship {
  const t = template(id);
  // A nickname nobody else of the faction is flying under right now, if there's one left.
  const used = new Set(game.ships.filter((s) => !s.dead && s.faction === faction).map((s) => s.name.split('"')[1]));
  const free = NAMES[faction]?.filter((n) => !used.has(n)) ?? [];
  const pool = free.length ? free : NAMES[faction];
  const name = pool ? `${t.name} "${rng.pick(pool)}"` : t.name;
  const ship = new Ship(name, faction, pos, t.layout.map(([x, y, type]) => ({ x, y, type })));
  ship.angle = rng.range(-Math.PI, Math.PI);
  ship.ai = makeAI(t.brood && role === 'husk' ? 'carrier' : role, pos, t.stance ?? null);
  ship.elite = !!t.elite;
  ship.template = id;
  game.ships.push(ship);
  return ship;
}

/** Spawn ships in a ring around a point. */
export function spawnGroup(
  game: Game,
  templates: TemplateId[],
  faction: FactionId,
  center: Vec,
  minR: number,
  maxR: number,
  role: AIRole,
): Ship[] {
  const base = rng.range(0, Math.PI * 2);
  return templates.map((t, i) =>
    spawnShip(game, t, faction, add(center, fromAngle(base + i * 0.5, rng.range(minR, maxR))), role),
  );
}

export type PackStage = 'lone' | 'pairs' | 'packs';

/**
 * Who flies together, by story progress. `lone`: single scouts, until the player starts thinning the Reavers out
 * (a raider outguns the one-blaster ship of the early quests). `pairs` (during Clipping Wings): one or two ships,
 * never two raiders. `packs` (once Clipping Wings has paid out the shield blueprint): up to three, raiders mostly,
 * and brutes once the Rust is awake.
 */
export function reaverPack(stage: PackStage, rustAwake: boolean): TemplateId[] {
  if (stage === 'packs') {
    const pool: TemplateId[] = ['reaver_scout', 'reaver_raider', 'reaver_raider', ...(rustAwake ? (['reaver_brute'] as TemplateId[]) : [])];
    return Array.from({ length: rng.int(1, 3) }, () => rng.pick(pool));
  }
  if (stage === 'lone') return ['reaver_scout'];
  const pool: TemplateId[] = ['reaver_scout', 'reaver_scout', 'reaver_raider'];
  const pack = Array.from({ length: rng.int(1, 2) }, () => rng.pick(pool));
  if (pack.length === 2 && pack[0] === 'reaver_raider' && pack[1] === 'reaver_raider') pack[1] = 'reaver_scout';
  return pack;
}

/** A group roaming the Deep at a danger tier: Rust with chance `rust` (the biome's), otherwise a Reaver pack. */
export interface DeepGroup {
  faction: FactionId;
  templates: TemplateId[];
  role: AIRole;
}

/**
 * Who roams the Deep at each danger tier: ships, with how many at least and at most. Each tier is a step up from
 * the last (checked with tools/fightsim.ts against the builds there): I is Clipping Wings' pairs, II and III the
 * late Act I packs, and IV-VI ask for a bigger ship than Act I's.
 */
const DEEP_REAVERS: [pool: TemplateId[], min: number, max: number][] = [
  [['reaver_scout', 'reaver_scout', 'reaver_raider'], 1, 2],
  [['reaver_scout', 'reaver_raider', 'reaver_raider', 'reaver_lancer'], 1, 3],
  [['reaver_scout', 'reaver_raider', 'reaver_lancer', 'reaver_stinger', 'reaver_brute'], 1, 3],
  [['reaver_raider', 'reaver_lancer', 'reaver_stinger', 'reaver_marauder', 'reaver_brute'], 2, 3],
  [['reaver_raider', 'reaver_lancer', 'reaver_stinger', 'reaver_marauder', 'reaver_brute'], 2, 4],
  [['reaver_lancer', 'reaver_stinger', 'reaver_marauder', 'reaver_brute', 'reaver_brute'], 3, 4],
];
const DEEP_RUST: [pool: TemplateId[], min: number, max: number][] = [
  [['rust_husk'], 1, 1],
  [['rust_husk'], 1, 2],
  [['rust_husk', 'rust_husk', 'rust_spitter', 'rust_hulk'], 1, 3],
  [['rust_husk', 'rust_spitter', 'rust_spitter', 'rust_hulk'], 2, 3],
  [['rust_husk', 'rust_spitter', 'rust_hulk', 'rust_carrier'], 2, 4],
  [['rust_spitter', 'rust_hulk', 'rust_hulk', 'rust_carrier'], 3, 4],
];
/** Cartographer sentinels, tiers IV to VI: pickets of wisps, keepers from V. */
const DEEP_SENTINELS: [pool: TemplateId[], min: number, max: number][] = [
  [['sentinel_wisp', 'sentinel_wisp', 'sentinel_keeper'], 2, 2],
  [['sentinel_wisp', 'sentinel_wisp', 'sentinel_keeper'], 2, 3],
  [['sentinel_wisp', 'sentinel_keeper', 'sentinel_keeper'], 3, 3],
];
/** The chance a group at tier V or VI is a flagship instead (Reavers, Rust), with one escort from the pool. */
const ELITE_CHANCE = [0, 0, 0, 0, 0.12, 0.25];

/** Who roams the Deep at a tier: Rust with chance `rust`, sentinels sometimes from tier IV, otherwise Reavers. */
export function deepGroup(tier: number, rust: number): DeepGroup {
  const t = Math.max(1, Math.min(6, tier));
  if (t >= 4 && rng.chance(0.06 * (t - 3))) return sentinelGroup(t, false);
  const isRust = rng.chance(rust);
  const [pool, min, max] = (isRust ? DEEP_RUST : DEEP_REAVERS)[t - 1];
  let templates = Array.from({ length: rng.int(min, max) }, () => rng.pick(pool));
  if (rng.chance(ELITE_CHANCE[t - 1])) {
    const flagship: TemplateId = isRust ? (t >= 6 ? 'rust_colossus' : 'rust_carrier') : 'reaver_warlord';
    templates = [flagship, templates[0]];
  }
  // A pair at tier I is never two raiders (the same rule as Clipping Wings).
  if (!isRust && t <= 1 && templates.length === 2 && templates[0] === 'reaver_raider' && templates[1] === 'reaver_raider') templates[1] = 'reaver_scout';
  return isRust ? { faction: 'rust', templates, role: 'husk' } : { faction: 'reavers', templates, role: 'raider' };
}

/**
 * Sentinels at a tier (IV or more). Guarding a beacon, a group is a step stronger, and the deepest are now and then
 * an Arbiter with one escort.
 */
export function sentinelGroup(tier: number, beacon: boolean): DeepGroup {
  const t = Math.max(4, Math.min(6, tier + (beacon ? 1 : 0)));
  const [pool, min, max] = DEEP_SENTINELS[t - 4];
  let templates = Array.from({ length: rng.int(min, max) }, () => rng.pick(pool));
  if (beacon && tier >= 5 && rng.chance(tier >= 6 ? 0.4 : 0.15)) templates = ['sentinel_arbiter', templates[0]];
  return { faction: 'cartographers', templates, role: 'sentinel' };
}

/** Keeps the sector populated, scaling pressure with story progress. */
export class Spawner {
  private timer = 4;

  update(game: Game, dt: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 5;

    this.deep(game);
    const count = (f: FactionId) => game.ships.filter((s) => !s.dead && s.faction === f && !s.questTag && !s.roamer).length;
    const flag = (k: string) => !!game.flags[k];
    const q = game.quests;

    // --- Reavers: none until the player has met them, then steadily more.
    // Few enough that packs rarely meet the player together: losses only come back at a station, so two packs at
    // once is a much harder fight than two in a row (see tools/fightsim.ts, `packs`).
    const stage: PackStage = q.isComplete('m7_reavers') ? 'packs' : flag('reaverPressure') ? 'pairs' : 'lone';
    const reaverCap = flag('act1Complete') ? 10 : stage === 'packs' ? 6 : stage === 'pairs' ? 4 : q.isComplete('m4_scouts') ? 5 : 0;
    if (count('reavers') < reaverCap) {
      const pos = this.findSpawnPoint(game, 1800);
      if (pos) {
        const ships = spawnGroup(game, reaverPack(stage, flag('rustAwake')), 'reavers', pos, 0, 120, 'raider');
        staggerWingmen(ships, BALANCE.wingmanWait);
      }
    }

    // --- Guild traffic around Haven.
    const haven = game.station('haven');
    if (haven) {
      const guild = game.ships.filter((s) => !s.dead && s.faction === 'guild');
      const miners = guild.filter((s) => s.ai?.role === 'miner').length;
      const guards = guild.filter((s) => s.ai?.role === 'guard').length;
      if (miners < 3) spawnShip(game, 'guild_miner', 'guild', add(haven.pos, fromAngle(rng.range(0, 6.28), 260)), 'miner').ai!.home = { x: 2300, y: -1900 };
      if (guards < 2) spawnShip(game, 'guild_guard', 'guild', add(haven.pos, fromAngle(rng.range(0, 6.28), 240)), 'guard');
    }

    // --- The Rust spreads from the Hollow once awake.
    const hollow = game.poi('hollow');
    if (flag('rustAwake') && hollow && count('rust') < (flag('act1Complete') ? 8 : 5)) {
      const pool: TemplateId[] = flag('act1Complete') ? ['rust_husk', 'rust_husk', 'rust_hulk'] : ['rust_husk'];
      spawnShip(game, rng.pick(pool), 'rust', add(hollow.pos, fromAngle(rng.range(0, 6.28), rng.range(200, 900))), 'husk');
    }
  }

  /**
   * The Deep: whatever lives out there finds you. How many hostiles roam near the player rises with the danger
   * tier (distance from the Drift) and depends on the region: Reaver packs in most places, the Rust where wrecks
   * pile up, very little in the empty dark. They spawn out of sight and wander near where they appeared, so
   * they're patrols you run into, and they're dropped once the player is long gone.
   */
  private deep(game: Game): void {
    const p = game.player;
    for (const s of game.ships) if (s.roamer && !s.dead && dist(s.pos, p.pos) > 9000) s.dead = true;
    const region = regionAt(p.pos);
    if (!region || p.dead) return;
    const tier = tierAt(p.pos);
    const info = BIOMES[region.biome];
    const cap = Math.round(Math.min(6, 1 + tier) * info.danger);
    const near = game.ships.filter((s) => s.roamer && !s.dead && dist(s.pos, p.pos) < 7000).length;
    if (near >= cap || !rng.chance(0.5)) return;
    // Out of sight, and not on top of an outpost.
    const pos = add(p.pos, fromAngle(rng.range(0, Math.PI * 2), rng.range(2600, 3600)));
    if (inDrift(pos) || game.stations.some((st) => dist(st.pos, pos) < 1600)) return;
    // The Rust stays asleep in the Hollow until the story wakes it: Reavers roam its country until then.
    const group = deepGroup(tier, game.flags.rustAwake ? info.rust : 0);
    const ships = spawnGroup(game, group.templates, group.faction, pos, 0, 130, group.role);
    if (group.faction === 'reavers') staggerWingmen(ships, BALANCE.wingmanWait);
    for (const s of ships) s.roamer = true;
  }

  /** A random point in the sector away from the player and away from Haven's guns. */
  private findSpawnPoint(game: Game, minFromPlayer: number): Vec | null {
    const den = game.station('gallows');
    for (let i = 0; i < 20; i++) {
      const p = rng.chance(0.5) && den
        ? add(den.pos, fromAngle(rng.range(0, 6.28), rng.range(300, 1500)))
        : fromAngle(rng.range(0, 6.28), rng.range(0, WORLD_RADIUS * 0.9));
      if (dist(p, game.player.pos) < minFromPlayer) continue;
      const haven = game.station('haven');
      if (haven && dist(p, haven.pos) < 2200) continue;
      return p;
    }
    return null;
  }
}
