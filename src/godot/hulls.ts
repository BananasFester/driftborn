import art from '../../godot/art/art.json';
import type { Vec } from '../core/vec';
import { CELL } from '../game/constants';
import type { ModuleCell, PlacedModule } from '../game/ship';
import type { ModuleType } from '../game/types';

/**
 * Ships, stations and wrecks for Godot. A layout becomes one mesh of quads (ship.gdshaderinc draws it in a single go):
 * engine plumes, hull plates, modules, turret shadows, turrets, running lights. What changes from frame to frame,
 * like damage, heat and turrets, is read from a data texture instead, so a mesh is only built once per layout.
 */

const PLUME = 0, HULL = 1, MODULE = 2, SHADOW = 3, HEAD = 4, LAMP = 5, MARK = 6;
/** The atlas's own light colours: the mining laser's green, the red of a pulse laser, a cool blue for the rest. */
const OWN_LIGHT: Partial<Record<ModuleType, number>> = { miner: 0, laser: 1 };

interface Sprite {
  uv: number[];
  x: number;
  y: number;
  nozzles?: number[][];
  turrets?: number[][];
}
const ATLAS = art.modules;
const SPRITES = ATLAS.sprites as unknown as Record<string, Sprite>;

export interface HullMesh {
  id: number;
  key: string;
  cells: ModuleCell[];
  /** A module's number, by grid position (`spot`). */
  index: Map<number, number>;
  nozzles: Vec[];
  /** The numbers of the modules that carry a turret. */
  turrets: number[];
  /** How far a gun's barrel reaches from the middle of its cell. */
  muzzle: Map<number, number>;
  /** From the core to the furthest corner. */
  radius: number;
  vertices: number;
  /** Positions (2 floats a vertex), atlas UVs (2), then the two custom channels (4 each), one after the other. */
  data: Float32Array;
}

export const spot = (x: number, y: number): number => (x + 64) * 128 + y + 64;
export const layoutKey = (cells: readonly ModuleCell[]): string => cells.map((c) => `${c.type}${c.mk ?? 1}:${c.x},${c.y}`).join(' ');

const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]];

function spriteName(c: ModuleCell, bits: number, count: number): string {
  switch (c.type) {
    case 'hull':
      return `hull${Math.abs(c.x * 7 + c.y * 13 + count) % 5}`;
    case 'cargo':
      return `cargo${Math.abs(c.x * 5 + c.y * 3) % 4}`;
    case 'armor':
      return !(bits & 1) ? 'armor_front' : !(bits & 8) ? 'armor_up' : !(bits & 4) ? 'armor_down' : 'armor';
    case 'thruster':
      return bits & 2 ? 'thruster_in' : 'thruster';
    case 'miner':
      return bits & 1 ? 'miner_in' : 'miner';
    default:
      return c.type;
  }
}

let ids = 0;

