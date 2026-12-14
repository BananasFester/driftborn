import type { Camera } from '../core/camera';
import { coarse } from '../core/platform';
import type { Sky } from '../game/universe';
import { fbm, hash2, hex, makeCanvas, mix, prng, ramp, ridged, rgb, type RGB } from './noise';

/**
 * The backdrop: tiling painted nebulae (blended by region), three star layers, and a few
 * distant bodies at deep parallax. Everything is generated once at startup.
 */

/** Nebula tile resolution. Phones get a smaller tile stretched over the same area (it's soft anyway). */
const NEB = coarse ? 384 : 512;
/** On-screen size of one nebula tile, in CSS pixels. */
const NEB_SIZE = 512 * 3.2;
const NEB_PARALLAX = 0.12;

interface NebulaDef {
  seed: number;
  stops: [number, RGB][];
  accent: RGB;
  /** Where in the world this palette dominates. */
  at: { x: number; y: number };
  reach: number;
  /** Density threshold: lower = more of the sky is covered. */
  cover: number;
}

const NEBULAE: NebulaDef[] = [
  {
    seed: 11,
    stops: [[0, hex('#06051a')], [0.3, hex('#1a1150')], [0.55, hex('#43278c')], [0.78, hex('#8a4fc8')], [0.92, hex('#d07ad8')], [1, hex('#f0b8ff')]],
    accent: hex('#3fa8d8'),
    at: { x: 0, y: 0 },
    reach: 9000,
    cover: 0.24,
  },
  {
    seed: 23,
    stops: [[0, hex('#120408')], [0.3, hex('#43101e')], [0.55, hex('#9a2436')], [0.78, hex('#e8603e')], [0.92, hex('#ffa05a')], [1, hex('#ffd49a')]],
    accent: hex('#ffb347'),
    at: { x: 5200, y: 3400 },
    reach: 4200,
    cover: 0.36,
  },
  {
    seed: 37,
    stops: [[0, hex('#031210')], [0.3, hex('#0b3530')], [0.55, hex('#1b6e58')], [0.78, hex('#5ab45a')], [0.92, hex('#b8e05a')], [1, hex('#e4ff9a')]],
    accent: hex('#a9cf3a'),
    at: { x: -4600, y: -4000 },
    reach: 3800,
    cover: 0.36,
  },
  {
    seed: 53,
    stops: [[0, hex('#030a16')], [0.3, hex('#0a2046')], [0.55, hex('#164f86')], [0.78, hex('#2a82ba')], [0.92, hex('#4fb0dc')], [1, hex('#9adcf4')]],
    accent: hex('#8a6ad8'),
    at: { x: -3200, y: 2400 },
    reach: 3600,
    cover: 0.36,
  },
  // The Deep only (no place in the Drift): ion-storm veils, and the ashen grey of the wreck graveyards.
  {
    seed: 67,
    stops: [[0, hex('#040d0c')], [0.3, hex('#10302c')], [0.55, hex('#2f6a5a')], [0.78, hex('#b39a4a')], [0.92, hex('#e8cf7a')], [1, hex('#fff2b8')]],
    accent: hex('#5fd0c0'),
    at: { x: 1e9, y: 1e9 },
    reach: 1,
    cover: 0.3,
  },
  {
    seed: 79,
    stops: [[0, hex('#07070a')], [0.3, hex('#1c1b24')], [0.55, hex('#3b3946')], [0.78, hex('#6c6878')], [0.92, hex('#a49cb0')], [1, hex('#d6cfe0')]],
    accent: hex('#8a7a6a'),
    at: { x: 1e9, y: 1e9 },
    reach: 1,
    cover: 0.34,
  },
];

