/**
 * Small pictures of every module for the interface's lists: the baked atlas, lit the way the game lights it, on a bit
 * of hull plate, scaled down to one sheet (bake.ts, part `icons`).
 */

const TILE = 72, COLS = 8;
/** The player's colours as they start out (render/livery.ts), and the sun (common.gdshaderinc). */
const BASE = [0.46, 0.5, 0.56], PAINT = [0.85, 0.51, 0.17], PAINT2 = [0.91, 0.89, 0.83], WINDOW = [1, 0.85, 0.54], TRIM = [0.37, 0.88, 1], ENGINE = [0.5, 0.78, 1];
const SUN = [-0.5513, -0.6515, 0.5212], WARM = [2.75, 2.48, 2.1];
/** Which picture stands for a module that has several. */
const FACE: Record<string, string> = { hull: 'hull1', cargo: 'cargo0', armor: 'armor_front' };
const OWN: Record<string, number[]> = { miner: [0.32, 1, 0.55], laser: [1, 0.2, 0.35] };

interface Sprite { uv: number[]; x: number; y: number; turrets?: number[][] }
interface Atlas { ppu: number; width: number; height: number; sprites: Record<string, Sprite> }

/** The picture's exact numbers: a canvas would multiply them by their alpha, which here holds something else. */
async function pixels(url: string): Promise<Uint8Array> {
  const data = await (await fetch(`${url}?${Date.now()}`)).arrayBuffer();
  const { image } = await new ImageDecoder({ data, type: 'image/png', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).decode();
  const out = new Uint8Array(image.allocationSize({ format: 'RGBA' }));
  await image.copyTo(out, { format: 'RGBA' });
  return out;
}

export async function icons(types: string[]): Promise<{ names: string[]; cols: number; webp: string }> {
  const atlas = ((await (await fetch(`/godot/art/art.json?${Date.now()}`)).json()) as { modules: Atlas }).modules;
  const [color, shape, mask, light] = await Promise.all(['color', 'shape', 'mask', 'glow'].map((n) => pixels(`/godot/art/module_${n}.png`)));
  const names = types.filter((t) => atlas.sprites[FACE[t] ?? t]);
  const sheet = new OffscreenCanvas(COLS * TILE, Math.ceil(names.length / COLS) * TILE), g = sheet.getContext('2d')!;
  names.forEach((type, k) => {
    const body = atlas.sprites[FACE[type] ?? type], ppu = atlas.ppu, sprites: [Sprite, number, number][] = [[body, 0, 0]];
    for (const [x, y] of body.turrets ?? []) sprites.push([atlas.sprites[`head_${type}`], x, y]);
    let reach = 12;
    for (const [s, x, y] of sprites) reach = Math.max(reach, Math.abs(x + s.x), Math.abs(x + s.x + s.uv[2] / ppu), Math.abs(y + s.y), Math.abs(y + s.y + s.uv[3] / ppu));
    reach = Math.min(reach, 15.5);
    // At four times the size, then down: that's smoother than the atlas read once per pixel.
    const N = TILE * 4, out = new ImageData(N, N), o = out.data;
    const at = (tex: Uint8Array, s: Sprite, u: number, v: number, c: number): number => {
      const x = Math.min(s.uv[2] - 1.01, Math.max(0, u - 0.5)), y = Math.min(s.uv[3] - 1.01, Math.max(0, v - 0.5)), X = Math.floor(x), Y = Math.floor(y), fx = x - X, fy = y - Y;
      const p = (dx: number, dy: number): number => tex[((s.uv[1] + Y + dy) * atlas.width + s.uv[0] + X + dx) * 4 + c] / 255;
      return (p(0, 0) * (1 - fx) + p(1, 0) * fx) * (1 - fy) + (p(0, 1) * (1 - fx) + p(1, 1) * fx) * fy;
    };
    const own = OWN[type] ?? [0.4, 0.75, 1];
    for (let py = 0; py < N; py++) {
      for (let px = 0; px < N; px++) {
        const x = ((px + 0.5) / N) * reach * 2 - reach, y = ((py + 0.5) / N) * reach * 2 - reach;
        // The plate it stands on.
        const ex = 11.3 - Math.abs(x), ey = 11.3 - Math.abs(y), edge = Math.min(ex, ey, (ex + ey - 4.4) * 0.7071);
        let alpha = Math.max(0, Math.min(1, edge * 3)), c = [0, 0, 0];
        const lift = Math.max(0, 1 - edge / 2.4), side = ex < ey ? [Math.sign(x), 0] : [0, Math.sign(y)];
        const plate = Math.max(0, SUN[0] * side[0] * lift * 0.8 + SUN[1] * side[1] * lift * 0.8 + SUN[2]);
        c = BASE.map((b, i) => (b * 0.62) ** 2 * (WARM[i] * plate + 0.1));
        for (const [s, sx, sy] of sprites) {
          const u = (x - sx - s.x) * ppu, v = (y - sy - s.y) * ppu;
          if (u < 0 || v < 0 || u > s.uv[2] || v > s.uv[3]) continue;
          const a = at(color, s, u, v, 3);
          if (a <= 0.003) continue;
          const nx = at(shape, s, u, v, 0) * 2 - 1, ny = at(shape, s, u, v, 1) * 2 - 1, nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
          const nl = Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2]), ao = at(shape, s, u, v, 3), gloss = at(mask, s, u, v, 3);
          const h = [SUN[0], SUN[1], SUN[2] + 1], hl = Math.hypot(...h), e = 10 + 140 * gloss * gloss;
          const spec = Math.max(0, (nx * h[0] + ny * h[1] + nz * h[2]) / hl) ** e * (0.03 + 0.17 * gloss) * (e + 8) * 0.1 * nl;
          const m = [0, 1, 2].map((i) => at(mask, s, u, v, i)), l = [0, 1, 2, 3].map((i) => at(light, s, u, v, i));
          for (let i = 0; i < 3; i++) {
            const alb = at(color, s, u, v, i) + m[0] * BASE[i] + m[1] * PAINT[i] + m[2] * PAINT2[i];
            const lit = (alb * 1.02) ** 2 * (WARM[i] * nl + 0.12 * ao) + spec + TRIM[i] ** 2 * l[0] * 1.3 + WINDOW[i] ** 2 * l[1] * 1.9 + ENGINE[i] ** 2 * l[2] * 1.2 + own[i] ** 2 * l[3] * 2;
            c[i] = c[i] * (1 - a) + lit * a;
          }
          alpha = Math.max(alpha, a);
        }
        const q = (py * N + px) * 4;
        for (let i = 0; i < 3; i++) o[q + i] = Math.sqrt(Math.min(1, (c[i] * 1.25) / (1 + c[i] * 0.55))) * 255;
        o[q + 3] = alpha * 255;
      }
    }
    const big = new OffscreenCanvas(N, N);
    big.getContext('2d')!.putImageData(out, 0, 0);
    const half = new OffscreenCanvas(N / 2, N / 2), hg = half.getContext('2d')!;
    hg.imageSmoothingQuality = g.imageSmoothingQuality = 'high';
    hg.drawImage(big, 0, 0, N / 2, N / 2);
    g.drawImage(half, (k % COLS) * TILE, Math.floor(k / COLS) * TILE, TILE, TILE);
  });
  const blob = await sheet.convertToBlob({ type: 'image/webp', quality: 0.88 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { names, cols: COLS, webp: btoa(text) };
}
