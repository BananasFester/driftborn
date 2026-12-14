import { CELL } from '../game/constants';
import { PROFILE_N, type PieceRef, type Rock, type Scar } from '../game/entities';
import type { ModuleCell } from '../game/ship';
import type { ModuleType } from '../game/types';
import { ART_SCALE, coarse, freeCanvas } from '../core/platform';
import { drawGlow } from './glow';
import { fbm, hex, makeCanvas, mix, prng, ramp, ridged, vnoise, type RGB } from './noise';
import { claimSlot } from './pieces';
import { freeShipSprite, shipSpriteOnce } from './shipArt';

/** Rock sprite pixels per world unit (lower on phones, see core/platform). */
const RPX = 2.5 * ART_SCALE;
/** Fixed light direction in sprite space (upper-left, towards the viewer). */
const L = (() => {
  const v = [-0.55, -0.65, 0.52];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

interface RockSprite {
  cv: HTMLCanvasElement;
  glow: HTMLCanvasElement | null;
  size: number; // world units across
}

const cache = new Map<number, RockSprite>();
const CACHE_MAX = coarse ? 150 : 400;

/**
 * Sprite generation is the slow part of drawing rocks (tens of milliseconds each), so it's
 * rationed: at most one new sprite per frame, and rocks still waiting get a quick stand-in shape.
 * prefetchRocks spends spare frames on rocks just off screen, so stand-ins are rarely seen.
 */
let budget = 0;
/** New sprites allowed per frame. Footage (tools/trailer) lifts it, so no stand-in is ever filmed. */
export const ART_BUDGET = { perFrame: 1 };

/** Called once per rendered frame. */
export function artFrame(): void {
  budget = ART_BUDGET.perFrame;
}

function rockSprite(rock: Rock, force = false): RockSprite | null {
  const hit = cache.get(rock.id);
  if (hit) {
    // Least recently drawn goes first when the cache is full.
    cache.delete(rock.id);
    cache.set(rock.id, hit);
    return hit;
  }
  if (budget <= 0 && !force) return null;
  budget--;
  const s = rock.kind === 'wreck' ? wreckSprite(rock) : stoneSprite(rock);
  // Cuts made before this sprite existed (it was evicted from the cache, or never drawn).
  for (const sc of rock.scars) applyScar(s, rock, sc);
  cache.set(rock.id, s);
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value as number;
    const old = cache.get(oldest)!;
    freeCanvas(old.cv);
    freeCanvas(old.glow);
    cache.delete(oldest);
  }
  return s;
}

/** Use a spare generation slot on the nearest rock that will scroll into view soon. */
export function prefetchRocks(rocks: Rock[], x0: number, y0: number, x1: number, y1: number, margin: number): void {
  if (budget <= 0) return;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  let best: Rock | null = null;
  let bd = Infinity;
  for (const r of rocks) {
    const { x, y } = r.pos;
    if (x < x0 - margin || x > x1 + margin || y < y0 - margin || y > y1 + margin || cache.has(r.id)) continue;
    const d = (x - cx) ** 2 + (y - cy) ** 2;
    if (d < bd) {
      bd = d;
      best = r;
    }
  }
  if (best) rockSprite(best);
}

function stoneSprite(rock: Rock): RockSprite {
  const style: StoneStyle = rock.exotic ? 'void' : rock.kind === 'crystal' ? 'crystal' : 'ore';
  return renderStone(rock.baseRadius, rock.shape, rock.id * 7919, style, RPX);
}

/** 'void': void glass, a violet crystal found in the Deep. */
export type StoneStyle = 'ore' | 'crystal' | 'moon' | 'void';

/** Shard colours: lit facet ramp, shadowed facet ramp, edge highlight, outline, glow. */
const SHARDS = {
  crystal: { lit: ['#1b5d70', '#5fd6e8', '#e8ffff'], dark: ['#0b2630', '#2a8fa6'], edge: 'rgba(220,255,255,0.8)', line: 'rgba(5,20,28,0.9)', glow: 'rgba(90,220,255,0.55)', glowShadow: '#5fe8ff' },
  void: { lit: ['#3a1d6e', '#a46cf0', '#f6e8ff'], dark: ['#170a30', '#6a3ab0'], edge: 'rgba(240,220,255,0.8)', line: 'rgba(16,6,30,0.9)', glow: 'rgba(180,110,255,0.55)', glowShadow: '#c48bff' },
};
type ShardColors = (typeof SHARDS)['crystal'];

/** Shaded, cratered rock. Also used for station cores. */
export function renderStone(R: number, shape: number[], seed: number, style: StoneStyle, RPX: number): RockSprite {
  const crystal = style === 'crystal' || style === 'void';
  const size = R * 2.6;
  const S = Math.ceil(size * RPX);
  const c = S / 2;
  const rnd = prng(seed);
  const edge = (a: number) => {
    const t = ((a / (Math.PI * 2)) % 1 + 1) % 1;
    const f = t * shape.length;
    const i = Math.floor(f);
    const k = f - i;
    const sm = k * k * (3 - 2 * k);
    const base = shape[i % shape.length] * (1 - sm) + shape[(i + 1) % shape.length] * sm;
    return R * base * (0.9 + 0.2 * fbm(t * 12, 0.5, 3, seed, 12));
  };

  // Craters.
  const craters: { x: number; y: number; r: number; d: number }[] = [];
  const nc = 3 + Math.floor(rnd() * (crystal ? 3 : style === 'moon' ? 10 : 6));
  for (let i = 0; i < nc; i++) {
    const a = rnd() * Math.PI * 2;
    const d = rnd() * R * 0.65;
    craters.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r: R * (0.1 + rnd() * 0.22), d: 0.5 + rnd() * 0.6 });
  }

  // Height field (world units) + mask.
  const hgt = new Float32Array(S * S);
  const mask = new Float32Array(S * S);
  const edgeCache = new Float32Array(720);
  for (let i = 0; i < 720; i++) edgeCache[i] = edge((i / 720) * Math.PI * 2);
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const x = (px - c) / RPX;
      const y = (py - c) / RPX;
      const r = Math.hypot(x, y);
      let a = Math.atan2(y, x);
      if (a < 0) a += Math.PI * 2;
      const e = edgeCache[Math.floor((a / (Math.PI * 2)) * 720) % 720];
      const idx = py * S + px;
      const m = Math.max(0, Math.min(1, (e - r) * RPX));
      mask[idx] = m;
      if (r >= e + 2) continue;
      const q = Math.min(1, r / e);
      let h = Math.sqrt(Math.max(0, 1 - q * q)) * R * 0.55;
      h += (fbm(x * 0.09, y * 0.09, 4, seed) - 0.5) * R * 0.22;
      h += (fbm(x * 0.35, y * 0.35, 2, seed + 5) - 0.5) * 1.6;
      for (const cr of craters) {
        const d = Math.hypot(x - cr.x, y - cr.y) / cr.r;
        if (d < 1) h -= (1 - d * d) * cr.r * 0.45 * cr.d;
        h += Math.exp(-((d - 1) ** 2) / 0.04) * cr.r * 0.12 * cr.d;
      }
      hgt[idx] = h;
    }
  }

  const [cv, g] = makeCanvas(S, S);
  const img = g.createImageData(S, S);
  const d = img.data;
  const stops: [number, RGB][] = style === 'void'
    ? [[0, hex('#1a1622')], [0.45, hex('#353045')], [0.8, hex('#52495f')], [1, hex('#71687e')]]
    : crystal
    ? [[0, hex('#1c2128')], [0.45, hex('#39434f')], [0.8, hex('#56626f')], [1, hex('#76818c')]]
    : style === 'moon'
      ? [[0, hex('#1d1c20')], [0.4, hex('#3b3a40')], [0.75, hex('#5c5a60')], [1, hex('#78757a')]]
      : [[0, hex('#2c241f')], [0.4, hex('#54453a')], [0.75, hex('#7a6655')], [1, hex('#988270')]];
  const ore: RGB = style === 'void' ? hex('#a46cf0') : crystal ? hex('#3fb8d0') : style === 'moon' ? hex('#8a3a3a') : hex('#d88d3c');
  const rimCol: RGB = crystal ? [60, 120, 170] : [90, 70, 130];
  const step = 2 / RPX;
  for (let py = 1; py < S - 1; py++) {
    for (let px = 1; px < S - 1; px++) {
      const idx = py * S + px;
      const m = mask[idx];
      if (m <= 0) continue;
      const dx = (hgt[idx + 1] - hgt[idx - 1]) / step;
      const dy = (hgt[idx + S] - hgt[idx - S]) / step;
      let nx = -dx, ny = -dy, nz = 1;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const diff = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      const x = (px - c) / RPX;
      const y = (py - c) / RPX;
      const alb = fbm(x * 0.05 + 3, y * 0.05, 3, seed + 2);
      let col = ramp(stops, Math.min(1, alb * 0.7 + 0.15 + (hgt[idx] / (R * 0.8)) * 0.3));
      // Strata bands.
      const band = vnoise(x * 0.04 + y * 0.11, 0.5, seed + 8);
      col = mix(col, [col[0] * 0.8, col[1] * 0.78, col[2] * 0.75], band * 0.35);
      const vein = ridged(x * 0.06, y * 0.06, 3, seed + 4);
      const veinK = Math.max(0, (vein - 0.78) * 6);
      let spec = 0;
      if (veinK > 0) {
        col = mix(col, ore, Math.min(1, veinK));
        const hv = [L[0], L[1], L[2] + 1];
        const hl = Math.hypot(hv[0], hv[1], hv[2]);
        spec = Math.pow(Math.max(0, (nx * hv[0] + ny * hv[1] + nz * hv[2]) / hl), 24) * veinK * 1.4;
      }
      // Grain.
      const grain = 0.9 + (((px * 73856093) ^ (py * 19349663)) & 255) / 255 * 0.18;
      const light = (0.16 + diff * 1.05) * grain;
      const rim = Math.pow(Math.max(0, 1 - nz), 2) * Math.max(0, nx * 0.5 + ny * 0.6) * 0.9;
      const o = idx * 4;
      d[o] = Math.min(255, col[0] * light + rimCol[0] * rim + 255 * spec);
      d[o + 1] = Math.min(255, col[1] * light + rimCol[1] * rim + 230 * spec);
      d[o + 2] = Math.min(255, col[2] * light + rimCol[2] * rim + 190 * spec);
      d[o + 3] = 255 * m;
    }
  }
  g.putImageData(img, 0, 0);

  let glow: HTMLCanvasElement | null = null;
  if (crystal) {
    const [gc, gg] = makeCanvas(S, S);
    for (const ctx of [g, gg]) ctx.setTransform(RPX, 0, 0, RPX, c, c);
    const n = 5 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2;
      const base = R * (0.15 + rnd() * 0.45);
      const len = R * (0.45 + rnd() * 0.55);
      const wid = R * (0.1 + rnd() * 0.1);
      const tilt = a + (rnd() - 0.5) * 0.8;
      shard(g, gg, Math.cos(a) * base, Math.sin(a) * base, tilt, len, wid, rnd, SHARDS[style === 'void' ? 'void' : 'crystal']);
    }
    glow = gc;
  }
  return { cv, glow, size };
}

