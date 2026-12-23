import art from '../../godot/art/art.json';
import type { Vec } from '../core/vec';
import type { Station } from '../game/entities';
import type { ModuleCell } from '../game/ship';
import type { ModuleType } from '../game/types';
import type { ArtStyle } from '../render/shipArt';
import { hashStr, prng } from '../render/noise';
import type { HullMesh } from './hulls';

/**
 * Haven, Gallows Rock, the Wayfarers' outposts and the Cartographers' beacons, put together from baked parts
 * (tools/godot/kit.ts), rocks and pieces of ships, after the live game's own (render/stationArt.ts).
 */

const ATLAS = art.kit;
type PartName = keyof typeof ATLAS.sprites;
/** Mesh kinds, as in hull.gdshaderinc. */
const LAMP = 5, PART = 7, PART_SHADOW = 8;
/** Colours of a part's own light, and of lamps. */
const GREEN = 0, RED = 1, BLUE = 2;
export const AMBER = 3, WARM = 4;
const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** A piece of a ship welded on. */
export interface Pod {
  layout: ModuleCell[];
  style: ArtStyle;
  at: Vec;
  turn: number;
  scale: number;
}

export interface Glow {
  at: Vec;
  color: [number, number, number];
  reach: number;
  power: number;
  z: number;
  /** Blinks in step with the lamp of that phase, or holds steady (-1). */
  phase: number;
}

/** Everything that turns together, bottom first: parts under the rock, the rock, bits of ships, parts on top. */
export interface Tier {
  /** How fast it turns, as a share of the station's own angle. */
  spin: number;
  below: HullMesh | null;
  /** `cell`: which picture of the rock atlas (48 and up: grey, like a moon). */
  stone: { cell: number; radius: number; turn: number } | null;
  pods: Pod[];
  above: HullMesh | null;
  glows: Glow[];
}

export interface StationBuild {
  style: ArtStyle;
  tiers: Tier[];
}

let ids = 1e6;

/** Collects parts into a mesh. */
export class Parts {
  private at: number[] = [];
  private uv: number[] = [];
  private c0: number[] = [];
  private c1: number[] = [];
  private shade: { x: number[]; uv: number[]; c0: number[]; c1: number[] } = { x: [], uv: [], c0: [], c1: [] };
  private reach = 0;

  /** `light`: the colour of the part's own lights. `shadow`: it stands on something that catches its shadow. */
  put(name: PartName, x: number, y: number, turn = 0, o: { scale?: number; stretch?: number; light?: number; shadow?: number } = {}): this {
    const s = ATLAS.sprites[name], c = Math.cos(turn), n = Math.sin(turn), k = o.scale ?? 1, kx = k * (o.stretch ?? 1);
    for (const [ax, ay] of CORNERS) {
      const lx = (s.x + (s.uv[2] / ATLAS.ppu) * ax) * kx, ly = (s.y + (s.uv[3] / ATLAS.ppu) * ay) * k;
      const px = x + lx * c - ly * n, py = y + lx * n + ly * c, u = (s.uv[0] + s.uv[2] * ax) / ATLAS.width, v = (s.uv[1] + s.uv[3] * ay) / ATLAS.height;
      this.at.push(px, py);
      this.uv.push(u, v);
      this.c0.push(lx, ly, o.light ?? AMBER, 0);
      this.c1.push(PART, turn, x, y);
      this.reach = Math.max(this.reach, Math.hypot(px, py));
      if (o.shadow) {
        this.shade.x.push(px, py);
        this.shade.uv.push(u, v);
        this.shade.c0.push(lx, ly, o.shadow, 0);
        this.shade.c1.push(PART_SHADOW, turn, x, y);
      }
    }
    return this;
  }

  lamp(x: number, y: number, color: number, phase: number, size = 11): this {
    for (const [kx, ky] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.at.push(x + kx * size, y + ky * size);
      this.uv.push(0, 0);
      this.c0.push(kx, ky, color === RED ? 0 : color, 0);
      this.c1.push(LAMP, phase, x, y);
    }
    return this;
  }

