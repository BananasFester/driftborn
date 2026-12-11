import { Vec, fromAngle } from '../core/vec';
import { rng } from '../core/rng';
import type { Game } from './game';
import type { PickupKind } from './entities';
import type { Ship } from './ship';
import type { FactionId, ModuleType } from './types';

interface LootTable {
  scrapPerHp: number;
  creditsPerHp: number;
  crystalPerHp: number;
  blueprintChance: number;
  blueprints: ModuleType[];
}

const LOOT: Partial<Record<FactionId, LootTable>> = {
  reavers: { scrapPerHp: 1 / 12, creditsPerHp: 1 / 5, crystalPerHp: 0, blueprintChance: 0.14, blueprints: ['blaster', 'armor', 'cannon', 'reactor'] },
  guild: { scrapPerHp: 1 / 12, creditsPerHp: 1 / 10, crystalPerHp: 0, blueprintChance: 0.06, blueprints: ['armor', 'reactor'] },
  rust: { scrapPerHp: 1 / 10, creditsPerHp: 0, crystalPerHp: 1 / 30, blueprintChance: 0.2, blueprints: ['shield', 'cannon', 'reactor'] },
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

export function dropLoot(game: Game, ship: Ship): void {
  const t = LOOT[ship.faction];
  if (!t) return;
  const hp = ship.stats.maxHull;
  const roll = () => rng.range(0.6, 1.15);
  spawnPickups(game, ship.pos, 'scrap', hp * t.scrapPerHp * roll());
  if (t.creditsPerHp) spawnPickups(game, ship.pos, 'credits', hp * t.creditsPerHp * roll());
  if (t.crystalPerHp) spawnPickups(game, ship.pos, 'crystal', hp * t.crystalPerHp * roll());
  const locked = t.blueprints.filter((b) => !game.unlocked.has(b));
  if (locked.length && rng.chance(t.blueprintChance)) {
    game.pickups.push({
      pos: { ...ship.pos },
      vel: fromAngle(rng.range(0, Math.PI * 2), 30),
      kind: 'blueprint',
      amount: 1,
      blueprint: rng.pick(locked),
      life: 180,
      dead: false,
    });
  }
}