function shard(g: CanvasRenderingContext2D, gl: CanvasRenderingContext2D, x: number, y: number, a: number, len: number, wid: number, rnd: () => number, col: ShardColors): void {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  const tip = len;
  const sh = len * 0.78;
  // Shadow.
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.beginPath();
  g.moveTo(1, -wid * 0.6 + 1);
  g.lineTo(sh + 1, -wid * 0.5 + 1);
  g.lineTo(tip + 1, 1);
  g.lineTo(sh + 1, wid * 0.5 + 1);
  g.lineTo(1, wid * 0.6 + 1);
  g.fill();
  // Lit facet.
  const lg = g.createLinearGradient(0, 0, tip, 0);
  lg.addColorStop(0, col.lit[0]);
  lg.addColorStop(0.6, col.lit[1]);
  lg.addColorStop(1, col.lit[2]);
  g.fillStyle = lg;
  g.beginPath();
  g.moveTo(0, -wid * 0.6);
  g.lineTo(sh, -wid * 0.5);
  g.lineTo(tip, 0);
  g.lineTo(0, 0);
  g.fill();
  // Shadowed facet.
  const dg = g.createLinearGradient(0, 0, tip, 0);
  dg.addColorStop(0, col.dark[0]);
  dg.addColorStop(1, col.dark[1]);
  g.fillStyle = dg;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(tip, 0);
  g.lineTo(sh, wid * 0.5);
  g.lineTo(0, wid * 0.6);
  g.fill();
  // Edges.
  g.strokeStyle = col.edge;
  g.lineWidth = 0.35;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(tip, 0);
  g.moveTo(sh, -wid * 0.5);
  g.lineTo(tip, 0);
  g.stroke();
  g.strokeStyle = col.line;
  g.lineWidth = 0.3;
  g.beginPath();
  g.moveTo(0, -wid * 0.6);
  g.lineTo(sh, -wid * 0.5);
  g.lineTo(tip, 0);
  g.lineTo(sh, wid * 0.5);
  g.lineTo(0, wid * 0.6);
  g.stroke();
  // Internal fracture glints.
  for (let i = 0; i < 2; i++) {
    const fx = sh * (0.3 + rnd() * 0.5);
    g.strokeStyle = 'rgba(255,255,255,0.5)';
    g.lineWidth = 0.2;
    g.beginPath();
    g.moveTo(fx, -wid * 0.3);
    g.lineTo(fx + wid * 0.4, wid * 0.1);
    g.stroke();
  }
  g.restore();

  gl.save();
  gl.translate(x, y);
  gl.rotate(a);
  gl.fillStyle = col.glow;
  gl.shadowColor = col.glowShadow;
  gl.shadowBlur = 14 * ART_SCALE;
  gl.beginPath();
  gl.moveTo(0, -wid * 0.5);
  gl.lineTo(sh, -wid * 0.4);
  gl.lineTo(tip, 0);
  gl.lineTo(sh, wid * 0.4);
  gl.lineTo(0, wid * 0.5);
  gl.fill();
  gl.restore();
}

