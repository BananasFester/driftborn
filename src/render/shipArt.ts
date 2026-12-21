import { CELL } from '../game/constants';
import { MODULES, moduleDef } from '../game/modules';
import type { ModuleCell, PlacedModule } from '../game/ship';
import type { FactionId, ModuleType } from '../game/types';
import { ART_SCALE, coarse, freeCanvas } from '../core/platform';
import { drawGlow } from './glow';
import { fbm, hash2, hashStr, hex, makeCanvas, mix, prng, rgb, shade, type RGB } from './noise';

/**
 * Procedural ship art. A layout is rendered once into a cached sprite (plated hull, per-module
 * hardware, faction paint, grime) plus an emissive layer (windows, lenses, trim). Turret heads,
 * engine flames, nav lights and damage are drawn live on top.
 */

/** Sprite pixels per world unit (lower on phones, see core/platform). */
export const PX = 3 * ART_SCALE;
/** Converts sprite pixels back to desktop-resolution pixels, so per-pixel noise keeps its scale. */
const Q = 3 / PX;
const H = CELL / 2;
/** Room around the grid for engine bells, prongs and the outline. */
const MARGIN = 16;

export type ArtStyle = FactionId | 'derelict';

interface Palette {
  base: RGB;
  paint: RGB;
  paint2: RGB;
  trim: string;
  engine: string;
  window: string;
  glass: [string, string];
  corroded: boolean;
  lit: boolean;
  stripe: 'solid' | 'hazard' | 'saw' | 'none';
}

export const PALETTES: Record<ArtStyle, Palette> = {
  player: {
    base: hex('#6d7887'),
    paint: hex('#d9822b'),
    paint2: hex('#e9e4d4'),
    trim: '#5ee0ff',
    engine: '#7fc8ff',
    window: '#ffd98a',
    glass: ['#0c1a2b', '#3d86b0'],
    corroded: false,
    lit: true,
    stripe: 'solid',
  },
  guild: {
    base: hex('#857d6e'),
    paint: hex('#e3a72f'),
    paint2: hex('#2b2b2b'),
    trim: '#ffb347',
    engine: '#ffd28a',
    window: '#fff0b8',
    glass: ['#1a1608', '#8a7a3a'],
    corroded: false,
    lit: true,
    stripe: 'hazard',
  },
  reavers: {
    base: hex('#4b4d57'),
    paint: hex('#a3262c'),
    paint2: hex('#1a1a1e'),
    trim: '#ff4d5e',
    engine: '#ff7a4a',
    window: '#ff8a6b',
    glass: ['#1e0808', '#8a2a2a'],
    corroded: false,
    lit: true,
    stripe: 'saw',
  },
  rust: {
    base: hex('#6a5646'),
    paint: hex('#4e6b1c'),
    paint2: hex('#2c2018'),
    trim: '#a9cf3a',
    engine: '#b6ff5a',
    window: '#c8ff6a',
    glass: ['#0d1a06', '#4f7a20'],
    corroded: true,
    lit: true,
    stripe: 'none',
  },
  wayfarers: {
    base: hex('#6e6a78'),
    paint: hex('#5b4a8c'),
    paint2: hex('#d8cfb8'),
    trim: '#b9a7ff',
    engine: '#c9b8ff',
    window: '#ffe3a8',
    glass: ['#120c22', '#5a4a9a'],
    corroded: false,
    lit: true,
    stripe: 'solid',
  },
  cartographers: {
    base: hex('#232a35'),
    paint: hex('#0e121a'),
    paint2: hex('#5fc8e8'),
    trim: '#8fe3ff',
    engine: '#8fe3ff',
    window: '#c4f4ff',
    glass: ['#03101a', '#2a86a8'],
    corroded: false,
    lit: true,
    stripe: 'solid',
  },
  derelict: {
    base: hex('#505762'),
    paint: hex('#6b4e3a'),
    paint2: hex('#3a3d44'),
    trim: '#000000',
    engine: '#000000',
    window: '#000000',
    glass: ['#0a0d12', '#1f2a36'],
    corroded: true,
    lit: false,
    stripe: 'solid',
  },
};

export interface ShipSprite {
  base: HTMLCanvasElement;
  emissive: HTMLCanvasElement;
  damage: HTMLCanvasElement | null;
  /** Ship-local position of the sprite's top-left corner. */
  ox: number;
  oy: number;
  w: number;
  h: number;
  seed: number;
  cells: ModuleCell[];
  style: ArtStyle;
  /** Rear-open thrusters: where flames come out. */
  nozzles: { x: number; y: number }[];
  turrets: { x: number; y: number; type: ModuleType }[];
  reactors: { x: number; y: number }[];
  shields: { x: number; y: number }[];
  lens: { x: number; y: number }[];
  port: { x: number; y: number } | null;
  starboard: { x: number; y: number } | null;
  stern: { x: number; y: number } | null;
}

const cache = new Map<string, ShipSprite>();
const CACHE_MAX = coarse ? 40 : 80;

const keyOf = (cells: ModuleCell[], style: ArtStyle, seedSalt: number) =>
  `${style}|${seedSalt}|${cells.map((c) => `${c.x},${c.y},${c.type}${c.mk ?? ''}`).sort().join(';')}`;

/**
 * Repaint the player's ship: new livery colours replace the player palette, and every cached player sprite and
 * turret head is dropped so the next frame draws the new look.
 */
export function repaintPlayer(paint: Partial<Pick<Palette, 'base' | 'paint' | 'paint2' | 'trim' | 'engine' | 'stripe'>>): void {
  Object.assign(PALETTES.player, paint);
  for (const [key, sp] of [...cache]) {
    if (!key.startsWith('player|')) continue;
    freeShipSprite(sp);
    cache.delete(key);
  }
  for (const key of [...headCache.keys()]) if (key.endsWith('|player')) headCache.delete(key);
}

export function shipSprite(cells: ModuleCell[], style: ArtStyle, seedSalt = 0): ShipSprite {
  const key = keyOf(cells, style, seedSalt);
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const s = generate(cells, style, hashStr(key));
  cache.set(key, s);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value as string;
    freeShipSprite(cache.get(oldest)!);
    cache.delete(oldest);
  }
  return s;
}

/**
 * The same art as shipSprite, but not cached: for one-off use when baking a larger sprite
 * (wrecks, stations). Call freeShipSprite once its pixels have been copied.
 */
export function shipSpriteOnce(cells: ModuleCell[], style: ArtStyle, seedSalt = 0): ShipSprite {
  return generate(cells, style, hashStr(keyOf(cells, style, seedSalt)));
}

export function freeShipSprite(s: ShipSprite): void {
  freeCanvas(s.base);
  freeCanvas(s.emissive);
  freeCanvas(s.damage);
}

// ---------------------------------------------------------------------------------------------
// Generation

type Ctx = CanvasRenderingContext2D;

function generate(cells: ModuleCell[], style: ArtStyle, seed: number): ShipSprite {
  const pal = PALETTES[style];
  const set = new Map(cells.map((c) => [`${c.x},${c.y}`, c.type]));
  const has = (x: number, y: number) => set.has(`${x},${y}`);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of cells) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
  }
  const ox = minX * CELL - H - MARGIN;
  const oy = minY * CELL - H - MARGIN;
  const w = (maxX - minX + 1) * CELL + MARGIN * 2;
  const h = (maxY - minY + 1) * CELL + MARGIN * 2;
  const [base, g] = makeCanvas(w * PX, h * PX);
  const [emissive, e] = makeCanvas(w * PX, h * PX);
  for (const c of [g, e]) {
    c.setTransform(PX, 0, 0, PX, -ox * PX, -oy * PX);
    c.lineJoin = 'round';
  }
  const rnd = prng(seed);

  // 1. Outline + base metal.
  silhouette(g, cells, has, 1.1);
  g.fillStyle = '#07090d';
  g.fill();
  silhouette(g, cells, has, 0);
  const grad = g.createLinearGradient(minX * CELL - H, minY * CELL - H, maxX * CELL + H, maxY * CELL + H);
  grad.addColorStop(0, rgb(shade(pal.base, 0.12)));
  grad.addColorStop(1, rgb(shade(pal.base, -0.22)));
  g.fillStyle = grad;
  g.fill();

  // 2. Plating, inside the silhouette.
  g.save();
  silhouette(g, cells, has, 0);
  g.clip();
  for (const c of cells) plating(g, c, pal, seed);
  structuralRibs(g, cells, has);
  paintStripes(g, cells, has, pal, seed);
  // Rim highlight (only the inner half of the stroke survives the clip).
  outline(g, cells, has, 0);
  g.lineCap = 'round';
  g.strokeStyle = rgb(shade(pal.base, 0.55), 0.35);
  g.lineWidth = 1.6;
  g.stroke();
  g.restore();

  // 3. Module hardware.
  const sprite: ShipSprite = {
    base,
    emissive,
    damage: null,
    ox,
    oy,
    w,
    h,
    seed,
    cells,
    style,
    nozzles: [],
    turrets: [],
    reactors: [],
    shields: [],
    lens: [],
    port: null,
    starboard: null,
    stern: null,
  };
  for (const c of cells) {
    const cx = c.x * CELL;
    const cy = c.y * CELL;
    g.save();
    g.translate(cx, cy);
    e.save();
    e.translate(cx, cy);
    const n = {
      front: !has(c.x + 1, c.y),
      back: !has(c.x - 1, c.y),
      up: !has(c.x, c.y - 1),
      down: !has(c.x, c.y + 1),
    };
    const r = prng(seed ^ Math.floor(hash2(c.x, c.y, seed) * 1e9));
    MODULE_ART[c.type](g, e, pal, r, n, sprite, cx, cy);
    g.restore();
    e.restore();
  }

  // 4. Grime, wear and corrosion.
  weather(base, pal, seed);

  // 5. Emissive trim along the hull edge.
  if (pal.lit) {
    e.save();
    outline(e, cells, has, 0.3);
    e.lineCap = 'round';
    e.strokeStyle = pal.trim;
    e.globalAlpha = style === 'player' ? 0.5 : 0.35;
    e.lineWidth = 0.7;
    e.shadowColor = pal.trim;
    e.shadowBlur = 6 * PX;
    e.stroke();
    e.restore();
  }
  if (pal.corroded && style === 'rust') rustVeins(g, e, cells, has, rnd);
  if (style === 'cartographers') circuitry(g, e, cells, rnd);
  for (const c of cells) if ((c.mk ?? 1) > 1) refitMarks(g, e, pal, c);

  // Nav light anchor points.
  const byY = [...cells].sort((a, b) => a.y - b.y || a.x - b.x);
  const top = byY[0];
  const bottom = byY[byY.length - 1];
  const back = [...cells].sort((a, b) => a.x - b.x || Math.abs(a.y) - Math.abs(b.y))[0];
  if (cells.length > 1) {
    sprite.port = { x: top.x * CELL, y: top.y * CELL - H + 1.5 };
    sprite.starboard = { x: bottom.x * CELL, y: bottom.y * CELL + H - 1.5 };
    sprite.stern = { x: back.x * CELL - H + 1.5, y: back.y * CELL + (back.type === 'thruster' ? -6 : 0) };
  }
  return sprite;
}

type Open = { front: boolean; back: boolean; up: boolean; down: boolean };

