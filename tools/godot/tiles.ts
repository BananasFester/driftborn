/** Tiling and atlas textures that aren't tied to a module: hull plating, grime, rock detail, smoke, nebula, stars. */
import { fbm, hash2, prng, ridged, vnoise } from '../../src/render/noise';
import { blur } from './sculpt';

export interface Tex { name: string; w: number; h: number; data: Uint8Array }

const b8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const step = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function pack(name: string, w: number, h: number, f: (i: number) => [number, number, number, number]): Tex {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = f(i);
    for (let q = 0; q < 4; q++) data[i * 4 + q] = b8(v[q]);
  }
  return { name, w, h, data };
}

/** Surface slopes of a tiling height map, as a unit normal. `px` is texels per world unit. */
function normals(H: Float32Array, S: number, px: number): (i: number) => [number, number] {
  return (i) => {
    const x = i % S, y = (i / S) | 0;
    const dx = ((H[y * S + ((x + 1) % S)] - H[y * S + ((x + S - 1) % S)]) * px) / 2;
    const dy = ((H[((y + 1) % S) * S + x] - H[((y + S - 1) % S) * S + x]) * px) / 2;
    const l = Math.hypot(dx, dy, 1);
    return [(-dx / l) * 0.5 + 0.5, (-dy / l) * 0.5 + 0.5];
  };
}

/** Hull plating for 8x8 cells of 20 units: panels, seams, frames, rivets, hatches, dents. */
export function plating(): Tex {
  const S = 1024, CELLS = 8, U = 160, px = S / U;
  const H = new Float32Array(S * S), V = new Float32Array(S * S);
  const box = (x: number, y: number, w: number, h: number, f: (d: number, u: number, v: number) => void, grow = 0) => {
    for (let j = Math.floor((y - grow) * px); j < (y + h + grow) * px; j++) for (let i = Math.floor((x - grow) * px); i < (x + w + grow) * px; i++) {
      const u = (i + 0.5) / px, v = (j + 0.5) / px;
      const k = (((j % S) + S) % S) * S + (((i % S) + S) % S);
      at = k;
      f(Math.min(u - x, x + w - u, v - y, y + h - v), u, v);
    }
  };
  let at = 0;
  for (let i = 0; i < S * S; i++) {
    const x = (i % S) / px, y = ((i / S) | 0) / px;
    H[i] = (fbm(x / 10, y / 10, 3, 5, 16) - 0.5) * 0.5 + (fbm(x / 2.5, y / 2.5, 2, 9, 64) - 0.5) * 0.05;
  }
  for (let cy = 0; cy < CELLS; cy++) for (let cx = 0; cx < CELLS; cx++) {
    const r = prng(1000 + cy * 97 + cx * 13);
    const pick = r();
    const splits = pick < 0.24 ? [[0, 0, 1, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]
      : pick < 0.46 ? [[0, 0, 0.5, 1], [0.5, 0, 0.5, 0.6], [0.5, 0.6, 0.5, 0.4]]
        : pick < 0.66 ? [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]]
          : pick < 0.84 ? [[0, 0, 1, 0.35], [0, 0.35, 1, 0.65]] : [[0, 0, 0.32, 1], [0.32, 0, 0.68, 0.5], [0.32, 0.5, 0.68, 0.5]];
    for (const [px0, py0, pw, ph] of splits) {
      const x = cx * 20 + px0 * 20, y = cy * 20 + py0 * 20, w = pw * 20, h = ph * 20;
      const lift = (r() - 0.5) * 0.16, tone = (r() - 0.5) * 0.3;
      box(x, y, w, h, (d) => { H[at] += lift + 0.24 * step(0.05, 0.42, d) - 0.24; V[at] += tone; });
      if (r() < 0.6) {
        for (const [rx, ry] of [[1.2, 1.2], [w - 1.2, 1.2], [1.2, h - 1.2], [w - 1.2, h - 1.2]]) {
          box(x + rx - 0.45, y + ry - 0.45, 0.9, 0.9, (_d, u, v) => { H[at] += 0.2 * Math.sqrt(Math.max(0, 1 - Math.hypot(u - x - rx, v - y - ry) / 0.42)); });
        }
      }
      const kind = r();
      if (kind < 0.16 && w > 8 && h > 8) { // access hatch
        const hw = 4 + r() * 2, hh = 2.6 + r() * 2, hx = x + 1.8 + r() * (w - hw - 3.6), hy = y + 1.8 + r() * (h - hh - 3.6);
        box(hx, hy, hw, hh, (d) => { H[at] += 0.16 * step(0, 0.3, d) - 0.2 * (1 - step(0.02, 0.24, Math.abs(d - 0.12))); V[at] += 0.06; });
      } else if (kind < 0.3) { // louvres
        const n = 3 + Math.floor(r() * 3), lx = x + 2 + r() * Math.max(0, w - 7.5), ly = y + 2 + r() * Math.max(0, h - 2 - n * 0.9 - 2);
        for (let i = 0; i < n; i++) box(lx, ly + i * 0.95, 3.6, 0.5, (d) => { H[at] -= 0.34 * step(0, 0.16, d); });
      } else if (kind < 0.42 && w > 9) { // conduit
        const yy = y + 2 + r() * (h - 4);
        box(x + 0.6, yy - 0.45, w - 1.2, 0.9, (_d, _u, v) => { H[at] += 0.42 * Math.sqrt(Math.max(0, 1 - ((v - yy) / 0.42) ** 2)); V[at] -= 0.1; });
      }
    }
    // Frames along the cell's borders, bolted down.
    for (const vertical of [true, false]) {
      if (r() < 0.25) continue;
      const x = cx * 20, y = cy * 20;
      box(vertical ? x - 0.8 : x, vertical ? y : y - 0.8, vertical ? 1.6 : 20, vertical ? 20 : 1.6, (_d, u, v) => {
        const d = 0.8 - Math.abs(vertical ? u - x : v - y);
        H[at] = H[at] * 0.4 + 0.2 * step(0.1, 0.35, d) - 0.12 * (1 - step(0, 0.2, d));
        const along = (((vertical ? v - y : u - x) - 2) / 4) % 1;
        const q = Math.hypot((along < 0.5 ? along : along - 1) * 4, vertical ? u - x : v - y);
        H[at] += 0.18 * Math.sqrt(Math.max(0, 1 - q / 0.4));
        V[at] = V[at] * 0.5 - 0.12;
      });
    }
  }
  const lo = blur(H, S, S, 0.8 * px, true), n = normals(blur(H, S, S, 0.55, true), S, px);
  return pack('plating', S, S, (i) => [...n(i), 0.5 + V[i] * 0.5 + (fbm((i % S) / 40, ((i / S) | 0) / 40, 3, 3, S / 40) - 0.5) * 0.1, clamp(0.75 + (H[i] - lo[i]) * 2.6)]);
}

