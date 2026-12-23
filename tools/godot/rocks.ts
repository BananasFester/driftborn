/**
 * Rock variants for the lit renderer, from the same height field as the game's own rocks (render/rockArt.ts), but with
 * the light left out: normals, height and a distance field in one atlas; tone, ore veins, occlusion and crystal in
 * another. The surface profile (96 angles) goes along as data, for the mining laser and collisions.
 */
import { fbm, prng, ridged, vnoise } from '../../src/render/noise';
import { blur, distanceInside } from './sculpt';
import { b8, clamp, type Tex } from './tiles';

export const CELL_PX = 384;
/** The atlas cell covers this many radii across, as the original sprites did. */
export const SPAN = 2.6;
const COLS = 4, ROWS = 3, ORE = 8, R = 60;

export function rocks(): { tex: Tex[]; profiles: number[][] } {
  const W = CELL_PX * COLS, Hh = CELL_PX * ROWS;
  const a = new Uint8Array(W * Hh * 4), b = new Uint8Array(W * Hh * 4), profiles: number[][] = [];
  for (let k = 0; k < COLS * ROWS; k++) {
    const v = variant(9001 + k * 613, k >= ORE);
    profiles.push(v.profile);
    for (let y = 0; y < CELL_PX; y++) {
      const o = ((((k / COLS) | 0) * CELL_PX + y) * W + (k % COLS) * CELL_PX) * 4;
      a.set(v.a.subarray(y * CELL_PX * 4, (y + 1) * CELL_PX * 4), o);
      b.set(v.b.subarray(y * CELL_PX * 4, (y + 1) * CELL_PX * 4), o);
    }
  }
  return { tex: [{ name: 'rock_shape', w: W, h: Hh, data: a }, { name: 'rock_surface', w: W, h: Hh, data: b }], profiles };
}

