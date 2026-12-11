import { CELL } from '../game/constants';
import type { Rock } from '../game/entities';
import type { ModuleCell } from '../game/ship';
import type { ModuleType } from '../game/types';
import { ART_SCALE, coarse, freeCanvas } from '../core/platform';
import { drawGlow } from './glow';
import { fbm, hex, makeCanvas, mix, prng, ramp, ridged, vnoise, type RGB } from './noise';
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

/** Called once per rendered frame. */
export function artFrame(): void {
  budget = 1;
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
  const crystal = rock.kind === 'crystal';
  return renderStone(rock.baseRadius, rock.shape, rock.id * 7919, crystal ? 'crystal' : 'ore', RPX);
}

export type StoneStyle = 'ore' | 'crystal' | 'moon';

/** Shaded, cratered rock. Also used for station cores. */
export function renderStone(R: number, shape: number[], seed: number, style: StoneStyle, RPX: number): RockSprite {
  const crystal = style === 'crystal';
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
  const stops: [number, RGB][] = crystal
    ? [[0, hex('#1c2128')], [0.45, hex('#39434f')], [0.8, hex('#56626f')], [1, hex('#76818c')]]
    : style === 'moon'
      ? [[0, hex('#1d1c20')], [0.4, hex('#3b3a40')], [0.75, hex('#5c5a60')], [1, hex('#78757a')]]
      : [[0, hex('#2c241f')], [0.4, hex('#54453a')], [0.75, hex('#7a6655')], [1, hex('#988270')]];
  const ore: RGB = crystal ? hex('#3fb8d0') : style === 'moon' ? hex('#8a3a3a') : hex('#d88d3c');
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
      shard(g, gg, Math.cos(a) * base, Math.sin(a) * base, tilt, len, wid, rnd);
    }
    glow = gc;
  }
  return { cv, glow, size };
}

function shard(g: CanvasRenderingContext2D, gl: CanvasRenderingContext2D, x: number, y: number, a: number, len: number, wid: number, rnd: () => number): void {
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
  lg.addColorStop(0, '#1b5d70');
  lg.addColorStop(0.6, '#5fd6e8');
  lg.addColorStop(1, '#e8ffff');
  g.fillStyle = lg;
  g.beginPath();
  g.moveTo(0, -wid * 0.6);
  g.lineTo(sh, -wid * 0.5);
  g.lineTo(tip, 0);
  g.lineTo(0, 0);
  g.fill();
  // Shadowed facet.
  const dg = g.createLinearGradient(0, 0, tip, 0);
  dg.addColorStop(0, '#0b2630');
  dg.addColorStop(1, '#2a8fa6');
  g.fillStyle = dg;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(tip, 0);
  g.lineTo(sh, wid * 0.5);
  g.lineTo(0, wid * 0.6);
  g.fill();
  // Edges.
  g.strokeStyle = 'rgba(220,255,255,0.8)';
  g.lineWidth = 0.35;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(tip, 0);
  g.moveTo(sh, -wid * 0.5);
  g.lineTo(tip, 0);
  g.stroke();
  g.strokeStyle = 'rgba(5,20,28,0.9)';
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
  gl.fillStyle = 'rgba(90,220,255,0.55)';
  gl.shadowColor = '#5fe8ff';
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