/** Union of cell polygons; convex outer corners are chamfered. `grow` expands outward. */
function silhouette(g: Ctx, cells: ModuleCell[], has: (x: number, y: number) => boolean, grow: number): void {
  g.beginPath();
  const ch = CELL * 0.24;
  for (const c of cells) {
    const x0 = c.x * CELL - H - grow;
    const x1 = c.x * CELL + H + grow;
    const y0 = c.y * CELL - H - grow;
    const y1 = c.y * CELL + H + grow;
    // Overlap into neighbours so the union has no hairline seams.
    const L = has(c.x - 1, c.y) ? 0.6 : 0;
    const R = has(c.x + 1, c.y) ? 0.6 : 0;
    const U = has(c.x, c.y - 1) ? 0.6 : 0;
    const D = has(c.x, c.y + 1) ? 0.6 : 0;
    const tl = !has(c.x - 1, c.y) && !has(c.x, c.y - 1);
    const tr = !has(c.x + 1, c.y) && !has(c.x, c.y - 1);
    const br = !has(c.x + 1, c.y) && !has(c.x, c.y + 1);
    const bl = !has(c.x - 1, c.y) && !has(c.x, c.y + 1);
    const ax0 = x0 - L, ax1 = x1 + R, ay0 = y0 - U, ay1 = y1 + D;
    const k = ch + grow * 0.4;
    if (tl) {
      g.moveTo(ax0, ay0 + k);
      g.lineTo(ax0 + k, ay0);
    } else g.moveTo(ax0, ay0);
    if (tr) {
      g.lineTo(ax1 - k, ay0);
      g.lineTo(ax1, ay0 + k);
    } else g.lineTo(ax1, ay0);
    if (br) {
      g.lineTo(ax1, ay1 - k);
      g.lineTo(ax1 - k, ay1);
    } else g.lineTo(ax1, ay1);
    if (bl) {
      g.lineTo(ax0 + k, ay1);
      g.lineTo(ax0, ay1 - k);
    } else g.lineTo(ax0, ay1);
    g.closePath();
  }
}

/** Only the outer boundary of the hull (for rim light and trim), as stroked segments. */
function outline(g: Ctx, cells: ModuleCell[], has: (x: number, y: number) => boolean, grow: number): void {
  g.beginPath();
  const ch = CELL * 0.24 + grow * 0.4;
  for (const c of cells) {
    const x0 = c.x * CELL - H - grow;
    const x1 = c.x * CELL + H + grow;
    const y0 = c.y * CELL - H - grow;
    const y1 = c.y * CELL + H + grow;
    const L = !has(c.x - 1, c.y), R = !has(c.x + 1, c.y), U = !has(c.x, c.y - 1), D = !has(c.x, c.y + 1);
    const tl = L && U, tr = R && U, br = R && D, bl = L && D;
    // Extend open edges past concave corners so the segments meet neighbours' edges cleanly.
    if (U) {
      g.moveTo(tl ? x0 + ch : has(c.x - 1, c.y - 1) ? x0 + grow * 2 : x0, y0);
      g.lineTo(tr ? x1 - ch : has(c.x + 1, c.y - 1) ? x1 - grow * 2 : x1, y0);
    }
    if (D) {
      g.moveTo(bl ? x0 + ch : has(c.x - 1, c.y + 1) ? x0 + grow * 2 : x0, y1);
      g.lineTo(br ? x1 - ch : has(c.x + 1, c.y + 1) ? x1 - grow * 2 : x1, y1);
    }
    if (L) {
      g.moveTo(x0, tl ? y0 + ch : has(c.x - 1, c.y - 1) ? y0 + grow * 2 : y0);
      g.lineTo(x0, bl ? y1 - ch : has(c.x - 1, c.y + 1) ? y1 - grow * 2 : y1);
    }
    if (R) {
      g.moveTo(x1, tr ? y0 + ch : has(c.x + 1, c.y - 1) ? y0 + grow * 2 : y0);
      g.lineTo(x1, br ? y1 - ch : has(c.x + 1, c.y + 1) ? y1 - grow * 2 : y1);
    }
    if (tl) {
      g.moveTo(x0, y0 + ch);
      g.lineTo(x0 + ch, y0);
    }
    if (tr) {
      g.moveTo(x1 - ch, y0);
      g.lineTo(x1, y0 + ch);
    }
    if (br) {
      g.moveTo(x1, y1 - ch);
      g.lineTo(x1 - ch, y1);
    }
    if (bl) {
      g.moveTo(x0 + ch, y1);
      g.lineTo(x0, y1 - ch);
    }
  }
}

function plating(g: Ctx, c: ModuleCell, pal: Palette, seed: number): void {
  const x0 = c.x * CELL - H;
  const y0 = c.y * CELL - H;
  const pick = hash2(c.x, c.y, seed + 7);
  // Panel subdivision varies per cell so the plating doesn't read as a grid.
  const splits: [number, number, number, number][] =
    pick < 0.3
      ? [[0, 0, 1, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]
      : pick < 0.55
        ? [[0, 0, 0.5, 1], [0.5, 0, 0.5, 0.6], [0.5, 0.6, 0.5, 0.4]]
        : pick < 0.8
          ? [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]
          : [[0, 0, 1, 0.35], [0, 0.35, 1, 0.65]];
  splits.forEach(([px, py, pw, ph], i) => {
    const x = x0 + px * CELL + 0.35;
    const y = y0 + py * CELL + 0.35;
    const w = pw * CELL - 0.7;
    const h = ph * CELL - 0.7;
    const v = (hash2(c.x * 7 + i, c.y * 13 - i, seed) - 0.5) * 0.16;
    g.fillStyle = rgb(shade(pal.base, v));
    g.fillRect(x, y, w, h);
    const lg = g.createLinearGradient(x, y, x + w, y + h);
    lg.addColorStop(0, 'rgba(255,255,255,0.10)');
    lg.addColorStop(1, 'rgba(0,0,0,0.16)');
    g.fillStyle = lg;
    g.fillRect(x, y, w, h);
    // Seam (dark) and bevel (light on the top-left edges).
    g.strokeStyle = 'rgba(8,10,14,0.6)';
    g.lineWidth = 0.45;
    g.strokeRect(x, y, w, h);
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    g.lineWidth = 0.3;
    g.beginPath();
    g.moveTo(x + 0.45, y + h - 0.45);
    g.lineTo(x + 0.45, y + 0.45);
    g.lineTo(x + w - 0.45, y + 0.45);
    g.stroke();
    // Rivets on some panels.
    if (hash2(c.x + i, c.y, seed + 3) < 0.55) {
      for (const [rx, ry] of [[x + 1, y + 1], [x + w - 1, y + 1], [x + 1, y + h - 1], [x + w - 1, y + h - 1]]) rivet(g, rx, ry, 0.32);
    }
  });
}

function rivet(g: Ctx, x: number, y: number, r: number): void {
  g.fillStyle = 'rgba(10,12,16,0.7)';
  g.beginPath();
  g.arc(x + 0.12, y + 0.12, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = 'rgba(230,236,245,0.45)';
  g.beginPath();
  g.arc(x - 0.08, y - 0.08, r * 0.6, 0, Math.PI * 2);
  g.fill();
}

/** Heavy frame members where modules join, so the ship reads as one welded structure. */
function structuralRibs(g: Ctx, cells: ModuleCell[], has: (x: number, y: number) => boolean): void {
  g.lineCap = 'butt';
  for (const c of cells) {
    const cx = c.x * CELL;
    const cy = c.y * CELL;
    if (has(c.x + 1, c.y)) rib(g, cx + H, cy - H + 2, cx + H, cy + H - 2);
    if (has(c.x, c.y + 1)) rib(g, cx - H + 2, cy + H, cx + H - 2, cy + H);
  }
}

function rib(g: Ctx, x0: number, y0: number, x1: number, y1: number): void {
  g.strokeStyle = 'rgba(6,8,12,0.75)';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
  g.strokeStyle = 'rgba(200,210,225,0.18)';
  g.lineWidth = 0.4;
  g.beginPath();
  g.moveTo(x0 - 0.5, y0 - 0.5);
  g.lineTo(x1 - 0.5, y1 - 0.5);
  g.stroke();
  const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / 4));
  for (let i = 0; i <= n; i++) rivet(g, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, 0.3);
}

/** Faction livery along the outer edges of the hull. */
function paintStripes(g: Ctx, cells: ModuleCell[], has: (x: number, y: number) => boolean, pal: Palette, seed: number): void {
  if (pal.stripe === 'none') return;
  for (const c of cells) {
    if (c.type === 'cargo' || c.type === 'thruster') continue;
    const cx = c.x * CELL;
    const cy = c.y * CELL;
    for (const side of [-1, 1]) {
      if (has(c.x, c.y + side)) continue;
      const y = cy + side * (H - 3.2) - (side > 0 ? 1.6 : 0);
      g.save();
      g.beginPath();
      g.rect(cx - H, y, CELL, 1.6);
      g.clip();
      g.fillStyle = rgb(pal.paint, 0.9);
      g.fillRect(cx - H, y, CELL, 1.6);
      if (pal.stripe === 'hazard') {
        g.fillStyle = rgb(pal.paint2, 0.9);
        for (let i = -2; i < 8; i++) {
          g.beginPath();
          const sx = cx - H + i * 3;
          g.moveTo(sx, y + 1.6);
          g.lineTo(sx + 1.5, y);
          g.lineTo(sx + 3, y);
          g.lineTo(sx + 1.5, y + 1.6);
          g.fill();
        }
      } else if (pal.stripe === 'saw') {
        g.fillStyle = rgb(pal.paint2, 0.95);
        for (let i = 0; i < 7; i++) {
          const sx = cx - H + i * 3;
          g.beginPath();
          g.moveTo(sx, side > 0 ? y + 1.6 : y);
          g.lineTo(sx + 1.5, side > 0 ? y : y + 1.6);
          g.lineTo(sx + 3, side > 0 ? y + 1.6 : y);
          g.fill();
        }
      } else if (hash2(c.x, c.y, seed) < 0.5) {
        g.fillStyle = rgb(pal.paint2, 0.8);
        g.fillRect(cx - H, y + 0.55, CELL, 0.5);
      }
      g.restore();
    }
  }
}

/** Per-pixel pass: grime, grain, scuffs and (for some styles) corrosion. */
function weather(cv: HTMLCanvasElement, pal: Palette, seed: number): void {
  const g = cv.getContext('2d')!;
  const img = g.getImageData(0, 0, cv.width, cv.height);
  const d = img.data;
  const W = cv.width;
  const rust: RGB = [122, 64, 30];
  const rust2: RGB = [72, 40, 22];
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    if (d[i + 3] === 0) continue;
    const x = p % W;
    const y = (p / W) | 0;
    const wx = x * Q;
    const wy = y * Q;
    const grime = fbm(wx * 0.035, wy * 0.035, 3, seed);
    const streak = fbm(wx * 0.012, wy * 0.09, 2, seed + 9);
    let k = 0.78 + grime * 0.32 + (streak - 0.5) * 0.12 + (hash2(x, y, seed) - 0.5) * 0.07;
    let r = d[i] * k, gg = d[i + 1] * k, b = d[i + 2] * k;
    if (pal.corroded) {
      const c = fbm(wx * 0.022 + 40, wy * 0.022, 4, seed + 3);
      if (c > 0.52) {
        const t = Math.min(1, (c - 0.52) * 5);
        const col = hash2(x >> 1, y >> 1, seed + 5) < 0.25 ? rust2 : rust;
        r = r + (col[0] - r) * t * 0.8;
        gg = gg + (col[1] - gg) * t * 0.8;
        b = b + (col[2] - b) * t * 0.8;
      }
    }
    // Light scuffs on high spots.
    if (grime > 0.68 && hash2(x, y, seed + 11) < 0.12) {
      r += 22;
      gg += 22;
      b += 24;
    }
    d[i] = r;
    d[i + 1] = gg;
    d[i + 2] = b;
  }
  g.putImageData(img, 0, 0);
}

function rustVeins(g: Ctx, e: Ctx, cells: ModuleCell[], has: (x: number, y: number) => boolean, rnd: () => number): void {
  const veins = cells.length + 1;
  for (let v = 0; v < veins; v++) {
    const c = cells[Math.floor(rnd() * cells.length)];
    let x = c.x * CELL + (rnd() - 0.5) * CELL;
    let y = c.y * CELL + (rnd() - 0.5) * CELL;
    let a = rnd() * Math.PI * 2;
    const pts: [number, number][] = [[x, y]];
    for (let i = 0; i < 14; i++) {
      a += (rnd() - 0.5) * 0.9;
      x += Math.cos(a) * 1.6;
      y += Math.sin(a) * 1.6;
      if (!has(Math.round(x / CELL), Math.round(y / CELL))) break;
      pts.push([x, y]);
    }
    if (pts.length < 4) continue;
    const path = (ctx: Ctx) => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
    };
    g.lineCap = 'round';
    path(g);
    g.strokeStyle = 'rgba(28,36,12,0.85)';
    g.lineWidth = 1.1;
    g.stroke();
    g.strokeStyle = 'rgba(96,124,34,0.85)';
    g.lineWidth = 0.45;
    g.stroke();
    path(e);
    e.strokeStyle = 'rgba(169,207,58,0.3)';
    e.lineWidth = 0.3;
    e.stroke();
    // Growth nodules along the vein.
    for (let k = 0; k < 2; k++) {
      const [nx, ny] = pts[Math.floor(rnd() * pts.length)];
      const r = 0.6 + rnd() * 0.9;
      g.fillStyle = '#2f3c12';
      g.beginPath();
      g.arc(nx, ny, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(150,190,60,0.55)';
      g.beginPath();
      g.arc(nx - r * 0.3, ny - r * 0.3, r * 0.4, 0, Math.PI * 2);
      g.fill();
      if (rnd() < 0.5) {
        e.fillStyle = 'rgba(190,255,90,0.7)';
        e.beginPath();
        e.arc(nx, ny, r * 0.35, 0, Math.PI * 2);
        e.fill();
      }
    }
  }
}