function variant(seed: number, crystal: boolean): { a: Uint8Array; b: Uint8Array; profile: number[] } {
  const S = CELL_PX * 2, px = S / (R * SPAN), rnd = prng(seed);
  const shape = Array.from({ length: 9 + Math.floor(rnd() * 5) }, () => 0.76 + rnd() * 0.36);
  const edge = (t: number) => {
    const f = t * shape.length, i = Math.floor(f), k = f - i, sm = k * k * (3 - 2 * k);
    return R * (shape[i % shape.length] * (1 - sm) + shape[(i + 1) % shape.length] * sm) * (0.9 + 0.2 * fbm(t * 12, 0.5, 4, seed, 12));
  };
  const edges = Float32Array.from({ length: 1440 }, (_, i) => edge(i / 1440));
  const craters = Array.from({ length: 4 + Math.floor(rnd() * (crystal ? 2 : 7)) }, () => {
    const an = rnd() * 6.283, d = rnd() * R * 0.7;
    return { x: Math.cos(an) * d, y: Math.sin(an) * d, r: R * (0.08 + rnd() ** 1.6 * 0.26), d: 0.5 + rnd() * 0.6 };
  });
  const H = new Float32Array(S * S), mask = new Float32Array(S * S), gem = new Float32Array(S * S), tone = new Float32Array(S * S), vein = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    const x = ((i % S) + 0.5) / px - (R * SPAN) / 2, y = (((i / S) | 0) + 0.5) / px - (R * SPAN) / 2;
    const r = Math.hypot(x, y), an = Math.atan2(y, x) / 6.28318;
    const e = edges[Math.floor((an - Math.floor(an)) * 1440) % 1440];
    mask[i] = r < e ? 1 : 0;
    const q = Math.min(1, r / e);
    // A little flatter on top than a ball, with faceted lumps: chunkier than a smooth dome.
    let h = Math.pow(Math.max(0, 1 - q ** 2.6), 0.52) * R * 0.52;
    const lump = fbm(x * 0.05, y * 0.05, 3, seed + 3);
    h += (Math.abs(lump * 2 - 1) * -0.5 + (fbm(x * 0.09, y * 0.09, 4, seed) - 0.5)) * R * 0.24 * (1 - q ** 6);
    for (const c of craters) {
      const d = Math.hypot(x - c.x, y - c.y) / c.r;
      if (d < 1) h -= (1 - d * d) * c.r * 0.46 * c.d;
      h += Math.exp(-((d - 1) ** 2) / 0.04) * c.r * 0.13 * c.d;
    }
    H[i] = h;
    const band = vnoise(x * 0.04 + y * 0.11, 0.5, seed + 8);
    tone[i] = clamp(fbm(x * 0.05 + 3, y * 0.05, 3, seed + 2) * 0.75 + 0.12 + (h / (R * 0.8)) * 0.25 - band * 0.12);
    vein[i] = clamp((ridged(x * 0.055, y * 0.055, 3, seed + 4) - 0.7) * 5);
  }
  if (crystal) {
    const n = 7 + Math.floor(rnd() * 5);
    for (let s = 0; s < n; s++) {
      const at = (s / n) * 6.283 + rnd() * 0.7, base = R * (0.05 + rnd() * 0.42), len = R * (0.42 + rnd() * 0.62), wid = R * (0.1 + rnd() * 0.11);
      const dir = at + (rnd() - 0.5) * 0.9, c = Math.cos(dir), sn = Math.sin(dir), bx = Math.cos(at) * base, by = Math.sin(at) * base;
      const skew = (rnd() - 0.5) * 0.5, lift = R * (0.34 + rnd() * 0.2);
      for (let i = 0; i < S * S; i++) {
        const x = ((i % S) + 0.5) / px - (R * SPAN) / 2 - bx, y = (((i / S) | 0) + 0.5) / px - (R * SPAN) / 2 - by;
        const u = x * c + y * sn, v = -x * sn + y * c;
        if (u < 0 || u > len) continue;
        const half = u < len * 0.74 ? wid * (0.62 + 0.38 * (u / (len * 0.74))) : wid * (1 - (u - len * 0.74) / (len * 0.26));
        const t = v / half;
        if (Math.abs(t) >= 1) continue;
        // Three facets along the shaft; the tip closes to a point.
        const ridge = Math.abs(t - skew) < 0.34 ? 1 : 1 - (Math.abs(t - skew) - 0.34) / (1 - 0.34 + Math.abs(skew));
        const h = lift + half * 0.95 * ridge + u * 0.1;
        if (h < H[i] && mask[i]) continue;
        H[i] = h;
        mask[i] = 1;
        gem[i] = 1;
        tone[i] = 0.25 + 0.75 * (u / len);
        vein[i] = 0;
      }
    }
  }
  const inn = distanceInside(mask, S, S), out = distanceInside(mask.map((v) => 1 - v), S, S);
  // Beyond the edge the surface keeps falling away, so slopes at the rim stay sensible.
  for (let i = 0; i < S * S; i++) if (!mask[i]) H[i] = -out[i] / px * 0.9;
  const Hs = blur(H, S, S, 1.1), near = blur(H, S, S, px * 2.2), far = blur(H, S, S, px * 7);
  const a = new Uint8Array(CELL_PX * CELL_PX * 4), b = new Uint8Array(CELL_PX * CELL_PX * 4);
  for (let y = 0; y < CELL_PX; y++) for (let x = 0; x < CELL_PX; x++) {
    let nx = 0, ny = 0, nz = 0, h = 0, sd = 0, to = 0, ve = 0, ao = 0, ge = 0;
    for (let q = 0; q < 4; q++) {
      const X = Math.min(S - 2, Math.max(1, x * 2 + (q & 1))), Y = Math.min(S - 2, Math.max(1, y * 2 + (q >> 1))), i = Y * S + X;
      const dx = ((Hs[i + 1] - Hs[i - 1]) * px) / 2, dy = ((Hs[i + S] - Hs[i - S]) * px) / 2, l = Math.hypot(dx, dy, 1);
      nx -= dx / l; ny -= dy / l; nz += 1 / l;
      h += H[i]; to += tone[i]; ve += vein[i]; ge += gem[i];
      sd += mask[i] ? inn[i] - 0.5 : 0.5 - out[i];
      ao += Math.max(0, near[i] - H[i]) / 7 + Math.max(0, far[i] - H[i]) / 22;
    }
    const l = Math.hypot(nx, ny, nz), o = (y * CELL_PX + x) * 4;
    a.set([b8((nx / l) * 0.5 + 0.5), b8((ny / l) * 0.5 + 0.5), b8(h / 4 / (R * 0.9)), b8(0.5 + sd / 4 / 2 / 24)], o);
    b.set([b8(to / 4), b8(ve / 4), b8(1 - Math.min(0.85, ao / 4)), b8(ge / 4)], o);
  }
  const profile: number[] = [];
  for (let k = 0; k < 96; k++) {
    const an = (k / 96) * 6.28318;
    let r = (S / 2 - 1);
    while (r > 1 && !mask[Math.floor(S / 2 + Math.sin(an) * r) * S + Math.floor(S / 2 + Math.cos(an) * r)]) r--;
    profile.push(Math.round((r / px / R) * 1000) / 1000);
  }
  return { a, b, profile };
}