const WRECK_PARTS: ModuleType[] = ['hull', 'hull', 'hull', 'armor', 'cargo', 'thruster', 'blaster', 'reactor', 'shield', 'core', 'cannon'];

function wreckSprite(rock: Rock): RockSprite {
  const R = rock.baseRadius;
  const rnd = prng(rock.id * 104729);
  // Grow a random hull blob that fits inside the rock radius.
  const reach = Math.max(1, Math.floor((R * 0.9) / CELL));
  const cells: ModuleCell[] = [{ x: 0, y: 0, type: 'hull' }];
  const taken = new Set(['0,0']);
  const target = Math.max(3, Math.round(reach * reach * 2.2 + rnd() * 3));
  let guard = 0;
  while (cells.length < target && guard++ < 400) {
    const from = cells[Math.floor(rnd() * cells.length)];
    const dir = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rnd() * 4)];
    const x = from.x + dir[0];
    const y = from.y + dir[1];
    if (Math.abs(x) > reach || Math.abs(y) > reach || taken.has(`${x},${y}`)) continue;
    taken.add(`${x},${y}`);
    cells.push({ x, y, type: WRECK_PARTS[Math.floor(rnd() * WRECK_PARTS.length)] });
  }
  const ship = shipSpriteOnce(cells, rock.infested ? 'rust' : 'derelict', rock.id);
  const size = Math.max(ship.w, ship.h) + 10;
  const S = Math.ceil(size * RPX);
  const [cv, g] = makeCanvas(S, S);
  g.setTransform(RPX, 0, 0, RPX, S / 2, S / 2);
  g.drawImage(ship.base, ship.ox, ship.oy, ship.w, ship.h);

  // Tear chunks out of the hull along jagged lines.
  g.globalCompositeOperation = 'destination-out';
  // Tears are sized to the hull plating, not the whole wreck, so big wrecks stay recognisable.
  const tears = 2 + Math.floor(cells.length / 5 + rnd() * 2);
  const tearEdges: [number, number][][] = [];
  for (let t = 0; t < tears; t++) {
    const c = cells[Math.floor(rnd() * cells.length)];
    const a = rnd() * Math.PI * 2;
    const cx = c.x * CELL + Math.cos(a) * CELL * 0.8;
    const cy = c.y * CELL + Math.sin(a) * CELL * 0.8;
    const size = CELL * (0.5 + rnd() * 0.9);
    const pts: [number, number][] = [];
    const n = 11;
    for (let i = 0; i < n; i++) {
      const aa = (i / n) * Math.PI * 2;
      const rr = size * (0.55 + rnd() * 0.5);
      pts.push([cx + Math.cos(aa) * rr, cy + Math.sin(aa) * rr]);
    }
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
    tearEdges.push(pts);
  }
  // Punctures.
  for (let i = 0; i < 3 + cells.length / 6; i++) {
    const pc = cells[Math.floor(rnd() * cells.length)];
    const x = pc.x * CELL + (rnd() - 0.5) * CELL;
    const y = pc.y * CELL + (rnd() - 0.5) * CELL;
    g.beginPath();
    for (let k = 0; k < 7; k++) {
      const aa = (k / 7) * Math.PI * 2;
      const rr = 1 + rnd() * 2.5;
      if (k) g.lineTo(x + Math.cos(aa) * rr, y + Math.sin(aa) * rr);
      else g.moveTo(x + Math.cos(aa) * rr, y + Math.sin(aa) * rr);
    }
    g.closePath();
    g.fill();
  }

  // Scorching and torn-metal edges, kept on what's left of the hull.
  g.globalCompositeOperation = 'source-atop';
  for (const pts of tearEdges) {
    g.strokeStyle = 'rgba(8,6,4,0.85)';
    g.lineWidth = 3.5;
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    g.strokeStyle = 'rgba(150,140,130,0.5)';
    g.lineWidth = 0.5;
    g.stroke();
  }
  for (let i = 0; i < 4 + cells.length / 3; i++) {
    const sc = cells[Math.floor(rnd() * cells.length)];
    const x = sc.x * CELL + (rnd() - 0.5) * CELL;
    const y = sc.y * CELL + (rnd() - 0.5) * CELL;
    const r = 3 + rnd() * 7;
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(10,7,5,0.85)');
    rg.addColorStop(1, 'rgba(10,7,5,0)');
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.globalCompositeOperation = 'source-over';

  // Bent girders sticking out of the tears.
  for (const pts of tearEdges) {
    for (let k = 0; k < 3; k++) {
      const [x, y] = pts[Math.floor(rnd() * pts.length)];
      const a = Math.atan2(y, x) + Math.PI + (rnd() - 0.5) * 1.2;
      const l = 3 + rnd() * 6;
      g.strokeStyle = '#2a2d33';
      g.lineWidth = 1.1;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
      g.strokeStyle = 'rgba(170,175,185,0.45)';
      g.lineWidth = 0.35;
      g.stroke();
    }
  }

  // Embers still glowing in the wreckage (and the Rust's own light, if it has moved in).
  const [gc, gg] = makeCanvas(S, S);
  gg.setTransform(RPX, 0, 0, RPX, S / 2, S / 2);
  if (rock.infested) gg.drawImage(ship.emissive, ship.ox, ship.oy, ship.w, ship.h);
  for (let i = 0; i < 3 + rnd() * 4 + cells.length / 5; i++) {
    const ec = cells[Math.floor(rnd() * cells.length)];
    const x = ec.x * CELL + (rnd() - 0.5) * CELL;
    const y = ec.y * CELL + (rnd() - 0.5) * CELL;
    gg.fillStyle = rnd() < 0.5 ? 'rgba(255,120,40,0.9)' : 'rgba(255,190,90,0.8)';
    gg.shadowColor = '#ff7a2a';
    gg.shadowBlur = 8 * ART_SCALE;
    gg.beginPath();
    gg.arc(x, y, 0.5 + rnd() * 0.6, 0, Math.PI * 2);
    gg.fill();
  }
  // Keep embers on solid hull only.
  gg.setTransform(1, 0, 0, 1, 0, 0);
  gg.globalCompositeOperation = 'destination-in';
  gg.drawImage(cv, 0, 0);
  freeShipSprite(ship);
  return { cv, glow: gc, size };
}