  mesh(key: string): HullMesh | null {
    if (!this.at.length) return null;
    // Shadows go down first, all of them, so that none falls on a neighbour that stands just as high.
    const at = [...this.shade.x, ...this.at], uv = [...this.shade.uv, ...this.uv], c0 = [...this.shade.c0, ...this.c0], c1 = [...this.shade.c1, ...this.c1];
    return {
      id: ids++, key, cells: [{ x: 0, y: 0, type: 'hull' }], index: new Map(), nozzles: [], turrets: [], muzzle: new Map(), radius: this.reach,
      vertices: at.length / 2, data: Float32Array.from([...at, ...uv, ...c0, ...c1]),
    };
  }
}

const C = (x: number, y: number, type: ModuleType): ModuleCell => ({ x, y, type });
const on = (a: number, r: number): Vec => ({ x: Math.cos(a) * r, y: Math.sin(a) * r });
const amber: Glow['color'] = [1, 0.62, 0.25], ember: Glow['color'] = [1, 0.45, 0.14], warm: Glow['color'] = [1, 0.84, 0.56], red: Glow['color'] = [1, 0.22, 0.16];

/** A run of girder from one distance out to another. */
function girder(p: Parts, name: 'truss' | 'strut', turn: number, from: number, to: number): void {
  const piece = name === 'truss' ? 40 : 28, n = Math.max(1, Math.round((to - from) / piece)), each = (to - from) / n;
  for (let i = 0; i < n; i++) {
    const at = on(turn, from + i * each);
    p.put(name, at.x, at.y, turn, { stretch: each / piece });
  }
}

function haven(R: number): StationBuild {
  const ring = new Parts(), glows: Glow[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    girder(ring, 'truss', a, 8, 90);
    if (i % 2) continue;
    girder(ring, 'strut', a, 103, 160);
    for (let k = 0; k < 4; k++) {
      const at = on(a, 116 + k * 12.4);
      ring.put('solar', at.x, at.y, a).put('solar', at.x, at.y, a + Math.PI);
    }
    const end = on(a, 162);
    ring.lamp(end.x, end.y, RED, i * 1.7);
    glows.push({ at: end, color: red, reach: 80, power: 1, z: 10, phase: i * 1.7 });
  }
  for (let i = 0; i < 18; i++) {
    const a = ((i + 0.5) / 18) * Math.PI * 2, at = on(a, 96);
    ring.put(i % 3 === 0 ? 'ring1' : i % 6 === 4 ? 'ring2' : 'ring0', at.x, at.y, a);
    if (i % 3 === 1) glows.push({ at: on(a, 96), color: warm, reach: 95, power: 0.55, z: 16, phase: -1 });
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2, at = on(a, 109), end = on(a, 118);
    ring.put('clamp', at.x, at.y, a);
    ring.lamp(end.x, end.y, AMBER, i * 1.6);
    glows.push({ at: end, color: amber, reach: 110, power: 1.5, z: 12, phase: i * 1.6 });
  }

  const deck = new Parts(), t = 0.2, spot = (x: number, y: number): Vec => ({ x: x * Math.cos(t) - y * Math.sin(t), y: x * Math.sin(t) + y * Math.cos(t) });
  const place = (name: PartName, x: number, y: number, o: Parameters<Parts['put']>[4] = {}, turn = 0): void => {
    const p = spot(x, y);
    deck.put(name, p.x, p.y, t + turn, o);
  };
  place('deck', 0, 0, { shadow: 5 });
  place('smelter', 16.5, 6.6, { shadow: 3, scale: 0.92 });
  place('tank', -15.4, -13.2, { shadow: 4 });
  place('tank', 2.2, -18.7, { shadow: 4, scale: 0.77 });
  place('tank', -17.6, 11, { shadow: 4, scale: 0.83 });
  place('pad', 1.5, 22, { shadow: 1.5, scale: 0.92, light: GREEN });
  place('dish', 23, -15.5, { shadow: 3, scale: 0.9 });
  place('crates', -2, 3, { shadow: 2.5, scale: 0.72 }, 1.57);
  place('mast', 27, 8, { shadow: 3, light: RED }, -0.5);
  const melt = spot(16.5, 6.6);
  return {
    style: 'guild',
    tiers: [
      { spin: 1, below: ring.mesh('haven ring'), stone: null, pods: [], above: null, glows },
      {
        spin: -0.35, below: null, stone: { cell: 2, radius: R * 0.5, turn: 0.7 },
        pods: [
          { layout: [C(0, 0, 'cargo'), C(1, 0, 'cargo'), C(0, 1, 'hull')], style: 'guild', at: { x: -R * 0.36, y: -R * 0.2 }, turn: 2.6, scale: 0.75 },
          { layout: [C(0, 0, 'hull'), C(1, 0, 'miner'), C(-1, 0, 'reactor')], style: 'guild', at: { x: R * 0.34, y: R * 0.22 }, turn: -0.6, scale: 0.75 },
          { layout: [C(0, 0, 'hull'), C(0, 1, 'shield'), C(1, 0, 'cargo')], style: 'guild', at: { x: -R * 0.28, y: R * 0.32 }, turn: 1.9, scale: 0.75 },
          { layout: [C(0, 0, 'hull'), C(1, 0, 'hull'), C(0, -1, 'cargo')], style: 'guild', at: { x: R * 0.3, y: -R * 0.32 }, turn: -2.2, scale: 0.75 },
        ],
        above: deck.mesh('haven deck'),
        glows: [{ at: melt, color: ember, reach: 85, power: 1.5, z: 9, phase: -1 }],
      },
    ],
  };
}