/** Wear: broad grime, streaks along the hull, scratches, and a corrosion pattern. */
export function grime(): Tex {
  const S = 512, scratch = new Float32Array(S * S), r = prng(77);
  for (let k = 0; k < 260; k++) {
    let x = r() * S, y = r() * S;
    const a = (r() - 0.5) * (r() < 0.6 ? 0.7 : 6), len = 10 + r() * 60, w = 0.35 + r() * 0.6;
    for (let t = 0; t < len; t += 0.5) {
      const fade = Math.sin((t / len) * Math.PI) * w;
      const i = (((Math.round(y) % S) + S) % S) * S + (((Math.round(x) % S) + S) % S);
      scratch[i] = Math.max(scratch[i], fade);
      x += Math.cos(a) * 0.5; y += Math.sin(a) * 0.5;
    }
  }
  const soft = blur(scratch, S, S, 0.5, true);
  return pack('grime', S, S, (i) => {
    const u = (i % S) / S, v = ((i / S) | 0) / S;
    const patches = fbm(u * 8, v * 8, 5, 21, 8), chips = ridged(u * 16, v * 16, 4, 31, 16) * 0.6 + vnoise(u * 64, v * 64, 6, 64) * 0.4;
    return [clamp((patches - 0.5) * 1.9 + 0.5), clamp((fbm(u * 5, v * 48, 3, 11, 0) * 0.5 + fbm((u + 1) * 5, v * 48, 3, 11, 0) * 0.5 - 0.5) * 2 + 0.5), clamp(soft[i] * 1.8), clamp(chips)];
  });
}