// ------------------------------------------------------------------------------------------------ mining cuts

/** The light direction across the sprite, for shading cuts the same way as the rock. */
const LIGHT2 = (() => {
  const l = Math.hypot(L[0], L[1]);
  return [L[0] / l, L[1] / l];
})();

/** Seconds a fresh cut glows as it cools. */
const SCAR_GLOW = 1.3;

/** The outermost solid pixel at PROFILE_N angles, in sprite-space world units: where a mining laser meets the rock. */
function surfaceProfile(s: RockSprite): Float32Array {
  const S = s.cv.width;
  const px = S / s.size;
  const data = s.cv.getContext('2d')!.getImageData(0, 0, S, S).data;
  const out = new Float32Array(PROFILE_N);
  const c = S / 2;
  for (let i = 0; i < PROFILE_N; i++) {
    const a = ((i + 0.5) / PROFILE_N) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    let solid = 0;
    for (let r = Math.floor(c) - 1; r > 0; r--) {
      const x = Math.round(c + ca * r);
      const y = Math.round(c + sa * r);
      // Two solid pixels in a row, so a lone antenna or girder tip doesn't count as the surface.
      if (data[(y * S + x) * 4 + 3] > 140) {
        if (++solid >= 2) {
          out[i] = (r + 1) / px;
          break;
        }
      } else solid = 0;
    }
  }
  return out;
}

