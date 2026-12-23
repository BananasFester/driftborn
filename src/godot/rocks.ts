import art from '../../godot/art/art.json';
import { CELL } from '../game/constants';
import { PROFILE_N, type Rock } from '../game/entities';
import type { ModuleCell } from '../game/ship';
import type { ModuleType } from '../game/types';
import { prng } from '../render/noise';
import { spot } from './hulls';

/** Rocks come in baked variants (tools/godot/rocks.ts); wrecks are hulls of their own, laid out from the rock's id. */
const ATLAS = art.rocks;
const CRYSTALS = ATLAS.cols * ATLAS.rows - ATLAS.ore;

/** Which picture in the atlas a rock wears. */
export function variant(rock: Rock): number {
  const n = Math.imul(rock.id, 2654435761) >>> 8;
  return rock.kind === 'crystal' ? ATLAS.ore + (n % CRYSTALS) : n % ATLAS.ore;
}

const PARTS: ModuleType[] = ['hull', 'hull', 'hull', 'armor', 'cargo', 'thruster', 'blaster', 'reactor', 'shield', 'core', 'cannon'];

/** What's left of a dead ship: a random run of modules that fits inside the rock's radius. */
export function wreckLayout(rock: Rock): ModuleCell[] {
  const rnd = prng(rock.id * 104729);
  const reach = Math.max(1, Math.floor((rock.baseRadius * 0.9) / CELL));
  const cells: ModuleCell[] = [{ x: 0, y: 0, type: 'hull' }];
  const taken = new Set([spot(0, 0)]);
  const want = Math.max(3, Math.round(reach * reach * 2.2 + rnd() * 3));
  for (let tries = 0; cells.length < want && tries < 400; tries++) {
    const from = cells[Math.floor(rnd() * cells.length)];
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rnd() * 4)];
    const x = from.x + dx, y = from.y + dy;
    if (Math.abs(x) > reach || Math.abs(y) > reach || taken.has(spot(x, y))) continue;
    taken.add(spot(x, y));
    cells.push({ x, y, type: PARTS[Math.floor(rnd() * PARTS.length)] });
  }
  return cells;
}

/** The outermost solid point at each angle, in world units at full size: where a mining laser meets the rock. */
export function profileOf(rock: Rock): Float32Array {
  const out = new Float32Array(PROFILE_N);
  if (rock.kind !== 'wreck') {
    const p = ATLAS.profiles[variant(rock)];
    // Baked at whole steps; the rules read it half a step on.
    for (let i = 0; i < PROFILE_N; i++) out[i] = ((p[i] + p[(i + 1) % PROFILE_N]) / 2) * rock.baseRadius;
    return out;
  }
  const cells = new Set(wreckLayout(rock).map((c) => spot(c.x, c.y)));
  for (let i = 0; i < PROFILE_N; i++) {
    const a = ((i + 0.5) / PROFILE_N) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    let r = rock.baseRadius * 1.6 + CELL;
    while (r > 1 && !cells.has(spot(Math.round((c * r) / CELL), Math.round((s * r) / CELL)))) r -= 0.75;
    out[i] = r;
  }
  return out;
}