/** `lamps`: running lights (wrecks have none). */
export function buildHull(layout: readonly ModuleCell[], key: string, lamps = true): HullMesh {
  const cells = layout.map((c) => ({ ...c }));
  const at: number[] = [], uv: number[] = [], c0: number[] = [], c1: number[] = [];
  const corner = (x: number, y: number, u: number, v: number, a: number[], b: number[]): void => {
    at.push(x, y);
    uv.push(u, v);
    c0.push(a[0], a[1], a[2], a[3]);
    c1.push(b[0], b[1], b[2], b[3]);
  };
  /** A sprite from the module atlas, standing at x, y. */
  const sprite = (name: string, x: number, y: number, kind: number, bits: number, light: number, cell: number): void => {
    const s = SPRITES[name];
    for (const [kx, ky] of CORNERS) {
      const lx = s.x + (s.uv[2] / ATLAS.ppu) * kx, ly = s.y + (s.uv[3] / ATLAS.ppu) * ky;
      corner(x + lx, y + ly, (s.uv[0] + s.uv[2] * kx) / ATLAS.width, (s.uv[1] + s.uv[3] * ky) / ATLAS.height, [lx, ly, light, cell], [kind, bits, x, y]);
    }
  };
  const index = new Map(cells.map((c, i) => [spot(c.x, c.y), i]));
  const bits = cells.map((c) => AROUND.reduce((b, [dx, dy], i) => (index.has(spot(c.x + dx, c.y + dy)) ? b | (1 << i) : b), 0));
  const names = cells.map((c, i) => spriteName(c, bits[i], cells.length));

  const nozzles: Vec[] = [];
  cells.forEach((c, i) => {
    for (const [nx, ny] of SPRITES[names[i]].nozzles ?? []) {
      const x = c.x * CELL + nx, y = c.y * CELL + ny, phase = (i * 2.4) % 6;
      nozzles.push({ x, y });
      for (const [kx, ky] of [[0, -1], [1, -1], [1, 1], [0, 1]]) corner(x, y, 0, 0, [kx, ky, 0, i], [PLUME, phase, x, y]);
    }
  });
  cells.forEach((c, i) => {
    const x = c.x * CELL, y = c.y * CELL, b = bits[i];
    for (const [kx, ky] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const lx = kx * (b & (kx > 0 ? 1 : 2) ? 10 : 11.5), ly = ky * (b & (ky > 0 ? 4 : 8) ? 10 : 11.5);
      corner(x + lx, y + ly, 0, 0, [lx, ly, 0, i], [HULL, b, x, y]);
    }
  });
  cells.forEach((c, i) => sprite(names[i], c.x * CELL, c.y * CELL, MODULE, bits[i], OWN_LIGHT[c.type] ?? 2, i));
  // Refit marks: a chevron for Mk II, two for Mk III, in the corner of the module.
  cells.forEach((c, i) => {
    const mk = (c.mk ?? 1) - 1;
    if (mk < 1) return;
    const x = c.x * CELL - 6.4, y = c.y * CELL + 7.4;
    for (const [kx, ky] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) corner(x + kx * 3.6, y + ky * 2, 0, 0, [kx * 3.6, ky * 2, mk, i], [MARK, bits[i], x, y]);
  });
  const turrets: number[] = [], muzzle = new Map<number, number>();
  const heads: [number, number, number][] = [];
  cells.forEach((c, i) => {
    for (const [tx, ty] of SPRITES[names[i]].turrets ?? []) {
      const h = SPRITES[`head_${c.type}`];
      heads.push([i, c.x * CELL + tx, c.y * CELL + ty]);
      turrets.push(i);
      muzzle.set(i, h.x + h.uv[2] / ATLAS.ppu - 2);
    }
  });
  for (const kind of [SHADOW, HEAD]) for (const [i, x, y] of heads) sprite(`head_${cells[i].type}`, x, y, kind, bits[i], OWN_LIGHT[cells[i].type] ?? 2, i);

  if (lamps && cells.length) {
    // Red to port, green to starboard, white at the stern.
    let port = 0, star = 0, stern = 0;
    cells.forEach((c, i) => {
      const p = cells[port], s = cells[star], t = cells[stern];
      if (c.y < p.y || (c.y === p.y && c.x < p.x)) port = i;
      if (c.y > s.y || (c.y === s.y && c.x < s.x)) star = i;
      if (c.x < t.x || (c.x === t.x && Math.abs(c.y) < Math.abs(t.y))) stern = i;
    });
    for (const [i, dx, dy, which] of [[port, -5, -9.4, 0], [star, -5, 9.4, 1], [stern, -8.6, 0, 2]]) {
      const x = cells[i].x * CELL + dx, y = cells[i].y * CELL + dy;
      for (const [kx, ky] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) corner(x + kx * 9, y + ky * 9, 0, 0, [kx, ky, which, i], [LAMP, (i * 0.37) % 0.8, x, y]);
    }
  }
  const radius = cells.reduce((r, c) => Math.max(r, Math.hypot(Math.abs(c.x) + 0.5, Math.abs(c.y) + 0.5) * CELL), CELL);
  return { id: ids++, key, cells, index, nozzles, turrets, muzzle, radius, vertices: at.length / 2, data: Float32Array.from([...at, ...uv, ...c0, ...c1]) };
}

/** Modules by their number in the mesh (their order on the ship changes as they're knocked out and patched). */
export function partsInOrder(mesh: HullMesh, parts: readonly PlacedModule[]): (PlacedModule | undefined)[] {
  const out = new Array<PlacedModule | undefined>(mesh.cells.length).fill(undefined);
  for (const p of parts) {
    const i = mesh.index.get(spot(p.x, p.y));
    if (i !== undefined) out[i] = p;
  }
  return out;
}