/** Fine rock surface: normal, tone, cavities. */
export function rockDetail(): Tex {
  const S = 512, U = 64, px = S / U, H = new Float32Array(S * S), r = prng(4242);
  for (let i = 0; i < S * S; i++) {
    const u = (i % S) / S, v = ((i / S) | 0) / S;
    const wx = u + fbm(u * 8, v * 8, 3, 61, 8) * 0.05, wy = v + fbm(u * 8, v * 8, 3, 62, 8) * 0.05;
    H[i] = fbm(wx * 16, wy * 16, 5, 71, 16) * 2.6 - Math.max(0, ridged(wx * 6, wy * 6, 3, 72, 6) - 0.72) * 4.5;
  }
  for (let k = 0; k < 90; k++) {
    const x = r() * S, y = r() * S, q = 3 + r() ** 3 * 22;
    for (let j = -Math.ceil(q * 1.4); j <= q * 1.4; j++) for (let i = -Math.ceil(q * 1.4); i <= q * 1.4; i++) {
      const d = Math.hypot(i, j) / q;
      const o = ((((y | 0) + j) % S + S) % S) * S + ((((x | 0) + i) % S + S) % S);
      if (d < 1) H[o] -= (1 - d * d) * (q / px) * 0.42;
      H[o] += Math.exp(-((d - 1) ** 2) / 0.05) * (q / px) * 0.12;
    }
  }
  const lo = blur(H, S, S, 7, true), n = normals(blur(H, S, S, 0.6, true), S, px);
  return pack('rock_detail', S, S, (i) => [...n(i), clamp(0.5 + (fbm((i % S) / 64, ((i / S) | 0) / 64, 4, 81, 8) - 0.5) * 1.6), clamp(0.62 + (H[i] - lo[i]) * 0.55)]);
}

/** Rounded bumps with creases where they meet: the look of billowing smoke. 0 in the creases, 1 on top. */
function billow(x: number, y: number, seed: number): number {
  const cx = Math.floor(x), cy = Math.floor(y);
  let h = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const px = cx + i + 0.15 + 0.7 * hash2(cx + i, cy + j, seed), py = cy + j + 0.15 + 0.7 * hash2(cx + i, cy + j, seed + 1);
    const r = 0.75 + 0.45 * hash2(cx + i, cy + j, seed + 2);
    h = Math.max(h, 1 - ((x - px) ** 2 + (y - py) ** 2) / (r * r));
  }
  return Math.sqrt(Math.max(0, h));
}

/** Eight smoke puffs: normal, density, inner detail. */
export function smoke(): Tex {
  const C = 256, W = C * 4, Hh = C * 2, den = new Float32Array(W * Hh), det = new Float32Array(W * Hh), top = new Float32Array(W * Hh);
  for (let k = 0; k < 8; k++) {
    const ox = (k % 4) * C, oy = ((k / 4) | 0) * C, seed = 300 + k * 17, r = prng(seed);
    const blobs = Array.from({ length: 9 }, (_, i) => { const a = r() * 6.28, d = i ? 0.15 + r() * 0.3 : 0; return [Math.cos(a) * d, Math.sin(a) * d, 0.3 + r() * 0.16]; });
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const u0 = (x + 0.5) / C * 2 - 1, v0 = (y + 0.5) / C * 2 - 1;
      const u = u0 + (fbm(u0 * 2.2 + 9, v0 * 2.2, 3, seed) - 0.5) * 0.42, v = v0 + (fbm(u0 * 2.2, v0 * 2.2 + 7, 3, seed + 1) - 0.5) * 0.42;
      let body = 0;
      for (const [bx, by, br] of blobs) body = Math.max(body, 1 - ((u - bx) ** 2 + (v - by) ** 2) / (br * br * 1.6));
      body = Math.sqrt(Math.max(0, body));
      const puff = billow(u * 3.1 + 5, v * 3.1 + 5, seed + 3) * 0.55 + billow(u * 7 + 5, v * 7 + 5, seed + 6) * 0.3 + billow(u * 15 + 5, v * 15 + 5, seed + 9) * 0.15;
      const i = (oy + y) * W + ox + x;
      const rim = 1 - step(0.72, 0.98, Math.hypot(u0, v0));
      den[i] = clamp(step(0, 0.9, body) * (0.5 + puff * 0.62)) * rim;
      top[i] = (body * 0.55 + puff * 0.45) * rim;
      det[i] = clamp(puff * 0.8 + (fbm(u * 6, v * 6, 4, seed + 2) - 0.5) * 0.7);
    }
  }
  const soft = blur(top, W, Hh, 1.8), dens = blur(den, W, Hh, 1.2);
  return pack('smoke', W, Hh, (i) => {
    const x = i % W, y = (i / W) | 0;
    const dx = (soft[y * W + Math.min(W - 1, x + 2)] - soft[y * W + Math.max(0, x - 2)]) * 7.5, dy = (soft[Math.min(Hh - 1, y + 2) * W + x] - soft[Math.max(0, y - 2) * W + x]) * 7.5;
    const l = Math.hypot(dx, dy, 1);
    return [(-dx / l) * 0.5 + 0.5, (-dy / l) * 0.5 + 0.5, dens[i], det[i]];
  });
}