/** Cartographer hulls: fine conduits etched into the plating, glowing faintly. */
function circuitry(g: Ctx, e: Ctx, cells: ModuleCell[], rnd: () => number): void {
  for (const c of cells) {
    if (c.type === 'thruster') continue;
    const n = 2 + Math.floor(rnd() * 2);
    for (let k = 0; k < n; k++) {
      let x = c.x * CELL + (rnd() - 0.5) * CELL * 0.8;
      let y = c.y * CELL + (rnd() - 0.5) * CELL * 0.8;
      const pts: [number, number][] = [[x, y]];
      let horiz = rnd() < 0.5;
      for (let i = 0; i < 3; i++) {
        const l = (2 + rnd() * 5) * (rnd() < 0.5 ? -1 : 1);
        if (horiz) x += l;
        else y += l;
        x = Math.max(c.x * CELL - H + 1, Math.min(c.x * CELL + H - 1, x));
        y = Math.max(c.y * CELL - H + 1, Math.min(c.y * CELL + H - 1, y));
        pts.push([x, y]);
        horiz = !horiz;
      }
      for (const [ctx, style, w] of [[g, 'rgba(2,6,10,0.9)', 0.8], [e, 'rgba(143,227,255,0.85)', 0.42]] as [Ctx, string, number][]) {
        ctx.strokeStyle = style;
        ctx.lineWidth = w;
        ctx.beginPath();
        pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
        ctx.stroke();
      }
      const [ex, ey] = pts[pts.length - 1];
      g.fillStyle = '#04080c';
      g.fillRect(ex - 0.7, ey - 0.7, 1.4, 1.4);
      e.fillStyle = 'rgba(190,245,255,0.9)';
      e.fillRect(ex - 0.4, ey - 0.4, 0.8, 0.8);
    }
  }
}

/** A refitted module wears its mark: one chevron for Mk II, two for Mk III, in the hull's trim colour. */
function refitMarks(g: Ctx, e: Ctx, pal: Palette, c: ModuleCell): void {
  const n = (c.mk ?? 1) - 1;
  const x0 = c.x * CELL - H + 1.6;
  const y0 = c.y * CELL + H - 2.2;
  for (let i = 0; i < n; i++) {
    const x = x0 + i * 2.2;
    const path = (ctx: Ctx) => {
      ctx.beginPath();
      ctx.moveTo(x, y0 - 1.1);
      ctx.lineTo(x + 1, y0);
      ctx.lineTo(x, y0 + 1.1);
    };
    path(g);
    g.strokeStyle = 'rgba(4,6,8,0.9)';
    g.lineWidth = 1;
    g.stroke();
    path(g);
    g.strokeStyle = '#e8eef5';
    g.lineWidth = 0.45;
    g.stroke();
    path(e);
    e.strokeStyle = pal.lit ? pal.trim : 'rgba(0,0,0,0)';
    e.lineWidth = 0.5;
    e.stroke();
  }
}

// ---------------------------------------------------------------------------------------------
// Module hardware. Each draws centred on its cell (±H), +x is the bow.

type ArtFn = (g: Ctx, e: Ctx, pal: Palette, r: () => number, open: Open, s: ShipSprite, cx: number, cy: number) => void;

function metalGrad(g: Ctx, x0: number, y0: number, x1: number, y1: number, c: RGB, lo = -0.35, hi = 0.25): CanvasGradient {
  const lg = g.createLinearGradient(x0, y0, x1, y1);
  lg.addColorStop(0, rgb(shade(c, hi)));
  lg.addColorStop(0.5, rgb(c));
  lg.addColorStop(1, rgb(shade(c, lo)));
  return lg;
}

/** Cylinder shading across the short axis (light band off-centre). */
function cylGrad(g: Ctx, x0: number, y0: number, x1: number, y1: number, c: RGB): CanvasGradient {
  const lg = g.createLinearGradient(x0, y0, x1, y1);
  lg.addColorStop(0, rgb(shade(c, -0.55)));
  lg.addColorStop(0.3, rgb(shade(c, 0.35)));
  lg.addColorStop(0.45, rgb(shade(c, 0.1)));
  lg.addColorStop(1, rgb(shade(c, -0.6)));
  return lg;
}

function chamferRect(g: Ctx, x: number, y: number, w: number, h: number, k: number): void {
  g.beginPath();
  g.moveTo(x + k, y);
  g.lineTo(x + w - k, y);
  g.lineTo(x + w, y + k);
  g.lineTo(x + w, y + h - k);
  g.lineTo(x + w - k, y + h);
  g.lineTo(x + k, y + h);
  g.lineTo(x, y + h - k);
  g.lineTo(x, y + k);
  g.closePath();
}

function raisedPlate(g: Ctx, x: number, y: number, w: number, h: number, k: number, c: RGB): void {
  chamferRect(g, x + 0.5, y + 0.6, w, h, k);
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fill();
  chamferRect(g, x, y, w, h, k);
  g.fillStyle = metalGrad(g, x, y, x + w, y + h, c);
  g.fill();
  g.strokeStyle = 'rgba(8,10,14,0.8)';
  g.lineWidth = 0.4;
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.22)';
  g.lineWidth = 0.35;
  g.beginPath();
  g.moveTo(x + 0.4, y + h - k);
  g.lineTo(x + 0.4, y + k);
  g.lineTo(x + k, y + 0.4);
  g.lineTo(x + w - k, y + 0.4);
  g.stroke();
}

function windows(e: Ctx, g: Ctx, pal: Palette, pts: [number, number][], w = 1.1, h = 0.8): void {
  for (const [x, y] of pts) {
    g.fillStyle = '#05070a';
    g.fillRect(x - w / 2 - 0.2, y - h / 2 - 0.2, w + 0.4, h + 0.4);
    if (!pal.lit) continue;
    e.fillStyle = pal.window;
    e.globalAlpha = 0.95;
    e.fillRect(x - w / 2, y - h / 2, w, h);
    e.globalAlpha = 0.25;
    e.fillRect(x - w, y - h, w * 2, h * 2);
    e.globalAlpha = 1;
  }
}

function pipe(g: Ctx, x0: number, y0: number, x1: number, y1: number, wdt: number, c: RGB): void {
  g.lineCap = 'round';
  g.strokeStyle = rgb(shade(c, -0.6));
  g.lineWidth = wdt + 0.5;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
  g.strokeStyle = rgb(c);
  g.lineWidth = wdt;
  g.stroke();
  const dx = x1 - x0, dy = y1 - y0;
  const l = Math.hypot(dx, dy) || 1;
  const nx = (-dy / l) * wdt * 0.22, ny = (dx / l) * wdt * 0.22;
  g.strokeStyle = rgb(shade(c, 0.45), 0.8);
  g.lineWidth = wdt * 0.25;
  g.beginPath();
  g.moveTo(x0 - nx, y0 - ny);
  g.lineTo(x1 - nx, y1 - ny);
  g.stroke();
  g.lineCap = 'butt';
}

function vents(g: Ctx, x: number, y: number, w: number, h: number, n: number, vertical = false): void {
  g.fillStyle = 'rgba(6,8,10,0.85)';
  g.fillRect(x, y, w, h);
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    g.fillStyle = 'rgba(150,160,175,0.55)';
    if (vertical) g.fillRect(x + t * w - 0.2, y + 0.3, 0.4, h - 0.6);
    else g.fillRect(x + 0.3, y + t * h - 0.2, w - 0.6, 0.4);
  }
  g.strokeStyle = 'rgba(255,255,255,0.15)';
  g.lineWidth = 0.25;
  g.strokeRect(x, y, w, h);
}