/**
 * The rock's surface profile, worked out from its sprite the first time a mining laser needs it (a pixel
 * read-back, so only rocks that get mined pay for it). Null until the sprite exists.
 */
export function rockProfile(rock: Rock): Float32Array | null {
  if (rock.profile) return rock.profile;
  const s = cache.get(rock.id);
  if (!s) return null;
  rock.profile = surfaceProfile(s);
  rock.profile0 = rock.profile.slice();
  return rock.profile;
}

/**
 * A cut's outline, identical every time for the same scar: in stone a lumpy rounded scoop (rock chips off in
 * curved flakes), in metal a jagged tear.
 */
function scarPath(g: CanvasRenderingContext2D, sc: Scar, metal: boolean, grow = 1): void {
  const rnd = prng(sc.seed);
  const n = metal ? 7 + Math.floor(rnd() * 3) : 7 + Math.floor(rnd() * 3);
  const a0 = rnd() * Math.PI * 2;
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
    const rr = sc.r * grow * (metal ? 0.6 + rnd() * 0.55 : 0.72 + rnd() * 0.36);
    pts.push([sc.x + Math.cos(a) * rr, sc.y + Math.sin(a) * rr]);
  }
  g.beginPath();
  if (metal) {
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  } else {
    // Curves through the midpoints between the points: smooth, but still irregular.
    const mid = (i: number): [number, number] => {
      const [ax, ay] = pts[i % n];
      const [bx, by] = pts[(i + 1) % n];
      return [(ax + bx) / 2, (ay + by) / 2];
    };
    const [sx, sy] = mid(n - 1);
    g.moveTo(sx, sy);
    for (let i = 0; i < n; i++) {
      const [mx, my] = mid(i);
      g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
  }
  g.closePath();
}