/** Nebula structure for the backdrop: clouds, filaments, dust, and a second cloud field for colour. */
export function nebula(): Tex {
  const S = 1024, f = [0, 1, 2, 3].map(() => new Float32Array(S * S));
  for (let i = 0; i < S * S; i++) {
    const u = (i % S) / S, v = ((i / S) | 0) / S;
    const wx = fbm(u * 4, v * 4, 4, 401, 4) - 0.5, wy = fbm(u * 4, v * 4, 4, 402, 4) - 0.5;
    const x = u + wx * 0.34, y = v + wy * 0.34;
    f[0][i] = fbm(x * 4, y * 4, 7, 411, 4);
    f[1][i] = ridged(x * 5, y * 5, 6, 421, 5);
    f[2][i] = fbm(x * 7 + wy, y * 7 - wx, 6, 431, 0) * 0; // filled below, tiling
    f[2][i] = fbm((u + wy * 0.5) * 7, (v - wx * 0.5) * 7, 6, 432, 7);
    f[3][i] = fbm((u - wx * 0.4) * 3, (v + wy * 0.4) * 3, 5, 441, 3);
  }
  const spread = f.map((a) => { const s = Float32Array.from(a).sort(); return [s[(s.length * 0.01) | 0], s[(s.length * 0.99) | 0]]; });
  return pack('nebula', S, S, (i) => f.map((a, k) => clamp((a[i] - spread[k][0]) / (spread[k][1] - spread[k][0]))) as [number, number, number, number]);
}

/** Star field, tiling. Alpha marks the brightest, which twinkle. */
export function stars(): Tex {
  const S = 1024, c = [0, 1, 2, 3].map(() => new Float32Array(S * S)), r = prng(5150);
  const tints = [[0.62, 0.75, 1], [0.8, 0.88, 1], [1, 1, 1], [1, 0.93, 0.8], [1, 0.8, 0.6], [1, 0.66, 0.5]];
  for (let k = 0; k < 1500; k++) {
    const m = r() ** 9, x = r() * S, y = r() * S, s = 0.55 + m * 1.25, amp = 0.14 + r() * 0.3 + m * 0.9, t = tints[Math.floor(r() * tints.length)];
    const q = Math.ceil(s * 5);
    for (let j = -q; j <= q; j++) for (let i = -q; i <= q; i++) {
      const d2 = (i - (x % 1)) ** 2 + (j - (y % 1)) ** 2;
      const v = amp * (Math.exp(-d2 / (2 * s * s)) + m * 0.09 * Math.exp(-Math.sqrt(d2) / (s * 1.8)));
      const o = ((((y | 0) + j) % S + S) % S) * S + ((((x | 0) + i) % S + S) % S);
      for (let q3 = 0; q3 < 3; q3++) c[q3][o] += v * t[q3];
      if (m > 0.12) c[3][o] = Math.max(c[3][o], Math.min(1, v * 2));
    }
  }
  return pack('stars', S, S, (i) => [c[0][i], c[1][i], c[2][i], c[3][i]]);
}

export { hash2, clamp, step, b8, pack };