function nebulaTile(def: NebulaDef): HTMLCanvasElement {
  const [cv, g] = makeCanvas(NEB, NEB);
  const img = g.createImageData(NEB, NEB);
  const d = img.data;
  const P = 4;
  const s = def.seed;
  for (let y = 0; y < NEB; y++) {
    for (let x = 0; x < NEB; x++) {
      const u = (x / NEB) * P;
      const v = (y / NEB) * P;
      const wx = fbm(u, v, 3, s + 1, P) - 0.5;
      const wy = fbm(u + 5.2, v + 1.3, 3, s + 2, P) - 0.5;
      const du = u + wx * 2.2;
      const dv = v + wy * 2.2;
      const dens = fbm(du, dv, 5, s + 3, P);
      const fil = ridged(du * 2, dv * 2, 4, s + 4, P * 2);
      const dust = fbm(du * 1.5, dv * 1.5, 4, s + 5, 6);
      const hue = fbm(u * 0.5 + 3, v * 0.5, 2, s + 6, P / 2);
      const wisp = fbm(du * 4, dv * 4, 3, s + 7, P * 4);
      let t = Math.max(0, (dens - def.cover) * 2.1);
      t *= 0.6 + wisp * 0.75;
      t = t * 0.85 + fil * t * 0.6;
      // Soft-compress the highlights so bright regions keep their texture instead of plateauing.
      t = 1 - Math.exp(-t * 1.6);
      let col = ramp(def.stops, t);
      col = mix(col, def.accent, Math.max(0, hue - 0.55) * 1.4 * t);
      const lane = Math.max(0, dust - 0.52) * 3.2;
      const k = Math.max(0, 1 - lane);
      const a = Math.min(1, t * 1.3 + lane * 0.55);
      const o = (y * NEB + x) * 4;
      d[o] = col[0] * k;
      d[o + 1] = col[1] * k;
      d[o + 2] = col[2] * k;
      d[o + 3] = 255 * a;
    }
  }
  g.putImageData(img, 0, 0);
  return cv;
}

// ---------------------------------------------------------------------------------------------
// Stars

const STAR_TILE = 1024;
const STAR_COLORS = ['#9fc2ff', '#cfe0ff', '#ffffff', '#fff3d6', '#ffd9a0', '#ffb08a'];

function starTile(seed: number, count: number, minR: number, maxR: number, glowChance: number, spikes: boolean): HTMLCanvasElement {
  const [cv, g] = makeCanvas(STAR_TILE, STAR_TILE);
  const r = prng(seed);
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count; i++) {
    const x = r() * STAR_TILE;
    const y = r() * STAR_TILE;
    const size = minR + Math.pow(r(), 3) * (maxR - minR);
    const col = hex(STAR_COLORS[Math.floor(r() * STAR_COLORS.length)]);
    const bright = 0.35 + r() * 0.65;
    // Draw wrapped copies near edges so the tile repeats seamlessly.
    for (const ox of [-STAR_TILE, 0, STAR_TILE]) {
      for (const oy of [-STAR_TILE, 0, STAR_TILE]) {
        const px = x + ox;
        const py = y + oy;
        if (px < -40 || py < -40 || px > STAR_TILE + 40 || py > STAR_TILE + 40) continue;
        if (r() < glowChance || size > maxR * 0.6) {
          const gr = g.createRadialGradient(px, py, 0, px, py, size * 6);
          gr.addColorStop(0, rgb(col, 0.5 * bright));
          gr.addColorStop(1, rgb(col, 0));
          g.fillStyle = gr;
          g.fillRect(px - size * 6, py - size * 6, size * 12, size * 12);
        }
        g.fillStyle = rgb(mix(col, [255, 255, 255], 0.5), bright);
        g.beginPath();
        g.arc(px, py, size, 0, Math.PI * 2);
        g.fill();
        if (spikes && size > maxR * 0.55) {
          const l = size * 9;
          for (const [dx, dy] of [[1, 0], [0, 1]]) {
            const lg = g.createLinearGradient(px - dx * l, py - dy * l, px + dx * l, py + dy * l);
            lg.addColorStop(0, rgb(col, 0));
            lg.addColorStop(0.5, rgb(col, 0.7 * bright));
            lg.addColorStop(1, rgb(col, 0));
            g.strokeStyle = lg;
            g.lineWidth = 0.8;
            g.beginPath();
            g.moveTo(px - dx * l, py - dy * l);
            g.lineTo(px + dx * l, py + dy * l);
            g.stroke();
          }
        }
      }
    }
  }
  return cv;
}

// ---------------------------------------------------------------------------------------------
// Distant bodies

/** Light comes from the upper left, matching the rock and ship art. */
const LIGHT = (() => {
  const v = [-0.6, -0.5, 0.62];
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
})();

