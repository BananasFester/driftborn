import { Vec, fromAngle } from '../core/vec';
import { rng } from '../core/rng';
import type { Game } from './game';
import type { PickupKind } from './entities';
import type { Ship } from './ship';
import type { TemplateId } from './templates';
import type { FactionId, ModuleType } from './types';
import { tierAt } from './universe';

interface LootTable {
  scrapPerHp: number;
  creditsPerHp: number;
  crystalPerHp: number;
  /** Void glass pieces, each dropped with this chance per 100 hit points of ship. */
  voidglassPer100: number;
  blueprintChance: number;
  /** Blueprints carried, by the danger tier where the ship is met: each entry joins the pool from its tier up. */
  blueprints: [ModuleType, number][];
}

const LOOT: Partial<Record<FactionId, LootTable>> = {
  reavers: {
    scrapPerHp: 1 / 12,
    creditsPerHp: 1 / 5,
    crystalPerHp: 0,
    voidglassPer100: 0,
    blueprintChance: 0.14,
    blueprints: [['blaster', 0], ['armor', 0], ['cannon', 0], ['reactor', 0], ['flak', 2], ['laser', 2], ['missile', 3], ['railgun', 4], ['pointdef', 4]],
  },
  guild: { scrapPerHp: 1 / 12, creditsPerHp: 1 / 10, crystalPerHp: 0, voidglassPer100: 0, blueprintChance: 0.06, blueprints: [['armor', 0], ['reactor', 0]] },
  rust: {
    scrapPerHp: 1 / 10,
    creditsPerHp: 0,
    crystalPerHp: 1 / 30,
    voidglassPer100: 0.04,
    blueprintChance: 0.2,
    blueprints: [['shield', 0], ['cannon', 0], ['reactor', 0], ['flak', 2], ['laser', 3], ['railgun', 4], ['pointdef', 4]],
  },
  cartographers: {
    scrapPerHp: 1 / 16,
    creditsPerHp: 0,
    crystalPerHp: 1 / 22,
    voidglassPer100: 0.25,
    blueprintChance: 0.28,
    blueprints: [['pointdef', 0], ['laser', 0], ['railgun', 0], ['lance', 5], ['gauss', 6]],
  },
};

/** What a flagship carries: a rare (or exotic) blueprint, most of the time. */
const ELITE_LOOT: Partial<Record<TemplateId, { chance: number; pool: ModuleType[] }>> = {
  reaver_warlord: { chance: 0.85, pool: ['repeater', 'swarm', 'gauss', 'lance'] },
  rust_colossus: { chance: 0.85, pool: ['repeater', 'swarm', 'gauss', 'lance'] },
  rust_carrier: { chance: 0.35, pool: ['swarm', 'repeater'] },
  sentinel_arbiter: { chance: 1, pool: ['prism', 'prism', 'lance', 'gauss'] },
};

export function spawnPickups(game: Game, pos: Vec, kind: PickupKind, total: number, blueprint: ModuleType | null = null): void {
  let left = Math.round(total);
  while (left > 0) {
    const amount = Math.min(left, kind === 'credits' ? 25 : 6);
    left -= amount;
    game.pickups.push({
      pos: { x: pos.x + rng.range(-10, 10), y: pos.y + rng.range(-10, 10) },
      vel: fromAngle(rng.range(0, Math.PI * 2), rng.range(20, 90)),
      kind,
      amount,
      blueprint,
      life: 90,
      dead: false,
    });
  }
}

function dropBlueprint(game: Game, pos: Vec, type: ModuleType): void {
  game.pickups.push({
    pos: { ...pos },
    vel: fromAngle(rng.range(0, Math.PI * 2), 30),
    kind: 'blueprint',
    amount: 1,
    blueprint: type,
    life: 180,
    dead: false,
  });
}

export function dropLoot(game: Game, ship: Ship): void {
  const t = LOOT[ship.faction];
  if (!t || ship.drone) return;
  const hp = ship.stats.maxHull;
  const roll = () => rng.range(0.6, 1.15);
  spawnPickups(game, ship.pos, 'scrap', hp * t.scrapPerHp * roll());
  if (t.creditsPerHp) spawnPickups(game, ship.pos, 'credits', hp * t.creditsPerHp * roll());
  if (t.crystalPerHp) spawnPickups(game, ship.pos, 'crystal', hp * t.crystalPerHp * roll());
  let glass = 0;
  for (let i = 0; i < Math.ceil(hp / 100); i++) if (rng.chance(t.voidglassPer100 * Math.min(1, hp / 100 - i))) glass++;
  if (glass) spawnPickups(game, ship.pos, 'voidglass', glass);

  const elite = ship.template ? ELITE_LOOT[ship.template] : undefined;
  if (elite) {
    const locked = elite.pool.filter((b) => !game.unlocked.has(b));
    if (rng.chance(elite.chance)) {
      if (locked.length) dropBlueprint(game, ship.pos, rng.pick(locked));
      else spawnPickups(game, ship.pos, 'voidglass', rng.int(2, 4));
      return;
    }
  }
  const tier = tierAt(ship.pos);
  const locked = t.blueprints.filter(([b, from]) => tier >= from && !game.unlocked.has(b)).map(([b]) => b);
  if (locked.length && rng.chance(t.blueprintChance)) dropBlueprint(game, ship.pos, rng.pick(locked));
}