/**
 * Cut a scar out of a sprite: the hole (from the glow layer too), a bevel lit from the upper left like the rest
 * of the rock, a scorched edge, and in stone a few glints of freshly exposed ore or crystal; in metal a bright
 * torn lip and sometimes a cut frame member sticking into the hole.
 */
function applyScar(s: RockSprite, rock: Rock, sc: Scar): void {
  const metal = rock.kind === 'wreck';
  const k = s.cv.width / s.size;
  const c = s.cv.width / 2;
  for (const cv of s.glow ? [s.cv, s.glow] : [s.cv]) {
    const g = cv.getContext('2d')!;
    g.save();
    g.setTransform(k, 0, 0, k, c, c);
    g.globalCompositeOperation = 'destination-out';
    scarPath(g, sc, metal);
    g.fill();
    g.restore();
  }
  const g = s.cv.getContext('2d')!;
  g.save();
  g.setTransform(k, 0, 0, k, c, c);
  g.globalCompositeOperation = 'source-atop';
  // The rim sloping down into the hole: the side away from the light catches it, the near side is in shadow.
  const R = sc.r * 1.45;
  const lg = g.createLinearGradient(sc.x + LIGHT2[0] * R, sc.y + LIGHT2[1] * R, sc.x - LIGHT2[0] * R, sc.y - LIGHT2[1] * R);
  lg.addColorStop(0, metal ? 'rgba(6,5,4,0.85)' : 'rgba(12,8,6,0.7)');
  lg.addColorStop(0.5, 'rgba(0,0,0,0.15)');
  lg.addColorStop(1, metal ? 'rgba(210,200,190,0.3)' : 'rgba(255,226,190,0.32)');
  g.fillStyle = lg;
  scarPath(g, sc, metal, 1.45);
  g.fill();
  g.strokeStyle = metal ? 'rgba(10,6,3,0.8)' : 'rgba(25,14,8,0.6)';
  g.lineWidth = sc.r * 0.28;
  scarPath(g, sc, metal);
  g.stroke();
  const rnd = prng(sc.seed ^ 0x5bd1e995);
  if (!metal) {
    g.fillStyle = rock.kind === 'crystal' ? 'rgba(140,240,255,0.85)' : 'rgba(240,160,70,0.85)';
    for (let i = 0, n = 2 + Math.floor(rnd() * 3); i < n; i++) {
      const a = rnd() * Math.PI * 2;
      const d = sc.r * (1.05 + rnd() * 0.3);
      g.beginPath();
      g.arc(sc.x + Math.cos(a) * d, sc.y + Math.sin(a) * d, 0.35 + rnd() * 0.45, 0, Math.PI * 2);
      g.fill();
    }
  } else {
    g.strokeStyle = 'rgba(190,195,205,0.35)';
    g.lineWidth = 0.4;
    scarPath(g, sc, metal, 1.08);
    g.stroke();
    if (rnd() < 0.45) {
      g.globalCompositeOperation = 'source-over';
      const a = rnd() * Math.PI * 2;
      const x = sc.x + Math.cos(a) * sc.r * 0.95;
      const y = sc.y + Math.sin(a) * sc.r * 0.95;
      const b = a + Math.PI + (rnd() - 0.5) * 0.9;
      const l = sc.r * (0.4 + rnd() * 0.4);
      g.lineCap = 'round';
      g.strokeStyle = '#2a2d33';
      g.lineWidth = 1.1;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(b) * l, y + Math.sin(b) * l);
      g.stroke();
      g.strokeStyle = 'rgba(170,175,185,0.45)';
      g.lineWidth = 0.35;
      g.stroke();
    }
  }
  g.restore();
}