function gallows(R: number): StationBuild {
  const rnd = prng(666), under = new Parts(), top = new Parts(), pods: Pod[] = [], glows: Glow[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + (rnd() - 0.5) * 0.5, len = R * (1.05 + rnd() * 0.3), end = on(a, len);
    girder(under, 'truss', a, R * 0.5, len);
    under.put('gibbet', end.x, end.y, a, { light: RED });
    const lamp = on(a, len + 2);
    under.lamp(lamp.x, lamp.y, RED, i * 1.1);
    glows.push({ at: lamp, color: red, reach: 105, power: 1.7, z: 12, phase: i * 1.1 });
    // Somebody's ship, or somebody.
    under.put('chain', end.x, end.y, a + 0.4, { stretch: 0.85 });
    const hung = { x: end.x + Math.cos(a + 0.4) * 19, y: end.y + Math.sin(a + 0.4) * 19 };
    if (rnd() < 0.5) under.put('cage', hung.x, hung.y, a + 0.4);
    else {
      const types: ModuleType[] = ['hull', 'thruster', 'blaster', 'cargo'], pick = (): ModuleType => types[Math.floor(rnd() * types.length)];
      pods.push({ layout: [C(0, 0, 'hull'), C(1, 0, pick()), C(0, 1, pick())], style: 'derelict', at: { x: hung.x + Math.cos(a) * 8, y: hung.y + Math.sin(a) * 8 }, turn: a + 1.2, scale: 0.7 });
    }
  }
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + rnd() * 0.1, at = on(a, R * 0.66);
    under.put('spike', at.x, at.y, a, { stretch: (R * (0.14 + rnd() * 0.18)) / 24 });
  }
  pods.push(
    { layout: [C(0, 0, 'hull'), C(1, 0, 'armor'), C(0, 1, 'reactor'), C(-1, 0, 'hull'), C(1, 1, 'hull')], style: 'reavers', at: { x: R * 0.22, y: -R * 0.28 }, turn: 0.4, scale: 1 },
    { layout: [C(0, 0, 'cargo'), C(1, 0, 'hull'), C(0, 1, 'hull'), C(2, 0, 'blaster')], style: 'reavers', at: { x: -R * 0.3, y: R * 0.18 }, turn: -0.9, scale: 1 },
    { layout: [C(0, 0, 'hull'), C(1, 0, 'shield'), C(-1, 0, 'armor')], style: 'reavers', at: { x: R * 0.12, y: R * 0.34 }, turn: 2.1, scale: 1 },
  );
  for (const a of [0.3, 2.4, 4.3]) {
    const at = on(a, R * 0.545);
    top.put('hangar', at.x, at.y, a);
    glows.push({ at: on(a, R * 0.64), color: ember, reach: 95, power: 1.3, z: 6, phase: -1 });
  }
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2, r = R * (0.12 + rnd() * 0.46), at = on(a, r);
    if ([0.3, 2.4, 4.3].some((h) => Math.abs(Math.atan2(Math.sin(a - h), Math.cos(a - h))) < 0.36 && r > R * 0.36)) continue;
    if (pods.slice(-3).some((p) => Math.hypot(p.at.x - at.x, p.at.y - at.y) < 34)) continue;
    top.put(rnd() < 0.42 ? 'rooms' : 'porthole', at.x, at.y, rnd() * 6.28, { shadow: 1 });
  }
  return { style: 'reavers', tiers: [{ spin: 1, below: under.mesh('gallows arms'), stone: { cell: 48 + 5, radius: R * 0.72, turn: 1.1 }, pods, above: top.mesh('gallows top'), glows }] };
}