function planet(radius: number, seed: number, kind: 'giant' | 'toxic'): HTMLCanvasElement {
  const ring = kind === 'giant';
  const pad = ring ? radius * 0.9 : radius * 0.25;
  const S = Math.ceil((radius + pad) * 2);
  const c = S / 2;
  const [cv, g] = makeCanvas(S, S);
  const ringTilt = 0.28;
  const ringIn = radius * 1.3;
  const ringOut = radius * 1.85;
  const ringRot = -0.35;

  const drawRing = (front: boolean) => {
    if (!ring) return;
    const img = g.getImageData(0, 0, S, S);
    const d = img.data;
    const cr = Math.cos(ringRot), sr = Math.sin(ringRot);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = x - c, dy = y - c;
        const rx = dx * cr + dy * sr;
        const ry = (-dx * sr + dy * cr) / ringTilt;
        const rr = Math.hypot(rx, ry);
        if (rr < ringIn || rr > ringOut) continue;
        const isFront = ry > 0;
        if (isFront !== front) continue;
        const behindPlanet = !front && Math.hypot(dx, dy) < radius;
        if (behindPlanet) continue;
        const t = (rr - ringIn) / (ringOut - ringIn);
        const bands = 0.5 + 0.5 * Math.sin(t * 60 + Math.sin(t * 13) * 3);
        const gap = t > 0.55 && t < 0.6 ? 0.15 : 1;
        const a = (0.35 + bands * 0.45) * gap * Math.sin(Math.PI * t) * 0.9;
        // Planet shadow across the back of the ring.
        const shadow = front ? 1 : rx > 0 && Math.abs(dy) < radius * 0.9 ? 0.25 : 1;
        const col = mix(hex('#8a6a4a'), hex('#f0dcb8'), bands);
        const o = (y * S + x) * 4;
        const k = a * (1 - d[o + 3] / 255);
        d[o] = d[o] + col[0] * shadow * k;
        d[o + 1] = d[o + 1] + col[1] * shadow * k;
        d[o + 2] = d[o + 2] + col[2] * shadow * k;
        d[o + 3] = Math.min(255, d[o + 3] + 255 * k);
      }
    }
    g.putImageData(img, 0, 0);
  };

  drawRing(false);

  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  const stops: [number, RGB][] =
    kind === 'giant'
      ? [[0, hex('#5a3420')], [0.25, hex('#a8693a')], [0.45, hex('#e0b27a')], [0.6, hex('#c4875a')], [0.8, hex('#f2dcb4')], [1, hex('#8a4e2e')]]
      : [[0, hex('#1a2a10')], [0.3, hex('#3f5f1a')], [0.55, hex('#7fa82a')], [0.75, hex('#c8e06a')], [1, hex('#2a3a14')]];
  const atmo: RGB = kind === 'giant' ? hex('#ffc890') : hex('#b8ff5a');
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = (x - c) / radius;
      const ny = (y - c) / radius;
      const r2 = nx * nx + ny * ny;
      if (r2 > 1.12) continue;
      const o = (y * S + x) * 4;
      if (r2 > 1) {
        // Thin atmospheric halo on the lit limb.
        const k = (1.12 - r2) / 0.12;
        const lit = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1]);
        const a = k * k * (0.15 + lit * 0.6);
        d[o] = d[o] * (1 - a) + atmo[0] * a;
        d[o + 1] = d[o + 1] * (1 - a) + atmo[1] * a;
        d[o + 2] = d[o + 2] * (1 - a) + atmo[2] * a;
        d[o + 3] = Math.max(d[o + 3], 255 * a);
        continue;
      }
      const nz = Math.sqrt(1 - r2);
      const lat = Math.asin(ny);
      const lon = Math.atan2(nx, nz);
      const turb = fbm(lon * 3, lat * 8, 4, seed) - 0.5;
      let t: number;
      if (kind === 'giant') {
        t = (Math.sin(lat * 14 + turb * 3.2) * 0.5 + 0.5) * 0.7 + fbm(lon * 2, lat * 20, 3, seed + 3) * 0.3;
        // A great storm.
        const sx = lon - 0.45, sy = lat - 0.32;
        const sd = Math.hypot(sx * 1.2, sy * 2.6);
        if (sd < 0.18) t += (0.98 - t) * (1 - sd / 0.18);
      } else {
        t = fbm(lon * 2 + turb * 2, lat * 3, 5, seed + 1);
        t = Math.min(1, Math.max(0, (t - 0.25) * 1.6));
      }
      let col = ramp(stops, t);
      if (kind === 'toxic') {
        const cloud = fbm(lon * 4 + 7, lat * 6, 4, seed + 9);
        if (cloud > 0.55) col = mix(col, hex('#e8f5c8'), Math.min(0.85, (cloud - 0.55) * 3));
      }
      const diff = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
      const term = Math.pow(diff, 0.75);
      const limb = Math.pow(1 - nz, 2.5);
      const light = 0.03 + term * 1.05;
      const o2 = o;
      const r = col[0] * light + atmo[0] * limb * term * 0.6;
      const gg = col[1] * light + atmo[1] * limb * term * 0.6;
      const b = col[2] * light + atmo[2] * limb * term * 0.6;
      const edge = Math.min(1, (1 - r2) * radius * 0.5);
      d[o2] = d[o2] * (1 - edge) + Math.min(255, r) * edge;
      d[o2 + 1] = d[o2 + 1] * (1 - edge) + Math.min(255, gg) * edge;
      d[o2 + 2] = d[o2 + 2] * (1 - edge) + Math.min(255, b) * edge;
      d[o2 + 3] = Math.max(d[o2 + 3], 255 * edge);
    }
  }
  g.putImageData(img, 0, 0);
  drawRing(true);
  return cv;
}