const MODULE_ART: Record<ModuleType, ArtFn> = {
  core(g, e, pal) {
    // Bridge superstructure.
    raisedPlate(g, -8.6, -7.6, 16.4, 15.2, 3, shade(pal.base, 0.08));
    raisedPlate(g, -6.8, -5.4, 11, 10.8, 2, shade(pal.base, 0.18));
    // Paint band across the top.
    g.fillStyle = rgb(pal.paint, 0.9);
    g.fillRect(-6.2, -4.9, 2.2, 9.8);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(-4, -4.9, 0.3, 9.8);
    // Canopy.
    g.beginPath();
    g.moveTo(1.2, -4.6);
    g.lineTo(6.6, -3.2);
    g.lineTo(8.6, 0);
    g.lineTo(6.6, 3.2);
    g.lineTo(1.2, 4.6);
    g.closePath();
    g.fillStyle = '#05070a';
    g.fill();
    g.beginPath();
    g.moveTo(1.8, -3.9);
    g.lineTo(6.2, -2.7);
    g.lineTo(7.8, 0);
    g.lineTo(6.2, 2.7);
    g.lineTo(1.8, 3.9);
    g.closePath();
    const cg = g.createLinearGradient(1.8, -3.9, 7.8, 3);
    cg.addColorStop(0, pal.glass[0]);
    cg.addColorStop(0.6, pal.glass[1]);
    cg.addColorStop(1, pal.glass[0]);
    g.fillStyle = cg;
    g.fill();
    // Canopy frame struts and a specular streak.
    g.strokeStyle = 'rgba(10,12,16,0.9)';
    g.lineWidth = 0.4;
    g.beginPath();
    g.moveTo(4.4, -3.3);
    g.lineTo(4.4, 3.3);
    g.moveTo(1.8, 0);
    g.lineTo(7.8, 0);
    g.stroke();
    g.strokeStyle = 'rgba(220,245,255,0.55)';
    g.lineWidth = 0.45;
    g.beginPath();
    g.moveTo(2.4, -3.1);
    g.lineTo(5.8, -2.1);
    g.stroke();
    if (pal.lit) {
      e.globalAlpha = 0.28;
      e.fillStyle = pal.trim;
      e.beginPath();
      e.moveTo(1.8, -3.9);
      e.lineTo(6.2, -2.7);
      e.lineTo(7.8, 0);
      e.lineTo(6.2, 2.7);
      e.lineTo(1.8, 3.9);
      e.closePath();
      e.fill();
      e.globalAlpha = 1;
    }
    // Sensor mast + dish behind the canopy.
    g.fillStyle = rgb(shade(pal.base, -0.4));
    g.beginPath();
    g.arc(-2.3, -2.4, 1.6, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(220,230,240,0.6)';
    g.lineWidth = 0.35;
    g.beginPath();
    g.arc(-2.3, -2.4, 1.1, -2.2, 0.6);
    g.stroke();
    vents(g, -3.6, 0.8, 3, 2.6, 4, true);
    windows(e, g, pal, [[-7.6, -2.4], [-7.6, 0], [-7.6, 2.4]], 0.6, 1);
    windows(e, g, pal, [[-2, -6.5], [0, -6.5], [2, -6.5], [-2, 6.5], [0, 6.5], [2, 6.5]], 1, 0.55);
  },

  hull(g, e, pal, r, open) {
    const kind = r();
    if (kind < 0.22) {
      vents(g, -5, -3.5, 10, 7, 6);
    } else if (kind < 0.42) {
      // Hatch.
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.beginPath();
      g.arc(0.3, 0.4, 4.6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = metalGrad(g, -4.5, -4.5, 4.5, 4.5, shade(pal.base, 0.1));
      g.beginPath();
      g.arc(0, 0, 4.4, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(8,10,14,0.85)';
      g.lineWidth = 0.5;
      g.stroke();
      g.beginPath();
      g.arc(0, 0, 3.2, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 0.7;
      g.beginPath();
      g.moveTo(-3.1, 0);
      g.lineTo(3.1, 0);
      g.moveTo(0, -3.1);
      g.lineTo(0, 3.1);
      g.stroke();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        rivet(g, Math.cos(a) * 3.8, Math.sin(a) * 3.8, 0.3);
      }
    } else if (kind < 0.62) {
      // Conduits running the length of the cell.
      const pc = shade(pal.base, -0.05);
      pipe(g, -H, -3.2, H, -3.2, 1.6, pc);
      pipe(g, -H, 0.2, H, 0.2, 1.1, shade(pal.paint, -0.25));
      pipe(g, -H, 3.4, H, 3.4, 1.6, pc);
      for (const x of [-5, 4]) {
        g.fillStyle = rgb(shade(pal.base, -0.35));
        g.fillRect(x, -4.6, 1.4, 9.4);
        g.fillStyle = 'rgba(255,255,255,0.2)';
        g.fillRect(x, -4.6, 0.35, 9.4);
      }
    } else if (kind < 0.82) {
      // Habitation strip with a row of lit windows.
      raisedPlate(g, -7.5, -4, 15, 8, 1.6, shade(pal.base, 0.12));
      const y = open.up ? -1.6 : open.down ? 1.6 : 0;
      windows(e, g, pal, [[-5, y], [-2.5, y], [0, y], [2.5, y], [5, y]], 1.3, 1);
      vents(g, -6.5, y > 0 ? -3 : 1.8, 5, 1.6, 3, true);
    } else {
      // Sensor cluster.
      raisedPlate(g, -5, -5, 10, 10, 2, shade(pal.base, 0.05));
      g.fillStyle = rgb(shade(pal.base, -0.5));
      g.beginPath();
      g.arc(-1.5, -1, 2.4, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(210,225,240,0.65)';
      g.lineWidth = 0.4;
      g.beginPath();
      g.arc(-1.5, -1, 1.6, 0.5, 3.6);
      g.stroke();
      g.strokeStyle = 'rgba(20,22,26,0.9)';
      g.lineWidth = 0.5;
      g.beginPath();
      g.moveTo(2, 2.5);
      g.lineTo(6.5, 5.5);
      g.stroke();
      if (pal.lit) {
        e.fillStyle = pal.trim;
        e.beginPath();
        e.arc(6.5, 5.5, 0.6, 0, Math.PI * 2);
        e.fill();
      }
      rivet(g, 2.5, -3, 0.45);
    }
  },

  armor(g, _e, pal, r, open) {
    const c = shade(pal.base, -0.08);
    raisedPlate(g, -9.4, -9.4, 18.8, 18.8, 2.6, shade(c, 0.05));
    raisedPlate(g, -6.6, -6.6, 13.2, 13.2, 1.6, shade(c, 0.16));
    // Heavy bolts around the border.
    for (const t of [-7.8, 0, 7.8]) {
      rivet(g, t, -7.9, 0.55);
      rivet(g, t, 7.9, 0.55);
      rivet(g, -7.9, t, 0.55);
      rivet(g, 7.9, t, 0.55);
    }
    // Hazard chevrons on an exposed edge.
    const side = open.front ? 'front' : open.up ? 'up' : open.down ? 'down' : null;
    if (side) {
      g.save();
      if (side === 'front') g.rotate(Math.PI / 2);
      if (side === 'down') g.rotate(Math.PI);
      g.beginPath();
      g.rect(-5.5, -6.2, 11, 2.2);
      g.clip();
      g.fillStyle = rgb(pal.paint);
      g.fillRect(-5.5, -6.2, 11, 2.2);
      g.fillStyle = 'rgba(15,15,18,0.85)';
      for (let i = -3; i < 5; i++) {
        g.beginPath();
        g.moveTo(-5.5 + i * 2.6, -4);
        g.lineTo(-4.2 + i * 2.6, -6.2);
        g.lineTo(-2.9 + i * 2.6, -6.2);
        g.lineTo(-4.2 + i * 2.6, -4);
        g.fill();
      }
      g.restore();
    }
    // Impact scars.
    for (let i = 0; i < 2; i++) {
      const x = (r() - 0.5) * 10;
      const y = (r() - 0.5) * 10;
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath();
      g.arc(x, y, 0.9 + r(), 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.lineWidth = 0.25;
      g.beginPath();
      g.arc(x, y, 1 + r(), 3.6, 5.5);
      g.stroke();
    }
  },

  thruster(g, e, pal, _r, open, s, cx, cy) {
    raisedPlate(g, -8.8, -8.4, 15.4, 16.8, 2.4, shade(pal.base, -0.04));
    // Cooling fins.
    for (let i = 0; i < 5; i++) {
      const x = -6.5 + i * 2.6;
      g.fillStyle = 'rgba(8,10,14,0.8)';
      g.fillRect(x, -7.2, 1, 2.4);
      g.fillRect(x, 4.8, 1, 2.4);
      g.fillStyle = 'rgba(255,255,255,0.2)';
      g.fillRect(x, -7.2, 0.3, 2.4);
      g.fillRect(x, 4.8, 0.3, 2.4);
    }
    // Fuel feed.
    pipe(g, -6, 0, 6.5, 0, 2.2, shade(pal.base, 0.1));
    g.fillStyle = rgb(pal.paint);
    g.fillRect(2.2, -1.1, 1.2, 2.2);
    if (open.back) {
      // Engine bell.
      const bx0 = -8.6;
      const bx1 = -16.5;
      g.beginPath();
      g.moveTo(bx0, -4.2);
      g.lineTo(bx1, -6.6);
      g.lineTo(bx1, 6.6);
      g.lineTo(bx0, 4.2);
      g.closePath();
      g.fillStyle = cylGrad(g, 0, -6.6, 0, 6.6, shade(pal.base, -0.1));
      g.fill();
      g.strokeStyle = 'rgba(6,8,10,0.9)';
      g.lineWidth = 0.45;
      g.stroke();
      for (const t of [0.33, 0.66]) {
        const x = bx0 + (bx1 - bx0) * t;
        const hh = 4.2 + 2.4 * t;
        g.strokeStyle = 'rgba(8,10,14,0.7)';
        g.lineWidth = 0.4;
        g.beginPath();
        g.moveTo(x, -hh);
        g.lineTo(x, hh);
        g.stroke();
      }
      // Nozzle mouth.
      g.fillStyle = '#0a0b0e';
      g.fillRect(bx1 - 0.8, -6.6, 1.6, 13.2);
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.fillRect(bx1 - 0.8, -6.6, 1.6, 0.4);
      if (pal.lit) {
        e.fillStyle = pal.engine;
        e.globalAlpha = 0.85;
        e.fillRect(bx1 - 0.4, -5.6, 0.9, 11.2);
        e.globalAlpha = 1;
      }
      s.nozzles.push({ x: cx + bx1 - 0.4, y: cy });
    } else {
      // Internal drive coil.
      g.fillStyle = '#0b0d11';
      g.beginPath();
      g.arc(-3, 0, 4.4, 0, Math.PI * 2);
      g.fill();
      for (const rr of [3.6, 2.6, 1.6]) {
        g.strokeStyle = rgb(shade(pal.paint, -0.2));
        g.lineWidth = 0.5;
        g.beginPath();
        g.arc(-3, 0, rr, 0, Math.PI * 2);
        g.stroke();
      }
      if (pal.lit) {
        e.fillStyle = pal.engine;
        e.globalAlpha = 0.6;
        e.beginPath();
        e.arc(-3, 0, 1.2, 0, Math.PI * 2);
        e.fill();
        e.globalAlpha = 1;
      }
    }
  },

  blaster(g, _e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -8.4, -8.4, 16.8, 16.8, 3, shade(pal.base, 0.02));
    turretRing(g, pal, 6.2);
    s.turrets.push({ x: cx, y: cy, type: 'blaster' });
  },

  cannon(g, _e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -9, -9, 18, 18, 3.2, shade(pal.base, -0.05));
    // Hazard ring.
    g.save();
    g.beginPath();
    g.arc(0, 0, 8.2, 0, Math.PI * 2);
    g.arc(0, 0, 7, 0, Math.PI * 2, true);
    g.clip();
    for (let i = 0; i < 16; i++) {
      g.fillStyle = i % 2 ? rgb(pal.paint) : '#141418';
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, 9, (i / 16) * Math.PI * 2, ((i + 1) / 16) * Math.PI * 2);
      g.fill();
    }
    g.restore();
    turretRing(g, pal, 6.8);
    s.turrets.push({ x: cx, y: cy, type: 'cannon' });
  },

  flak(g, _e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -8.6, -8.6, 17.2, 17.2, 3, shade(pal.base, -0.03));
    // Shell hoppers at the back corners.
    for (const sy of [-1, 1]) {
      const y = sy * 6 - 1.8;
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(-7.6, y + 0.4, 3.6, 3.6);
      g.fillStyle = metalGrad(g, -8, y, -4.4, y + 3.6, hex('#6b5a3a'));
      g.fillRect(-8, y, 3.6, 3.6);
      g.strokeStyle = 'rgba(6,8,10,0.85)';
      g.lineWidth = 0.35;
      g.strokeRect(-8, y, 3.6, 3.6);
      g.fillStyle = rgb(pal.paint, 0.9);
      g.fillRect(-7.6, y + 1.5, 2.8, 0.6);
    }
    turretRing(g, pal, 6.2);
    s.turrets.push({ x: cx, y: cy, type: 'flak' });
  },

  laser(g, e, pal, _r, _o, s, cx, cy) {
    beamBase(g, e, pal, '#ff4f7a', 6);
    s.turrets.push({ x: cx, y: cy, type: 'laser' });
  },

  lance(g, e, pal, _r, _o, s, cx, cy) {
    beamBase(g, e, pal, '#7ab8ff', 6.8);
    s.turrets.push({ x: cx, y: cy, type: 'lance' });
  },

  prism(g, e, pal, _r, _o, s, cx, cy) {
    // A Cartographer mount: an obsidian plate with a ring of glass studs.
    raisedPlate(g, -8.6, -8.6, 17.2, 17.2, 4, hex('#232a36'));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const x = Math.cos(a) * 7.3, y = Math.sin(a) * 7.3;
      g.fillStyle = '#05090e';
      g.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
      e.fillStyle = '#8fe3ff';
      e.globalAlpha = pal.lit ? 0.85 : 0;
      e.fillRect(x - 0.45, y - 0.45, 0.9, 0.9);
      e.globalAlpha = 1;
    }
    turretRing(g, pal, 5.8);
    s.turrets.push({ x: cx, y: cy, type: 'prism' });
  },

  railgun(g, e, pal, _r, _o, s, cx, cy) {
    railBase(g, e, pal);
    s.turrets.push({ x: cx, y: cy, type: 'railgun' });
  },

  gauss(g, e, pal, _r, _o, s, cx, cy) {
    railBase(g, e, pal);
    // Capacitor banks either side.
    for (const sy of [-1, 1]) {
      g.fillStyle = cylGrad(g, -8, sy * 7.4 - 1, -8, sy * 7.4 + 1, hex('#3a4656'));
      g.fillRect(-7.6, sy * 7.4 - 0.9, 15.2, 1.8);
      for (let i = 0; i < 5; i++) {
        g.fillStyle = 'rgba(4,6,8,0.8)';
        g.fillRect(-6.6 + i * 3, sy * 7.4 - 0.9, 0.4, 1.8);
      }
    }
    s.turrets.push({ x: cx, y: cy, type: 'gauss' });
  },

  repeater(g, _e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -8.6, -8.6, 17.2, 17.2, 3, shade(pal.base, 0));
    // Ammunition belt feed curling into the ring.
    pipe(g, -8, 5.5, -3.2, 5.5, 1.6, hex('#6a5a3a'));
    pipe(g, -8, -5.5, -3.2, -5.5, 1.6, hex('#6a5a3a'));
    turretRing(g, pal, 6.4);
    s.turrets.push({ x: cx, y: cy, type: 'repeater' });
  },

  missile(g, e, pal) {
    launcher(g, e, pal, 2, 3, 2.1);
  },

  swarm(g, e, pal) {
    launcher(g, e, pal, 3, 3, 1.5);
  },

  pointdef(g, e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -7.4, -7.4, 14.8, 14.8, 2.6, shade(pal.base, 0.04));
    vents(g, -6.4, -6.4, 3, 12.8, 4, false);
    e.fillStyle = '#ffe08a';
    e.globalAlpha = pal.lit ? 0.8 : 0;
    e.fillRect(5.2, -5.8, 0.9, 0.9);
    e.globalAlpha = 1;
    turretRing(g, pal, 4.8);
    s.turrets.push({ x: cx, y: cy, type: 'pointdef' });
  },

  miner(g, e, pal, _r, open, s, cx, cy) {
    raisedPlate(g, -8.8, -7, 12, 14, 2, shade(pal.base, 0.04));
    // Heat-sink fins.
    for (let i = 0; i < 6; i++) {
      const x = -7.6 + i * 1.7;
      g.fillStyle = 'rgba(6,8,10,0.85)';
      g.fillRect(x, -5.6, 0.8, 11.2);
      g.fillStyle = 'rgba(200,215,230,0.35)';
      g.fillRect(x + 0.8, -5.6, 0.35, 11.2);
    }
    const reach = open.front ? 13 : 8.5;
    // Emitter prongs.
    for (const sy of [-1, 1]) {
      g.beginPath();
      g.moveTo(2.4, sy * 5.6);
      g.lineTo(reach, sy * 2.6);
      g.lineTo(reach, sy * 1.6);
      g.lineTo(2.4, sy * 2.2);
      g.closePath();
      g.fillStyle = metalGrad(g, 0, sy * 5.6, 0, sy * 1.6, shade(pal.base, 0.15));
      g.fill();
      g.strokeStyle = 'rgba(6,8,10,0.85)';
      g.lineWidth = 0.4;
      g.stroke();
      g.fillStyle = rgb(pal.paint);
      g.fillRect(reach - 2.2, sy > 0 ? sy * 1.7 : sy * 2.6, 1.4, 0.9);
    }
    // Focusing lens.
    const lx = reach - 4.2;
    g.fillStyle = '#06140c';
    g.beginPath();
    g.moveTo(lx + 2.6, 0);
    g.lineTo(lx, -2.2);
    g.lineTo(lx - 2.6, 0);
    g.lineTo(lx, 2.2);
    g.closePath();
    g.fill();
    const lg = g.createLinearGradient(lx - 2, -2, lx + 2, 2);
    lg.addColorStop(0, pal.lit ? '#d8ffe8' : '#4a5a50');
    lg.addColorStop(0.4, pal.lit ? '#3fd98a' : '#1f3a2a');
    lg.addColorStop(1, '#0c3a22');
    g.fillStyle = lg;
    g.beginPath();
    g.moveTo(lx + 1.9, 0);
    g.lineTo(lx, -1.6);
    g.lineTo(lx - 1.9, 0);
    g.lineTo(lx, 1.6);
    g.closePath();
    g.fill();
    e.fillStyle = '#7dffb2';
    e.globalAlpha = 0.7;
    e.beginPath();
    e.arc(lx, 0, 1.3, 0, Math.PI * 2);
    e.fill();
    e.globalAlpha = 1;
    s.lens.push({ x: cx + lx, y: cy });
  },

  cargo(g, _e, pal, r) {
    const colors: RGB[] = [hex('#a4552c'), hex('#2f5f8c'), hex('#68783a'), hex('#8b9097'), hex('#b38a2c'), hex('#7a3a4a')];
    for (const [y, hgt] of [[-8.6, 8], [0.6, 8]] as [number, number][]) {
      const col = colors[Math.floor(r() * colors.length)];
      const x = -8.6, w = 17.2;
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(x + 0.4, y + 0.5, w, hgt);
      g.fillStyle = metalGrad(g, x, y, x, y + hgt, col, -0.3, 0.2);
      g.fillRect(x, y, w, hgt);
      // Corrugation.
      for (let i = 1; i < 14; i++) {
        const cx = x + i * 1.2;
        g.fillStyle = 'rgba(0,0,0,0.28)';
        g.fillRect(cx, y + 0.8, 0.35, hgt - 1.6);
        g.fillStyle = 'rgba(255,255,255,0.12)';
        g.fillRect(cx + 0.35, y + 0.8, 0.25, hgt - 1.6);
      }
      // End frames.
      g.fillStyle = rgb(shade(col, -0.5));
      g.fillRect(x, y, 1.2, hgt);
      g.fillRect(x + w - 1.2, y, 1.2, hgt);
      g.strokeStyle = 'rgba(6,8,10,0.9)';
      g.lineWidth = 0.4;
      g.strokeRect(x, y, w, hgt);
      // Stencil marks.
      g.fillStyle = 'rgba(240,235,220,0.55)';
      g.fillRect(x + 2.5 + r() * 6, y + hgt / 2 - 0.4, 2.2, 0.35);
      g.fillRect(x + 2.5 + r() * 6, y + hgt / 2 + 0.6, 1.2, 0.35);
    }
    // Tie-down straps.
    for (const x of [-3, 3]) {
      g.fillStyle = 'rgba(12,12,14,0.85)';
      g.fillRect(x, -9, 0.9, 18);
      g.fillStyle = rgb(pal.paint, 0.6);
      g.fillRect(x, -0.6, 0.9, 1.2);
    }
  },

  shield(g, e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -8.6, -8.6, 17.2, 17.2, 3, shade(pal.base, 0.02));
    // Pylons.
    for (const [px, py] of [[-6, -6], [6, -6], [6, 6], [-6, 6]]) {
      g.fillStyle = rgb(shade(pal.base, -0.45));
      g.fillRect(px - 1.3, py - 1.3, 2.6, 2.6);
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.fillRect(px - 1.3, py - 1.3, 2.6, 0.4);
      e.fillStyle = '#8fd8ff';
      e.globalAlpha = pal.lit ? 0.9 : 0;
      e.fillRect(px - 0.5, py - 0.5, 1, 1);
      e.globalAlpha = 1;
    }
    // Emitter dish.
    g.fillStyle = '#0b0e14';
    g.beginPath();
    g.arc(0, 0, 5.8, 0, Math.PI * 2);
    g.fill();
    const rg = g.createRadialGradient(-1.2, -1.2, 0.5, 0, 0, 5);
    rg.addColorStop(0, pal.lit ? '#d8e6f4' : '#6a7078');
    rg.addColorStop(0.5, '#5d6f86');
    rg.addColorStop(1, '#1d2532');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(0, 0, 5, 0, Math.PI * 2);
    g.fill();
    for (const rr of [3.8, 2.6]) {
      g.strokeStyle = 'rgba(10,14,20,0.8)';
      g.lineWidth = 0.35;
      g.beginPath();
      g.arc(0, 0, rr, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = '#0d2a3a';
    g.beginPath();
    g.arc(0, 0, 1.7, 0, Math.PI * 2);
    g.fill();
    e.fillStyle = '#8fd8ff';
    e.beginPath();
    e.arc(0, 0, 1.3, 0, Math.PI * 2);
    e.fill();
    s.shields.push({ x: cx, y: cy });
  },

  // ------------------------------------------------------------------------------------ station modules

  hub(g, e, pal, _r, _o, s, cx, cy) {
    // A docking ring round a squat command block.
    raisedPlate(g, -9.4, -9.4, 18.8, 18.8, 4.2, shade(pal.base, 0.02));
    g.fillStyle = '#090b10';
    g.beginPath();
    g.arc(0, 0, 8.2, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = metalGrad(g, -8, -8, 8, 8, shade(pal.base, 0.25));
    g.lineWidth = 2.2;
    g.beginPath();
    g.arc(0, 0, 7, 0, Math.PI * 2);
    g.stroke();
    // Docking clamps on the ring.
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      g.save();
      g.rotate(a);
      g.fillStyle = rgb(pal.paint, 0.95);
      g.fillRect(5.6, -1.1, 3, 2.2);
      g.fillStyle = 'rgba(0,0,0,0.45)';
      g.fillRect(5.6, 0.6, 3, 0.5);
      g.restore();
    }
    raisedPlate(g, -4.4, -4.4, 8.8, 8.8, 2, shade(pal.base, 0.2));
    windows(e, g, pal, [[-2.2, -2.2], [0, -2.2], [2.2, -2.2], [-2.2, 2.2], [0, 2.2], [2.2, 2.2]], 1, 0.7);
    if (pal.lit) {
      e.strokeStyle = pal.trim;
      e.globalAlpha = 0.45;
      e.lineWidth = 0.4;
      e.beginPath();
      e.arc(0, 0, 7.9, 0, Math.PI * 2);
      e.stroke();
      e.globalAlpha = 1;
    }
    s.reactors.push({ x: cx, y: cy });
  },

  truss(g, _e, pal, r, open) {
    // Girders to every neighbour, cross-braced.
    const c = shade(pal.base, -0.1);
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(-H, -H, CELL, CELL);
    const beams: [number, number][] = [];
    if (!open.front) beams.push([H, 0]);
    if (!open.back) beams.push([-H, 0]);
    if (!open.up) beams.push([0, -H]);
    if (!open.down) beams.push([0, H]);
    if (!beams.length) beams.push([H, 0], [-H, 0]);
    for (const [x, y] of beams) pipe(g, 0, 0, x, y, 2.4, c);
    g.strokeStyle = rgb(shade(c, 0.2), 0.7);
    g.lineWidth = 0.5;
    g.beginPath();
    g.moveTo(-7, -7);
    g.lineTo(7, 7);
    g.moveTo(7, -7);
    g.lineTo(-7, 7);
    g.stroke();
    g.strokeStyle = rgb(shade(c, -0.3), 0.9);
    g.strokeRect(-7, -7, 14, 14);
    raisedPlate(g, -2.4, -2.4, 4.8, 4.8, 1, shade(pal.base, 0.15));
    if (r() < 0.5) rivet(g, 0, 0, 0.5);
  },

  bulwark(g, _e, pal, r) {
    raisedPlate(g, -9.6, -9.6, 19.2, 19.2, 2.4, shade(pal.base, -0.15));
    // Rock-cut slabs, set like masonry.
    const rows = 3;
    for (let i = 0; i < rows; i++) {
      const y = -8.4 + i * 5.8;
      const off = i % 2 ? 2.8 : 0;
      for (let x = -8.4 - off; x < 8.4; x += 5.6) {
        const x0 = Math.max(-8.4, x);
        const x1 = Math.min(8.4, x + 5.2);
        if (x1 - x0 < 1) continue;
        raisedPlate(g, x0, y, x1 - x0, 5.2, 0.8, shade(hex('#5a5650'), (r() - 0.5) * 0.25));
      }
    }
  },

  silo(g, _e, pal) {
    raisedPlate(g, -9.2, -9.2, 18.4, 18.4, 3, shade(pal.base, -0.05));
    // A domed tank, banded.
    const rg = g.createRadialGradient(-2.6, -2.6, 0.5, 0, 0, 8.4);
    rg.addColorStop(0, rgb(shade(hex('#8a7a62'), 0.45)));
    rg.addColorStop(0.55, rgb(hex('#6b5a44')));
    rg.addColorStop(1, rgb(shade(hex('#6b5a44'), -0.6)));
    g.fillStyle = rg;
    g.beginPath();
    g.arc(0, 0, 7.8, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(10,8,6,0.85)';
    g.lineWidth = 0.5;
    for (const k of [7.8, 5.2, 2.6]) {
      g.beginPath();
      g.arc(0, 0, k, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = rgb(pal.paint, 0.9);
    g.fillRect(-7.6, -0.6, 2.4, 1.2);
    g.fillRect(5.2, -0.6, 2.4, 1.2);
  },

  solar(g, e, pal) {
    // A spine with collector panels either side.
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(-9.4, -9.4, 18.8, 18.8);
    pipe(g, 0, -H, 0, H, 1.6, shade(pal.base, 0));
    for (const sx of [-1, 1]) {
      const x0 = sx < 0 ? -9.2 : 1.4;
      g.fillStyle = '#0a1830';
      g.fillRect(x0, -9.2, 7.8, 18.4);
      const lg = g.createLinearGradient(x0, -9.2, x0 + 7.8, 9.2);
      lg.addColorStop(0, 'rgba(120,180,255,0.35)');
      lg.addColorStop(0.5, 'rgba(40,80,150,0.15)');
      lg.addColorStop(1, 'rgba(10,20,40,0.1)');
      g.fillStyle = lg;
      g.fillRect(x0, -9.2, 7.8, 18.4);
      g.strokeStyle = 'rgba(150,190,230,0.35)';
      g.lineWidth = 0.25;
      for (let i = 1; i < 6; i++) {
        g.beginPath();
        g.moveTo(x0, -9.2 + (i * 18.4) / 6);
        g.lineTo(x0 + 7.8, -9.2 + (i * 18.4) / 6);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(x0 + 3.9, -9.2);
      g.lineTo(x0 + 3.9, 9.2);
      g.stroke();
      if (pal.lit) {
        e.fillStyle = '#5aa8ff';
        e.globalAlpha = 0.12;
        e.fillRect(x0, -9.2, 7.8, 18.4);
        e.globalAlpha = 1;
      }
    }
  },

  refinery(g, e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -9.2, -9.2, 18.4, 18.4, 3, shade(pal.base, -0.08));
    // Two smelting stacks and a crucible glowing between them.
    for (const [x, y] of [[-4.6, -4.6], [4.6, 4.6]] as [number, number][]) {
      g.fillStyle = cylGrad(g, x - 2.6, y, x + 2.6, y, hex('#5a4a3a'));
      g.beginPath();
      g.arc(x, y, 2.8, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#0a0806';
      g.beginPath();
      g.arc(x, y, 1.6, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#120a06';
    g.fillRect(-3, 1.4, 4.8, 4.8);
    const rg = g.createRadialGradient(-0.6, 3.8, 0.2, -0.6, 3.8, 2.6);
    rg.addColorStop(0, pal.lit ? '#fff2c0' : '#3a3028');
    rg.addColorStop(0.5, pal.lit ? '#ff8a2a' : '#2a2018');
    rg.addColorStop(1, '#1a0a04');
    g.fillStyle = rg;
    g.fillRect(-2.6, 1.8, 4, 4);
    pipe(g, 4.6, -6, 4.6, 1.6, 1.2, hex('#6a5a48'));
    vents(g, -7.6, 1.6, 3.4, 5.6, 4, true);
    if (pal.lit) {
      e.fillStyle = '#ff9a3a';
      e.globalAlpha = 0.75;
      e.fillRect(-2.2, 2.2, 3.2, 3.2);
      e.globalAlpha = 1;
    }
    s.lens.push({ x: cx - 0.6, y: cy + 3.8 });
  },

  dronebay(g, e, pal) {
    raisedPlate(g, -9.2, -9.2, 18.4, 18.4, 3, shade(pal.base, 0.02));
    // A hangar mouth with hazard-striped doors.
    g.fillStyle = '#05070a';
    g.fillRect(-6.4, -5, 12.8, 10);
    for (let i = 0; i < 6; i++) {
      g.fillStyle = i % 2 ? '#1a1a1a' : rgb(hex('#e3a72f'), 0.9);
      g.fillRect(-6.4 + i * 2.13, -6.6, 2.13, 1.4);
      g.fillRect(-6.4 + i * 2.13, 5.2, 2.13, 1.4);
    }
    // A drone parked in the bay.
    g.fillStyle = metalGrad(g, -2, -2, 2, 2, shade(pal.base, 0.3));
    g.beginPath();
    g.moveTo(3, 0);
    g.lineTo(-2, -2.4);
    g.lineTo(-1, 0);
    g.lineTo(-2, 2.4);
    g.closePath();
    g.fill();
    if (pal.lit) {
      e.fillStyle = '#7dffb2';
      e.globalAlpha = 0.6;
      e.fillRect(-6, -4.6, 0.6, 9.2);
      e.fillRect(5.4, -4.6, 0.6, 9.2);
      e.globalAlpha = 1;
    }
  },

  yard(g, e, pal) {
    // Two gantry rails with a cradle between them.
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(-9.6, -9.6, 19.2, 19.2);
    for (const y of [-7.4, 7.4]) {
      g.fillStyle = cylGrad(g, 0, y - 1.6, 0, y + 1.6, shade(pal.base, 0.05));
      g.fillRect(-9.6, y - 1.6, 19.2, 3.2);
      for (let x = -8; x <= 8; x += 4) {
        g.fillStyle = 'rgba(6,8,10,0.8)';
        g.fillRect(x - 0.2, y - 1.6, 0.4, 3.2);
      }
    }
    g.strokeStyle = rgb(hex('#e3c05a'), 0.85);
    g.lineWidth = 0.9;
    for (const x of [-4, 3.5]) {
      g.beginPath();
      g.moveTo(x, -6);
      g.lineTo(x, 6);
      g.stroke();
    }
    g.strokeStyle = 'rgba(120,130,140,0.5)';
    g.lineWidth = 0.35;
    g.beginPath();
    for (let y = -5; y <= 5; y += 2.5) {
      g.moveTo(-4, y);
      g.lineTo(3.5, y);
    }
    g.stroke();
    if (pal.lit) {
      e.fillStyle = '#ffe08a';
      for (const [x, y] of [[-9, -7.4], [9, -7.4], [-9, 7.4], [9, 7.4]] as [number, number][]) {
        e.globalAlpha = 0.85;
        e.fillRect(x - 0.4, y - 0.4, 0.8, 0.8);
      }
      e.globalAlpha = 1;
    }
  },

  repairbay(g, e, pal, _r, _o, s, cx, cy) {
    raisedPlate(g, -9.2, -9.2, 18.4, 18.4, 3, shade(pal.base, 0));
    // Four manipulator arms folded round a lit cradle.
    g.fillStyle = '#07090c';
    g.beginPath();
    g.arc(0, 0, 4.6, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      g.save();
      g.rotate(a);
      pipe(g, 4.4, 0, 8, -2.2, 1.1, hex('#6a7480'));
      g.fillStyle = rgb(pal.paint, 0.9);
      g.fillRect(7.4, -3, 1.4, 1.6);
      g.restore();
    }
    g.strokeStyle = 'rgba(143,227,255,0.6)';
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(-2, 0);
    g.lineTo(2, 0);
    g.moveTo(0, -2);
    g.lineTo(0, 2);
    g.stroke();
    s.shields.push({ x: cx, y: cy });
    void e;
  },

  market(g, e, pal, r) {
    raisedPlate(g, -9.2, -9.2, 18.4, 18.4, 3, shade(pal.base, 0.05));
    // Stacked cargo containers and a lit concourse.
    const colors = ['#8a3a2a', '#3a5a7a', '#7a6a2a', '#4a6a3a', '#6a3a6a'];
    for (let i = 0; i < 4; i++) {
      const x = -8 + (i % 2) * 4.4;
      const y = -8 + Math.floor(i / 2) * 4.2;
      raisedPlate(g, x, y, 4, 3.8, 0.4, hex(colors[Math.floor(r() * colors.length)]));
    }
    raisedPlate(g, 1.6, -8.4, 6.8, 16.8, 1.6, shade(pal.base, 0.18));
    windows(e, g, pal, [[5, -6], [5, -3.6], [5, -1.2], [5, 1.2], [5, 3.6], [5, 6]], 1.4, 1);
    vents(g, -8, 1, 8, 6.4, 5);
  },

  reactor(g, e, pal, _r, open, s, cx, cy) {
    raisedPlate(g, -9, -9, 18, 18, 3.4, shade(pal.base, -0.06));
    // Coolant lines to neighbouring modules.
    const pc = hex('#4a5a6a');
    if (!open.front) pipe(g, 5, -2.5, H, -2.5, 1.3, pc);
    if (!open.back) pipe(g, -H, 2.5, -5, 2.5, 1.3, pc);
    if (!open.up) pipe(g, 2.5, -H, 2.5, -5, 1.3, pc);
    if (!open.down) pipe(g, -2.5, 5, -2.5, H, 1.3, pc);
    // Radial fin housing.
    g.fillStyle = '#0c0e13';
    g.beginPath();
    g.arc(0, 0, 7.4, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      g.strokeStyle = i % 2 ? 'rgba(150,160,175,0.6)' : 'rgba(70,78,90,0.9)';
      g.lineWidth = 0.55;
      g.beginPath();
      g.moveTo(Math.cos(a) * 4.6, Math.sin(a) * 4.6);
      g.lineTo(Math.cos(a) * 7, Math.sin(a) * 7);
      g.stroke();
    }
    g.strokeStyle = rgb(pal.paint, 0.9);
    g.lineWidth = 0.6;
    g.beginPath();
    g.arc(0, 0, 4.3, 0, Math.PI * 2);
    g.stroke();
    // Containment core.
    const rg = g.createRadialGradient(0, 0, 0.3, 0, 0, 3.8);
    rg.addColorStop(0, pal.lit ? '#fff0ff' : '#4a4050');
    rg.addColorStop(0.4, pal.lit ? '#c87cff' : '#2a2430');
    rg.addColorStop(1, pal.lit ? '#2a0f40' : '#101014');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(0, 0, 3.6, 0, Math.PI * 2);
    g.fill();
    e.fillStyle = '#d39bff';
    e.globalAlpha = pal.lit ? 0.8 : 0;
    e.beginPath();
    e.arc(0, 0, 3, 0, Math.PI * 2);
    e.fill();
    e.globalAlpha = 1;
    s.reactors.push({ x: cx, y: cy });
  },
};

/** Beam laser mount: cooling fins round a turret ring, with a coloured focusing crystal showing at the back. */
function beamBase(g: Ctx, e: Ctx, pal: Palette, glow: string, ring: number): void {
  raisedPlate(g, -8.8, -8.8, 17.6, 17.6, 3.2, shade(pal.base, -0.04));
  for (let i = 0; i < 5; i++) {
    const y = -7.6 + i * 3.8;
    g.fillStyle = 'rgba(6,8,10,0.85)';
    g.fillRect(-8.2, y - 0.4, 2.6, 0.8);
    g.fillStyle = 'rgba(200,215,230,0.3)';
    g.fillRect(-8.2, y - 0.4, 2.6, 0.25);
  }
  g.fillStyle = '#05070a';
  g.fillRect(-8.3, -1.4, 2.4, 2.8);
  e.fillStyle = glow;
  e.globalAlpha = pal.lit ? 0.85 : 0;
  e.fillRect(-7.9, -1, 1.6, 2);
  e.globalAlpha = 1;
  turretRing(g, pal, ring);
}

/** Railgun mount: heavy plate, power conduits, and a blue glow in the capacitor slot. */
function railBase(g: Ctx, e: Ctx, pal: Palette): void {
  raisedPlate(g, -9, -9, 18, 18, 3.4, shade(pal.base, -0.08));
  pipe(g, -8.4, -3, -5.4, -3, 1.2, hex('#3d4f66'));
  pipe(g, -8.4, 3, -5.4, 3, 1.2, hex('#3d4f66'));
  e.fillStyle = '#bfe8ff';
  e.globalAlpha = pal.lit ? 0.6 : 0;
  e.fillRect(-8.6, -0.5, 2.4, 1);
  e.globalAlpha = 1;
  turretRing(g, pal, 6.6);
}

/** A fixed missile launcher seen from above: rows of tubes, each with a warhead sitting in it. */
function launcher(g: Ctx, e: Ctx, pal: Palette, cols: number, rows: number, r: number): void {
  raisedPlate(g, -8.8, -8.8, 17.6, 17.6, 2.6, shade(pal.base, -0.02));
  // Hazard paint on the blast deflector at the bow.
  g.save();
  g.beginPath();
  g.rect(6.4, -8.2, 1.8, 16.4);
  g.clip();
  for (let i = 0; i < 10; i++) {
    g.fillStyle = i % 2 ? rgb(pal.paint) : '#141418';
    g.beginPath();
    g.moveTo(6.4, -8.2 + i * 2);
    g.lineTo(8.2, -8.2 + i * 2 - 1.8);
    g.lineTo(8.2, -8.2 + i * 2 + 0.2);
    g.lineTo(6.4, -8.2 + i * 2 + 2);
    g.fill();
  }
  g.restore();
  const sx = 12 / cols, sy = 14.4 / rows;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const x = -6.6 + sx * (i + 0.5), y = -7.2 + sy * (j + 0.5);
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.beginPath();
      g.arc(x + 0.3, y + 0.4, r + 0.2, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = metalGrad(g, x - r, y - r, x + r, y + r, shade(pal.base, 0.25));
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#07090c';
      g.beginPath();
      g.arc(x, y, r * 0.72, 0, Math.PI * 2);
      g.fill();
      // The warhead's nose cone.
      const rg = g.createRadialGradient(x - r * 0.25, y - r * 0.25, 0.1, x, y, r * 0.6);
      rg.addColorStop(0, '#f2e4c4');
      rg.addColorStop(0.5, rgb(pal.paint));
      rg.addColorStop(1, '#2a1a10');
      g.fillStyle = rg;
      g.beginPath();
      g.arc(x, y, r * 0.55, 0, Math.PI * 2);
      g.fill();
    }
  }
  e.fillStyle = '#ffb347';
  e.globalAlpha = pal.lit ? 0.75 : 0;
  e.fillRect(-8.2, -8.2, 1, 1);
  e.globalAlpha = 1;
}

function turretRing(g: Ctx, pal: Palette, r: number): void {
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.beginPath();
  g.arc(0.4, 0.5, r + 0.3, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = metalGrad(g, -r, -r, r, r, shade(pal.base, 0.1));
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(6,8,10,0.9)';
  g.lineWidth = 0.45;
  g.stroke();
  g.fillStyle = '#0a0c10';
  g.beginPath();
  g.arc(0, 0, r - 1.3, 0, Math.PI * 2);
  g.fill();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rivet(g, Math.cos(a) * (r - 0.65), Math.sin(a) * (r - 0.65), 0.28);
  }
}

// ---------------------------------------------------------------------------------------------
// Turret heads (drawn live so they can track targets)

const headCache = new Map<string, { cv: HTMLCanvasElement; ox: number; oy: number }>();

function turretHead(type: ModuleType, style: ArtStyle): { cv: HTMLCanvasElement; ox: number; oy: number } {
  const key = `${type}|${style}`;
  const hit = headCache.get(key);
  if (hit) return hit;
  const pal = PALETTES[style];
  const W = 26, Hh = 16, ox = 8, oy = 8;
  const [cv, g] = makeCanvas(W * PX, Hh * PX);
  g.setTransform(PX, 0, 0, PX, ox * PX, oy * PX);
  const body = shade(pal.base, 0.12);
  if (type !== 'cannon' && type !== 'blaster') {
    newHead(g, type, pal, body);
  } else if (type === 'cannon') {
    // Heavy single barrel with a muzzle brake.
    g.fillStyle = cylGrad(g, 0, -1.8, 0, 1.8, hex('#5a616c'));
    g.fillRect(2, -1.7, 12.5, 3.4);
    g.fillStyle = cylGrad(g, 0, -2.4, 0, 2.4, hex('#3d434c'));
    g.fillRect(13, -2.4, 3.4, 4.8);
    g.fillStyle = '#050608';
    g.fillRect(14.2, -2.4, 0.5, 4.8);
    g.fillRect(16.1, -1, 0.4, 2);
    g.strokeStyle = 'rgba(0,0,0,0.8)';
    g.lineWidth = 0.35;
    g.strokeRect(2, -1.7, 12.5, 3.4);
    chamferRect(g, -5.6, -5, 10.6, 10, 2.4);
    g.fillStyle = metalGrad(g, -5, -5, 5, 5, body);
    g.fill();
    g.strokeStyle = 'rgba(6,8,10,0.9)';
    g.lineWidth = 0.45;
    g.stroke();
    g.fillStyle = rgb(pal.paint);
    g.fillRect(-4.2, -3.8, 1.4, 7.6);
    vents(g, -1.8, -3.2, 4.4, 2.2, 3, true);
    rivet(g, 2.8, 2.6, 0.4);
    rivet(g, -1, 2.6, 0.4);
  } else {
    // Twin barrels.
    for (const y of [-2.1, 2.1]) {
      g.fillStyle = cylGrad(g, 0, y - 0.8, 0, y + 0.8, hex('#626a76'));
      g.fillRect(1.5, y - 0.75, 10.5, 1.5);
      g.fillStyle = '#2a2e35';
      g.fillRect(10.6, y - 0.95, 1.8, 1.9);
      g.fillStyle = '#050608';
      g.fillRect(12.1, y - 0.4, 0.4, 0.8);
    }
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.beginPath();
    g.arc(0.3, 0.4, 4.6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = metalGrad(g, -4.4, -4.4, 4.4, 4.4, body);
    g.beginPath();
    g.arc(0, 0, 4.4, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = 'rgba(6,8,10,0.9)';
    g.lineWidth = 0.45;
    g.stroke();
    g.fillStyle = rgb(pal.paint);
    g.beginPath();
    g.arc(0, 0, 4.4, 2.3, 3.98);
    g.lineTo(0, 0);
    g.fill();
    g.fillStyle = 'rgba(10,12,16,0.85)';
    g.beginPath();
    g.arc(0, 0, 1.6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.beginPath();
    g.arc(-1.4, -1.6, 1.1, 0, Math.PI * 2);
    g.fill();
  }
  const out = { cv, ox, oy };
  headCache.set(key, out);
  return out;
}

/** A barrel lying along +x from x0 to x1, centred on y. */
function barrel(g: Ctx, x0: number, x1: number, y: number, w: number, c: RGB): void {
  g.fillStyle = cylGrad(g, 0, y - w / 2, 0, y + w / 2, c);
  g.fillRect(x0, y - w / 2, x1 - x0, w);
  g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.lineWidth = 0.3;
  g.strokeRect(x0, y - w / 2, x1 - x0, w);
}

function roundBody(g: Ctx, r: number, body: RGB): void {
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.beginPath();
  g.arc(0.3, 0.4, r + 0.2, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = metalGrad(g, -r, -r, r, r, body);
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(6,8,10,0.9)';
  g.lineWidth = 0.45;
  g.stroke();
}

function lensAt(g: Ctx, x: number, y: number, r: number, light: string, mid: string): void {
  const rg = g.createRadialGradient(x - r * 0.3, y - r * 0.3, 0.1, x, y, r);
  rg.addColorStop(0, '#ffffff');
  rg.addColorStop(0.35, light);
  rg.addColorStop(1, mid);
  g.fillStyle = rg;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** Turret heads of the weapons beyond the blaster and cannon. */
function newHead(g: Ctx, type: ModuleType, pal: Palette, body: RGB): void {
  switch (type) {
    case 'flak': {
      // Four stubby barrels side by side, on a squat box.
      for (const y of [-3.3, -1.1, 1.1, 3.3]) barrel(g, 2, 9.6, y, 1.6, hex('#5e5a52'));
      g.fillStyle = '#050608';
      for (const y of [-3.3, -1.1, 1.1, 3.3]) g.fillRect(9.2, y - 0.45, 0.5, 0.9);
      g.fillStyle = cylGrad(g, 0, -4.6, 0, 4.6, hex('#3f3c36'));
      g.fillRect(6.6, -4.4, 1.4, 8.8);
      chamferRect(g, -5, -5.2, 9.6, 10.4, 2);
      g.fillStyle = metalGrad(g, -5, -5, 5, 5, body);
      g.fill();
      g.strokeStyle = 'rgba(6,8,10,0.9)';
      g.lineWidth = 0.45;
      g.stroke();
      g.fillStyle = rgb(pal.paint);
      g.fillRect(-3.8, -4, 1.3, 8);
      rivet(g, 2.6, -3.4, 0.4);
      rivet(g, 2.6, 3.4, 0.4);
      break;
    }
    case 'laser':
    case 'lance': {
      const lance = type === 'lance';
      const end = lance ? 15.6 : 13;
      const w = lance ? 2.6 : 2;
      barrel(g, 2, end - 1.5, 0, w, hex('#4f5560'));
      // Focusing coils.
      for (let i = 0; i < (lance ? 4 : 3); i++) {
        const x = 5 + i * 2.4;
        g.fillStyle = cylGrad(g, 0, -w / 2 - 0.5, 0, w / 2 + 0.5, hex(lance ? '#3a4a66' : '#5a3a44'));
        g.fillRect(x, -w / 2 - 0.5, 1, w + 1);
      }
      g.fillStyle = '#07080b';
      g.fillRect(end - 1.8, -w / 2 - 0.3, 1.9, w + 0.6);
      lensAt(g, end - 0.8, 0, w * 0.42, lance ? '#a8d4ff' : '#ff8aa6', lance ? '#1d3a6a' : '#5a0f22');
      if (lance) {
        chamferRect(g, -5.6, -5, 10.8, 10, 2.2);
        g.fillStyle = metalGrad(g, -5, -5, 5, 5, body);
        g.fill();
        g.strokeStyle = 'rgba(6,8,10,0.9)';
        g.lineWidth = 0.45;
        g.stroke();
        vents(g, -3.8, -3.6, 3.8, 7.2, 4, true);
      } else {
        roundBody(g, 4.3, body);
        g.fillStyle = 'rgba(10,12,16,0.85)';
        g.fillRect(-2.6, -0.7, 4.2, 1.4);
      }
      g.fillStyle = rgb(pal.paint);
      g.fillRect(lance ? 1.4 : 0.8, lance ? -4.4 : -3.6, 1.2, lance ? 8.8 : 7.2);
      break;
    }
    case 'prism': {
      // Forked mount holding a faceted crystal.
      for (const y of [-2.6, 2.6]) barrel(g, 1, 10.4, y, 1.1, hex('#2a3340'));
      g.beginPath();
      g.moveTo(13.2, 0);
      g.lineTo(9.6, -2.6);
      g.lineTo(6.4, 0);
      g.lineTo(9.6, 2.6);
      g.closePath();
      const cg = g.createLinearGradient(6.4, -2.6, 13.2, 2.6);
      cg.addColorStop(0, '#effcff');
      cg.addColorStop(0.35, '#8fe3ff');
      cg.addColorStop(0.7, '#2a8ab0');
      cg.addColorStop(1, '#0a2a3a');
      g.fillStyle = cg;
      g.fill();
      g.strokeStyle = 'rgba(2,10,16,0.9)';
      g.lineWidth = 0.35;
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.6)';
      g.lineWidth = 0.25;
      g.beginPath();
      g.moveTo(6.4, 0);
      g.lineTo(13.2, 0);
      g.moveTo(9.6, -2.6);
      g.lineTo(9.6, 2.6);
      g.stroke();
      // Hexagonal housing.
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 4.6, Math.sin(a) * 4.6);
      }
      g.closePath();
      g.fillStyle = metalGrad(g, -4.6, -4.6, 4.6, 4.6, hex('#2a3240'));
      g.fill();
      g.strokeStyle = 'rgba(2,6,10,0.9)';
      g.lineWidth = 0.45;
      g.stroke();
      lensAt(g, 0, 0, 1.6, '#8fe3ff', '#0a3a4a');
      break;
    }
    case 'railgun':
    case 'gauss': {
      const gauss = type === 'gauss';
      const end = gauss ? 17 : 15.4;
      // Twin rails with the bore between them.
      g.fillStyle = '#05070a';
      g.fillRect(2, -1.1, end - 2, 2.2);
      for (const y of [-1.7, 1.7]) barrel(g, 2, end, y, 1.2, hex(gauss ? '#6a7484' : '#56606e'));
      g.fillStyle = 'rgba(191,232,255,0.55)';
      g.fillRect(3, -0.25, end - 4, 0.5);
      if (gauss) {
        for (let i = 0; i < 5; i++) {
          g.fillStyle = cylGrad(g, 0, -2.8, 0, 2.8, hex('#8a6a3a'));
          g.fillRect(4 + i * 2.5, -2.8, 0.9, 5.6);
        }
      } else {
        for (const x of [6, 11]) {
          g.fillStyle = cylGrad(g, 0, -2.6, 0, 2.6, hex('#3a4452'));
          g.fillRect(x, -2.6, 1.2, 5.2);
        }
      }
      chamferRect(g, -6, -5.2, 10.8, 10.4, 2.6);
      g.fillStyle = metalGrad(g, -6, -5, 5, 5, body);
      g.fill();
      g.strokeStyle = 'rgba(6,8,10,0.9)';
      g.lineWidth = 0.45;
      g.stroke();
      g.fillStyle = rgb(pal.paint);
      g.fillRect(-4.8, -4, 1.3, 8);
      vents(g, -2.6, -3.4, 4.6, 6.8, 4, true);
      break;
    }
    case 'repeater': {
      // A rotary cluster of three barrels with a clamp ring.
      for (const y of [-1.5, 0, 1.5]) barrel(g, 2, 12.6, y, 1.1, hex('#5e6672'));
      g.fillStyle = cylGrad(g, 0, -2.6, 0, 2.6, hex('#2f343c'));
      g.fillRect(8.6, -2.5, 1.4, 5);
      g.fillRect(4.4, -2.5, 1, 5);
      g.fillStyle = '#050608';
      for (const y of [-1.5, 0, 1.5]) g.fillRect(12.3, y - 0.3, 0.4, 0.6);
      roundBody(g, 4.6, body);
      g.fillStyle = rgb(pal.paint);
      g.beginPath();
      g.arc(0, 0, 4.6, 2.3, 3.98);
      g.lineTo(0, 0);
      g.fill();
      g.fillStyle = 'rgba(10,12,16,0.85)';
      g.beginPath();
      g.arc(0, 0, 1.8, 0, Math.PI * 2);
      g.fill();
      break;
    }
    case 'pointdef': {
      for (const y of [-0.8, 0, 0.8]) barrel(g, 1.2, 8, y, 0.55, hex('#6a7280'));
      g.fillStyle = '#2a2e35';
      g.fillRect(6, -1.4, 0.8, 2.8);
      roundBody(g, 2.9, body);
      g.fillStyle = 'rgba(255,224,138,0.9)';
      g.fillRect(-1.2, -0.4, 0.8, 0.8);
      break;
    }
    default:
      roundBody(g, 4, body);
  }
}

// ---------------------------------------------------------------------------------------------
// Damage overlay

function damageOverlay(s: ShipSprite): HTMLCanvasElement {
  if (s.damage) return s.damage;
  const [cv, g] = makeCanvas(s.w * PX, s.h * PX);
  g.setTransform(PX, 0, 0, PX, -s.ox * PX, -s.oy * PX);
  const rnd = prng(s.seed + 99);
  const blots = s.cells.length * 2 + 2;
  for (let b = 0; b < blots; b++) {
    const c = s.cells[Math.floor(rnd() * s.cells.length)];
    const x = c.x * CELL + (rnd() - 0.5) * CELL * 0.8;
    const y = c.y * CELL + (rnd() - 0.5) * CELL * 0.8;
    const r = 2.5 + rnd() * 4.5;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(6,5,4,0.9)');
    rg.addColorStop(0.45, 'rgba(22,15,10,0.6)');
    rg.addColorStop(1, 'rgba(30,20,10,0)');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    if (rnd() < 0.4) {
      // Small torn breach with a few cracks running off it.
      const n = 9 + Math.floor(rnd() * 4);
      const pts: [number, number][] = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const rr = r * (0.12 + rnd() * 0.22);
        pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]);
      }
      g.beginPath();
      pts.forEach(([px, py], i) => (i ? g.lineTo(px, py) : g.moveTo(px, py)));
      g.closePath();
      g.fillStyle = '#020202';
      g.fill();
      g.strokeStyle = 'rgba(255,130,50,0.45)';
      g.lineWidth = 0.25;
      g.stroke();
      g.strokeStyle = 'rgba(5,4,3,0.75)';
      g.lineWidth = 0.25;
      for (let k = 0; k < 3; k++) {
        let cx = x, cy = y;
        let a = rnd() * Math.PI * 2;
        g.beginPath();
        g.moveTo(cx, cy);
        for (let j = 0; j < 4; j++) {
          a += (rnd() - 0.5) * 1.2;
          cx += Math.cos(a) * (0.8 + rnd());
          cy += Math.sin(a) * (0.8 + rnd());
          g.lineTo(cx, cy);
        }
        g.stroke();
      }
    }
  }
  // Keep the scorch inside the hull.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(s.base, 0, 0);
  s.damage = cv;
  return cv;
}

// ---------------------------------------------------------------------------------------------
// Live drawing

export interface ShipDrawOpts {
  time: number;
  thrust?: number;
  /** Aim point in ship-local coordinates, or null to face forward. */
  aim?: { x: number; y: number } | null;
  modules?: PlacedModule[];
  flash?: number;
  /** 0 = pristine, 1 = wrecked. */
  damage?: number;
  /** Engines idle / lights on. */
  alive?: boolean;
  seedSalt?: number;
}

/** Draw a layout in ship-local space (+x forward). The caller has already translated/rotated. */
export function drawShipArt(ctx: Ctx, cells: ModuleCell[], style: ArtStyle, o: ShipDrawOpts): ShipSprite {
  const s = shipSprite(cells, style, o.seedSalt ?? 0);
  const pal = PALETTES[style];
  const alive = o.alive ?? true;
  const thrust = Math.max(0, o.thrust ?? 0);
  const t = o.time;

  // Engine plumes (under the hull).
  if (alive && pal.lit && s.nozzles.length) {
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    for (const n of s.nozzles) {
      const flick = 0.85 + 0.15 * Math.sin(t * 40 + n.y * 3) + Math.random() * 0.1;
      const len = (4 + thrust * 26) * flick;
      const fg = ctx.createLinearGradient(n.x, 0, n.x - len, 0);
      fg.addColorStop(0, 'rgba(255,255,255,0.95)');
      fg.addColorStop(0.15, pal.engine);
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = fg;
      ctx.globalAlpha = 0.45 + thrust * 0.5;
      ctx.beginPath();
      ctx.moveTo(n.x, n.y - 5.2);
      ctx.quadraticCurveTo(n.x - len * 0.4, n.y - 4.5, n.x - len, n.y);
      ctx.quadraticCurveTo(n.x - len * 0.4, n.y + 4.5, n.x, n.y + 5.2);
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(n.x, n.y - 2.4);
      ctx.lineTo(n.x - len * 0.55, n.y);
      ctx.lineTo(n.x, n.y + 2.4);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.fill();
      ctx.globalAlpha = 1;
      drawGlow(ctx, pal.engine, n.x - 2, n.y, 10 + thrust * 14, 0.45 + thrust * 0.4);
    }
    ctx.globalCompositeOperation = prev;
  }

  ctx.drawImage(s.base, s.ox, s.oy, s.w, s.h);
  const dmg = o.damage ?? 0;
  if (dmg > 0.15) {
    ctx.globalAlpha = Math.min(1, (dmg - 0.15) * 1.4);
    ctx.drawImage(damageOverlay(s), s.ox, s.oy, s.w, s.h);
    ctx.globalAlpha = 1;
  }

  // Turret heads.
  const mods = o.modules;
  for (const tr of s.turrets) {
    const m = mods?.find((mm) => mm.x * CELL === tr.x && mm.y * CELL === tr.y);
    let ang = 0;
    if (o.aim) ang = Math.atan2(o.aim.y - tr.y, o.aim.x - tr.x);
    if (m?.down) {
      // Knocked out: the turret hangs where it last pointed.
      ang = m.turret ?? 0;
    } else if (m && (m.pulse || tr.type === 'pointdef')) {
      // A beam mid-pulse points where it's burning; point defense tracks its own targets (see combat.ts).
      ang = m.turret ?? 0;
    } else if (m) {
      const cur = m.turret ?? 0;
      let d = ang - cur;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      m.turret = cur + d * 0.25;
      ang = m.turret;
    }
    let recoil = 0;
    const def = MODULES[tr.type].weapon;
    if (m && def && m.cooldown > 0 && def.kind !== 'beam') {
      // Seconds since the shot: from the cooldown that shot set, which is longer than the weapon's own for NPCs.
      const since = (m.fired ?? def.cooldown) - m.cooldown;
      const kick = def.kind === 'rail' ? 2.8 : tr.type === 'cannon' ? 2.2 : def.kind === 'flak' ? 1.6 : 1.2;
      recoil = Math.min(1, Math.max(0, 1 - since / (def.kind === 'rail' ? 0.3 : 0.14))) * kick;
    }
    const head = turretHead(tr.type, style);
    ctx.save();
    ctx.translate(tr.x, tr.y);
    ctx.rotate(ang);
    ctx.drawImage(head.cv, -head.ox - recoil, -head.oy, head.cv.width / PX, head.cv.height / PX);
    ctx.restore();
  }

  // Emissive pass.
  const prev = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'lighter';
  if (alive) {
    ctx.globalAlpha = 0.92 + 0.08 * Math.sin(t * 7 + s.seed);
    ctx.drawImage(s.emissive, s.ox, s.oy, s.w, s.h);
    ctx.globalAlpha = 1;
    for (const r of s.reactors) drawGlow(ctx, '#c98aff', r.x, r.y, 9, 0.45 + 0.25 * Math.sin(t * 3 + r.x), 0.6);
    for (const r of s.shields) drawGlow(ctx, '#8fd8ff', r.x, r.y, 6, 0.5 + 0.2 * Math.sin(t * 5 + r.y), 0.6);
    for (const l of s.lens) drawGlow(ctx, '#7dffb2', l.x, l.y, 5, 0.6, 0.6);
    if (pal.lit) {
      const blink = (t + (s.seed % 100) / 37) % 1.6;
      if (s.port && blink < 0.9) drawGlow(ctx, '#ff3a3a', s.port.x, s.port.y, 5, blink < 0.12 ? 1 : 0.5, 0.7);
      if (s.starboard && blink < 0.9) drawGlow(ctx, '#3aff6a', s.starboard.x, s.starboard.y, 5, blink < 0.12 ? 1 : 0.5, 0.7);
      if (s.stern && blink > 1.3 && blink < 1.38) drawGlow(ctx, '#ffffff', s.stern.x, s.stern.y, 8, 1, 0.9);
    }
  }
  ctx.globalCompositeOperation = prev;
  if (mods) for (const m of mods) if (m.down) drawOffline(ctx, m, t, alive);
  ctx.globalCompositeOperation = 'lighter';
  if (o.flash && o.flash > 0) {
    ctx.globalAlpha = Math.min(0.85, o.flash * 7);
    ctx.drawImage(s.base, s.ox, s.oy, s.w, s.h);
    ctx.globalAlpha = 1;
  }
  ctx.globalCompositeOperation = prev;
  return s;
}

/**
 * A knocked-out module: its cell blacked and scorched over (lights and all), with an ember that gutters in the
 * breach. It brightens back as it's patched towards coming online.
 */
function drawOffline(ctx: Ctx, m: PlacedModule, t: number, alive: boolean): void {
  const cx = m.x * CELL;
  const cy = m.y * CELL;
  const fix = Math.min(1, m.hp / Math.max(1, moduleDef(m.type, m.mk ?? 1).hp * 0.35));
  const g = ctx.createRadialGradient(cx - 2, cy - 2, 1, cx, cy, H * 1.25);
  g.addColorStop(0, `rgba(4,3,2,${0.9 - fix * 0.35})`);
  g.addColorStop(0.6, `rgba(16,11,8,${0.75 - fix * 0.3})`);
  g.addColorStop(1, 'rgba(20,14,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - H - 2, cy - H - 2, H * 2 + 4, H * 2 + 4);
  if (!alive) return;
  const seed = (m.x * 7.1 + m.y * 3.7) % 6.28;
  const flick = 0.5 + 0.5 * Math.sin(t * 9 + seed) * Math.sin(t * 3.3 + seed * 2);
  const prev = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(ctx, '#ff7a2a', cx + Math.sin(seed) * 3, cy + Math.cos(seed) * 3, 6, 0.25 + flick * 0.45, 0.6);
  ctx.globalCompositeOperation = prev;
}

/** Faction colour used for a style's trim, for callers that need it. */
export function trimColor(style: ArtStyle): string {
  return PALETTES[style].trim;
}

export { rgb, mix };