/** Copy the inside of a cut (what's about to be removed) into a pool canvas, at the rock's current size. */
function cutPiece(s: RockSprite, sc: Scar, metal: boolean, scale: number): PieceRef {
  const k = s.cv.width / s.size;
  const half = sc.r * 1.2;
  const { index, g, gen, px } = claimSlot();
  const fit = Math.min(1, px / (half * 2 * k));
  const pp = Math.min(px, Math.ceil(half * 2 * k * fit));
  g.setTransform(k * fit, 0, 0, k * fit, pp / 2 - sc.x * k * fit, pp / 2 - sc.y * k * fit);
  g.fillStyle = '#fff';
  scarPath(g, sc, metal);
  g.fill();
  g.globalCompositeOperation = 'source-in';
  g.drawImage(s.cv, -s.size / 2, -s.size / 2, s.size, s.size);
  g.globalCompositeOperation = 'source-over';
  return { slot: index, gen, pw: pp, ph: pp, w: half * 2 * scale, h: half * 2 * scale };
}

/**
 * A mining cut. If the rock's sprite exists, the material inside the cut is copied out for a flying piece
 * (returned) and the hole is cut. Otherwise the scar is cut when the sprite is made.
 */
export function carveRock(rock: Rock, sc: Scar): PieceRef | null {
  const s = cache.get(rock.id);
  if (!s) return null;
  const piece = cutPiece(s, sc, rock.kind === 'wreck', rock.radius / rock.baseRadius);
  applyScar(s, rock, sc);
  return piece;
}

/**
 * A mined-out rock breaking up: what's left of its sprite, split along jagged lines running out from near the
 * middle into `count` wedges, each copied into a pool canvas. Returns each piece with its centre (sprite space)
 * and outward angle. The rock's own sprite is released.
 */
export function crumbleRock(rock: Rock, count: number): { piece: PieceRef; x: number; y: number; a: number }[] {
  const s = cache.get(rock.id);
  if (!s) return [];
  const metal = rock.kind === 'wreck';
  const scale = rock.radius / rock.baseRadius;
  const k = s.cv.width / s.size;
  const rnd = prng(rock.id * 92821 + rock.scars.length);
  const R = (rock.profile ? Math.max(...rock.profile) : rock.baseRadius * 1.3) * 1.05;
  const cx = (rnd() - 0.5) * R * 0.25;
  const cy = (rnd() - 0.5) * R * 0.25;
  const a0 = rnd() * Math.PI * 2;
  const angles: number[] = [];
  const lines: [number, number][][] = [];
  for (let i = 0; i < count; i++) {
    const a = a0 + (i / count) * Math.PI * 2 + (rnd() - 0.5) * (Math.PI / count) * 0.8;
    angles.push(a);
    const pts: [number, number][] = [];
    for (let j = 0; j <= 5; j++) {
      const d = (j / 5) * R * 1.1;
      const aa = a + (j > 0 && j < 5 ? (rnd() - 0.5) * 0.5 : 0);
      pts.push([cx + Math.cos(aa) * d, cy + Math.sin(aa) * d]);
    }
    lines.push(pts);
  }
  const half = s.size / 2;
  const out: { piece: PieceRef; x: number; y: number; a: number }[] = [];
  for (let i = 0; i < count; i++) {
    const A = lines[i];
    const B = lines[(i + 1) % count];
    const aA = angles[i];
    const aB = angles[(i + 1) % count] + (i + 1 === count ? Math.PI * 2 : 0);
    const poly: [number, number][] = [...A];
    for (let j = 1; j < 6; j++) {
      const a = aA + (aB - aA) * (j / 6);
      poly.push([cx + Math.cos(a) * R * 1.12, cy + Math.sin(a) * R * 1.12]);
    }
    for (let j = B.length - 1; j >= 0; j--) poly.push(B[j]);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of poly) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    x0 = Math.max(x0, -half);
    y0 = Math.max(y0, -half);
    x1 = Math.min(x1, half);
    y1 = Math.min(y1, half);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) continue;
    const { index, g, gen, px } = claimSlot();
    const fit = Math.min(1, px / (Math.max(w, h) * k));
    const pw = Math.min(px, Math.ceil(w * k * fit));
    const ph = Math.min(px, Math.ceil(h * k * fit));
    g.setTransform(k * fit, 0, 0, k * fit, -x0 * k * fit, -y0 * k * fit);
    const trace = (pts: [number, number][], close: boolean) => {
      g.beginPath();
      pts.forEach(([x, y], j) => (j ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (close) g.closePath();
    };
    g.fillStyle = '#fff';
    trace(poly, true);
    g.fill();
    g.globalCompositeOperation = 'source-in';
    g.drawImage(s.cv, -half, -half, s.size, s.size);
    // The fresh break faces: a dark edge along both split lines.
    g.globalCompositeOperation = 'source-atop';
    g.strokeStyle = metal ? 'rgba(8,6,4,0.75)' : 'rgba(20,14,10,0.6)';
    g.lineWidth = 1.4;
    trace(A, false);
    g.stroke();
    trace(B, false);
    g.stroke();
    g.globalCompositeOperation = 'source-over';
    out.push({ piece: { slot: index, gen, pw, ph, w: w * scale, h: h * scale }, x: (x0 + x1) / 2, y: (y0 + y1) / 2, a: (aA + aB) / 2 });
  }
  forgetRock(rock.id);
  return out;
}

