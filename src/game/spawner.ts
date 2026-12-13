import { Vec, add, dist, fromAngle } from '../core/vec';
import { rng } from '../core/rng';
import { makeAI, AIRole } from './ai';
import { WORLD_RADIUS } from './constants';
import type { Game } from './game';
import { Ship } from './ship';
import { TEMPLATES, TemplateId } from './templates';
import type { FactionId } from './types';

const NAMES: Partial<Record<FactionId, string[]>> = {
  reavers: ['Knifewing', 'Blackfin', 'Grinder', "Hangman's Due", 'Tallow', 'Red Mercy', 'Scald', 'Gutterhawk', 'Last Laugh', 'Cinderjaw'],
  guild: ['Pickaxe', 'Ore Mule', 'Slow Mary', 'Deep Vein', 'Old Grit', 'Hauler Nine', 'Patience', 'Copper Kettle'],
  rust: ['Husk', 'Hollow Thing', 'Shell', 'Revenant Hull', 'Thing That Was Ship'],
};

export function spawnShip(game: Game, template: TemplateId, faction: FactionId, pos: Vec, role: AIRole): Ship {
  const t = TEMPLATES[template];
  const names = NAMES[faction];
  const name = names ? `${t.name} "${rng.pick(names)}"` : t.name;
  const ship = new Ship(name, faction, pos, t.layout.map(([x, y, type]) => ({ x, y, type })));
  ship.angle = rng.range(-Math.PI, Math.PI);
  ship.ai = makeAI(role, pos);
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

/** Keeps the sector populated, scaling pressure with story progress. */
export class Spawner {
  private timer = 4;

  update(game: Game, dt: number): void {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 5;

    const count = (f: FactionId) => game.ships.filter((s) => !s.dead && s.faction === f && !s.questTag).length;
    const flag = (k: string) => !!game.flags[k];
    const q = game.quests;

    // --- Reavers: none until the player has met them, then steadily more.
    const reaverCap = flag('act1Complete') ? 10 : flag('reaverPressure') ? 8 : q.isComplete('m4_scouts') ? 5 : 0;
    if (count('reavers') < reaverCap) {
      const pos = this.findSpawnPoint(game, 1800);
      if (pos) {
        const pool: TemplateId[] = flag('reaverPressure')
          ? ['reaver_scout', 'reaver_raider', 'reaver_raider', ...(flag('rustAwake') ? (['reaver_brute'] as TemplateId[]) : [])]
          : ['reaver_scout', 'reaver_scout', 'reaver_raider'];
        // Lone ships until the player starts thinning them out (Clipping Wings), then packs.
        const n = flag('reaverPressure') ? rng.int(1, 3) : 1;
        spawnGroup(game, Array.from({ length: n }, () => rng.pick(pool)), 'reavers', pos, 0, 120, 'raider');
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