/** Rolled from the station's id, so each one looks different and always the same. */
function outpost(st: Station): StationBuild {
  const R = st.radius, seed = hashStr(st.id), rnd = prng(seed), under = new Parts(), top = new Parts(), pods: Pod[] = [], glows: Glow[] = [];
  const arms = 3 + Math.floor(rnd() * 3);
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + (rnd() - 0.5) * 0.6, len = R * (0.95 + rnd() * 0.4), end = on(a, len);
    girder(under, 'strut', a, R * 0.3, len);
    under.put('lantern', end.x, end.y, a, { light: WARM });
    under.lamp(end.x + Math.cos(a) * 1.4, end.y + Math.sin(a) * 1.4, WARM, rnd() * 6, 15);
    glows.push({ at: on(a, len + 4), color: warm, reach: 135, power: 1.9, z: 14, phase: -1 });
  }
  for (let i = 0, n = 2 + Math.floor(rnd() * 3); i < n; i++) {
    const a = rnd() * Math.PI * 2, r = R * (0.62 + rnd() * 0.12), at = on(a, r);
    girder(under, 'strut', a, R * 0.2, r);
    if (rnd() < 0.6) under.put('can', at.x, at.y, a + Math.PI / 2, { scale: 0.85 + rnd() * 0.3 });
    else under.put('tank', at.x, at.y, a, { scale: 0.7 + rnd() * 0.4 });
  }
  const types: ModuleType[] = ['hull', 'cargo', 'reactor', 'shield', 'hull', 'thruster', 'armor'];
  for (let i = 0, n = 2 + Math.floor(rnd() * 2); i < n; i++) {
    const cells = [C(0, 0, 'hull')];
    for (let k = 0, m = 2 + Math.floor(rnd() * 2); k < m; k++) {
      const last = cells[cells.length - 1], dir = Math.floor(rnd() * 3), x = last.x + (dir === 0 ? 1 : 0), y = last.y + (dir === 1 ? 1 : dir === 2 ? -1 : 0);
      const type = types[Math.floor(rnd() * types.length)];
      if (!cells.some((c) => c.x === x && c.y === y)) cells.push(C(x, y, type));
    }
    const a = (i / n) * Math.PI * 2 + rnd(), at = on(a, R * (0.2 + rnd() * 0.16));
    pods.push({ layout: cells, style: 'wayfarers', at, turn: a + rnd() * 2, scale: 0.7 });
  }
  for (let i = 0; i < 9; i++) {
    const at = on(rnd() * Math.PI * 2, R * (0.08 + rnd() * 0.32));
    if (pods.some((p) => Math.hypot(p.at.x - at.x, p.at.y - at.y) < 19)) continue;
    top.put(rnd() < 0.5 ? 'rooms' : 'porthole', at.x, at.y, rnd() * 6.28, { shadow: 1, scale: 0.85 });
  }
  const m = on(rnd() * Math.PI * 2, R * 0.3);
  top.put('mast', m.x, m.y, Math.atan2(m.y, m.x), { light: RED, shadow: 3 });
  const grey = rnd() < 0.5;
  return { style: 'wayfarers', tiers: [{ spin: 0.4, below: under.mesh(`${st.id} below`), stone: { cell: (grey ? 48 : 0) + (seed % 8), radius: R * 0.48, turn: rnd() * 6 }, pods, above: top.mesh(`${st.id} above`), glows }] };
}

export function buildStation(st: Station): StationBuild {
  return st.faction === 'reavers' ? gallows(st.radius) : st.faction === 'wayfarers' ? outpost(st) : haven(st.radius);
}

/** The Cartographers' beacon: a stone that stands still, and the signs that turn around it. */
export function buildBeacon(): { stone: HullMesh; ring: HullMesh } {
  const ring = new Parts();
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2, at = on(a, 70);
    ring.put((['glyph0', 'glyph1', 'glyph2'] as const)[(i * 5) % 3], at.x, at.y, a + Math.PI / 2, { light: BLUE, scale: 0.8 });
  }
  return { stone: new Parts().put('obelisk', 0, 0, 0, { light: BLUE }).mesh('obelisk')!, ring: ring.mesh('glyphs')! };
}