/** Release a rock's sprite (it's gone for good). */
export function forgetRock(id: number): void {
  const s = cache.get(id);
  if (!s) return;
  freeCanvas(s.cv);
  freeCanvas(s.glow);
  cache.delete(id);
}

// ------------------------------------------------------------------------------------------------ drawing

export function drawRockArt(ctx: CanvasRenderingContext2D, rock: Rock, time: number): void {
  const s = rockSprite(rock);
  if (!s) {
    standIn(ctx, rock);
    return;
  }
  const k = rock.radius / rock.baseRadius;
  const size = s.size * k;
  ctx.save();
  ctx.translate(rock.pos.x, rock.pos.y);
  ctx.rotate(rock.angle);
  ctx.drawImage(s.cv, -size / 2, -size / 2, size, size);
  const prev = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'lighter';
  if (s.glow) {
    ctx.globalAlpha = rock.kind === 'crystal' ? 0.55 + 0.25 * Math.sin(time * 1.7 + rock.id) : 0.5 + 0.5 * Math.sin(time * 3 + rock.id);
    ctx.drawImage(s.glow, -size / 2, -size / 2, size, size);
  }
  if (rock.hitFlash > 0) {
    ctx.globalAlpha = 0.35;
    ctx.drawImage(s.cv, -size / 2, -size / 2, size, size);
  }
  ctx.globalAlpha = 1;
  // Fresh cuts glow as they cool.
  const n = rock.scars.length;
  if (n && time - rock.scars[n - 1].t < SCAR_GLOW) {
    const col = rock.kind === 'crystal' ? '#8ff4ff' : rock.kind === 'wreck' ? '#ffb36b' : '#ff8a3a';
    for (let i = n - 1; i >= 0; i--) {
      const sc = rock.scars[i];
      const age = time - sc.t;
      if (age > SCAR_GLOW) break;
      const f = 1 - age / SCAR_GLOW;
      // At the bottom of the cut (a scar's centre sits just outside the surface it cut into).
      const d = Math.hypot(sc.x, sc.y) || 1;
      const in_ = 1 - (sc.r * 0.7) / d;
      drawGlow(ctx, col, sc.x * in_ * k, sc.y * in_ * k, sc.r * k * (1.0 + 0.5 * f), f * f * 0.9, 0.75);
    }
  }
  if (rock.blueprint) {
    const p = 0.5 + 0.5 * Math.sin(time * 3);
    drawGlow(ctx, '#d39bff', 0, 0, 18 + p * 10, 0.5 + p * 0.4, 0.6);
  }
  ctx.globalCompositeOperation = prev;
  ctx.restore();
}

/** A plain shaded outline, shown for the frame or two before a rock's real sprite exists. */
function standIn(ctx: CanvasRenderingContext2D, rock: Rock): void {
  const n = rock.shape.length;
  const k = rock.radius / rock.baseRadius;
  ctx.save();
  ctx.translate(rock.pos.x, rock.pos.y);
  ctx.rotate(rock.angle);
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = rock.baseRadius * k * (rock.kind === 'wreck' ? 0.75 : rock.shape[i]);
    if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath();
  const R = rock.radius;
  const g = ctx.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R * 1.1);
  const [hi, lo] = rock.kind === 'crystal' ? ['#5a6b8c', '#141a2a'] : rock.kind === 'wreck' ? ['#4a4c52', '#121316'] : ['#6b5f52', '#17130f'];
  g.addColorStop(0, hi);
  g.addColorStop(1, lo);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
}