function sunSprite(radius: number): HTMLCanvasElement {
  const S = Math.ceil(radius * 2);
  const [cv, g] = makeCanvas(S, S);
  const c = S / 2;
  const gr = g.createRadialGradient(c, c, 0, c, c, c);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.03, 'rgba(255,255,252,1)');
  gr.addColorStop(0.06, 'rgba(210,232,255,0.8)');
  gr.addColorStop(0.15, 'rgba(130,175,255,0.32)');
  gr.addColorStop(0.4, 'rgba(90,120,230,0.1)');
  gr.addColorStop(1, 'rgba(60,80,200,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'lighter';
  // Soft diffraction cross and a faint halo ring.
  for (const a of [0.2, 0.2 + Math.PI / 2]) {
    g.save();
    g.translate(c, c);
    g.rotate(a);
    const lg = g.createLinearGradient(-c * 0.6, 0, c * 0.6, 0);
    lg.addColorStop(0, 'rgba(200,225,255,0)');
    lg.addColorStop(0.5, 'rgba(220,235,255,0.5)');
    lg.addColorStop(1, 'rgba(200,225,255,0)');
    g.fillStyle = lg;
    g.beginPath();
    g.ellipse(0, 0, c * 0.6, 2.2, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  return cv;
}

// ---------------------------------------------------------------------------------------------

interface Body {
  cv: HTMLCanvasElement;
  at: { x: number; y: number };
  parallax: number;
  additive: boolean;
  /** Screen offset as a fraction of the viewport, applied when the camera sits on `at`. */
  off: { x: number; y: number };
}

let nebTiles: HTMLCanvasElement[] | null = null;
let stars: { cv: HTMLCanvasElement; parallax: number }[] | null = null;
let bodies: Body[] | null = null;
let vignette: { cv: HTMLCanvasElement; w: number; h: number } | null = null;
const motes = Array.from({ length: 70 }, (_, i) => ({ x: hash2(i, 1, 3) * 1600, y: hash2(i, 2, 3) * 1600, s: 0.6 + hash2(i, 3, 3) * 1.6 }));

export function initSpace(): void {
  if (nebTiles) return;
  nebTiles = NEBULAE.map(nebulaTile);
  stars = [
    { cv: starTile(1, 1400, 0.35, 0.9, 0, false), parallax: 0.04 },
    { cv: starTile(2, 420, 0.5, 1.4, 0.1, false), parallax: 0.1 },
    { cv: starTile(3, 70, 0.7, 2.2, 0.5, true), parallax: 0.2 },
  ];
  bodies = [
    // The local star barely moves: it's the light source for everything.
    { cv: sunSprite(520), at: { x: 0, y: 0 }, parallax: 0.02, additive: true, off: { x: -0.36, y: -0.4 } },
    // The gas giant hangs over the eastern belt and Haven.
    { cv: planet(180, 77, 'giant'), at: { x: 2600, y: 600 }, parallax: 0.22, additive: false, off: { x: 0.18, y: 0.12 } },
    // The Hollow's sickly world.
    { cv: planet(110, 91, 'toxic'), at: { x: -4600, y: -4000 }, parallax: 0.26, additive: false, off: { x: -0.22, y: 0.2 } },
  ];
}

const patterns = new WeakMap<HTMLCanvasElement, CanvasPattern>();

/** Fill the screen with a repeating image, offset and scaled, without tile seams. */
function tiled(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, size: number, offX: number, offY: number, w: number, h: number): void {
  let p = patterns.get(img);
  if (!p) {
    p = ctx.createPattern(img, 'repeat')!;
    patterns.set(img, p);
  }
  const k = size / img.width;
  p.setTransform(new DOMMatrix([k, 0, 0, k, offX, offY]));
  ctx.fillStyle = p;
  ctx.fillRect(0, 0, w, h);
}

/** `sky`: the Deep's palette mix over the camera (see universe.skyAt), or null in the Drift. */
export function drawSpace(ctx: CanvasRenderingContext2D, cam: Camera, time: number, sky: Sky | null = null): void {
  initSpace();
  const { w, h } = cam;
  ctx.fillStyle = '#03040a';
  ctx.fillRect(0, 0, w, h);

  // Far stars.
  const [far, mid, near] = stars!;
  tiled(ctx, far.cv, STAR_TILE, -cam.pos.x * far.parallax, -cam.pos.y * far.parallax, w, h);

  // Nebulae, blended by where the camera is.
  const size = NEB_SIZE;
  const ox = -cam.pos.x * NEB_PARALLAX + w / 2;
  const oy = -cam.pos.y * NEB_PARALLAX + h / 2;
  ctx.imageSmoothingQuality = 'high';
  // The base palette always covers the sky; regional palettes fade in on top.
  NEBULAE.forEach((n, i) => {
    const d = Math.hypot(cam.pos.x - n.at.x, cam.pos.y - n.at.y);
    let a = i === 0 ? 0.85 : Math.min(1, Math.max(0, 1 - d / n.reach) ** 1.2 * 1.5);
    if (sky) a = a * (1 - sky.deep) + Math.min(1.2, sky.weights[i] ?? 0) * sky.deep;
    if (a < 0.02) return;
    ctx.globalAlpha = a;
    // Offset each palette's tile so their structures don't line up.
    tiled(ctx, nebTiles![i], size, ox + i * 377, oy + i * 211, w, h);
  });
  ctx.globalAlpha = 1;

  tiled(ctx, mid.cv, STAR_TILE, -cam.pos.x * mid.parallax, -cam.pos.y * mid.parallax, w, h);

  tiled(ctx, near.cv, STAR_TILE, -cam.pos.x * near.parallax, -cam.pos.y * near.parallax, w, h);

  // A few twinkling stars on top.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 24; i++) {
    const px = (((hash2(i, 7, 1) * 2000 - cam.pos.x * 0.25) % 2000) + 2000) % 2000;
    const py = (((hash2(i, 8, 1) * 1400 - cam.pos.y * 0.25) % 1400) + 1400) % 1400;
    if (px > w || py > h) continue;
    const tw = 0.5 + 0.5 * Math.sin(time * (1.5 + hash2(i, 9, 1) * 2) + i);
    ctx.fillStyle = `rgba(220,235,255,${0.25 + tw * 0.6})`;
    ctx.fillRect(px, py, 1.5, 1.5);
  }
  ctx.globalCompositeOperation = 'source-over';

  // Distant bodies.
  for (const b of bodies!) {
    const x = w / 2 + b.off.x * w + (b.at.x - cam.pos.x) * b.parallax;
    const y = h / 2 + b.off.y * h + (b.at.y - cam.pos.y) * b.parallax;
    const hw = b.cv.width / 2;
    if (x + hw < 0 || x - hw > w || y + hw < 0 || y - hw > h) continue;
    if (b.additive) ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(b.cv, x - hw, y - b.cv.height / 2);
    ctx.globalCompositeOperation = 'source-over';
  }

}

/** Foreground dust that drifts faster than the world, for a sense of speed. */
export function drawMotes(ctx: CanvasRenderingContext2D, cam: Camera): void {
  ctx.fillStyle = 'rgba(190,200,220,0.35)';
  const W = 1600;
  for (const m of motes) {
    const x = (((m.x - cam.pos.x * 1.25) % W) + W) % W;
    const y = (((m.y - cam.pos.y * 1.25) % W) + W) % W;
    if (x > cam.w || y > cam.h) continue;
    ctx.fillRect(x, y, m.s, m.s);
  }
}

export function drawVignette(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  if (!vignette || vignette.w !== w || vignette.h !== h) {
    const [cv, g] = makeCanvas(w, h);
    const gr = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) * 0.62);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, 'rgba(0,0,8,0.55)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    vignette = { cv, w, h };
  }
  ctx.drawImage(vignette.cv, 0, 0);
}
