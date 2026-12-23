import type { Vec } from '../core/vec';
import { nearestRegions, skyAt, type Biome } from '../game/universe';
import { hashStr, prng } from '../render/noise';
import type { Rgb } from './colors';

/** Planets far behind everything, three at a time: the Drift's own, and one for most regions of the Deep. */

/** Floats per planet: x, y, radius, strength; dark colour, tilt; light colour, bands; air, seed; ring, three spare. */
const EACH = 20;
export const BODIES = EACH * 3;

interface Planet {
  dark: Rgb;
  light: Rgb;
  air: Rgb;
  tilt: number;
  bands: number;
  seed: number;
  ring: number;
}
const GIANT: Planet = { dark: [0.34, 0.17, 0.1], light: [0.95, 0.78, 0.58], air: [0.55, 0.75, 1], tilt: -0.42, bands: 0.3, seed: 0, ring: 0.85 };
const MOON: Planet = { dark: [0.22, 0.24, 0.28], light: [0.62, 0.62, 0.64], air: [0.5, 0.7, 0.9], tilt: 0.5, bands: 0.9, seed: 0.4, ring: 0 };
const SICK: Planet = { dark: [0.1, 0.17, 0.06], light: [0.72, 0.84, 0.36], air: [0.62, 0.95, 0.4], tilt: 0.3, bands: 0.55, seed: 0.23, ring: 0 };

const LOOKS: Record<Biome, [Rgb, Rgb, Rgb][]> = {
  shoals: [[[0.3, 0.15, 0.09], [0.86, 0.6, 0.4], [1, 0.72, 0.5]], [[0.22, 0.19, 0.18], [0.7, 0.62, 0.52], [0.9, 0.75, 0.6]]],
  glass: [[[0.05, 0.2, 0.32], [0.62, 0.9, 0.96], [0.5, 0.9, 1]], [[0.1, 0.14, 0.34], [0.7, 0.78, 0.98], [0.6, 0.75, 1]]],
  boneyard: [[[0.13, 0.13, 0.15], [0.52, 0.52, 0.54], [0.55, 0.62, 0.72]], [[0.2, 0.17, 0.15], [0.6, 0.54, 0.48], [0.7, 0.66, 0.6]]],
  veil: [[[0.08, 0.17, 0.17], [0.86, 0.74, 0.42], [0.5, 0.86, 0.8]], [[0.17, 0.12, 0.2], [0.8, 0.66, 0.5], [0.95, 0.8, 0.5]]],
  quiet: [[[0.04, 0.05, 0.09], [0.24, 0.28, 0.42], [0.36, 0.46, 0.8]]],
  blight: [[[0.1, 0.15, 0.05], [0.6, 0.72, 0.28], [0.66, 0.95, 0.4]], [[0.16, 0.09, 0.07], [0.62, 0.44, 0.24], [0.8, 0.9, 0.4]]],
};

const known = new Map<string, { p: Planet; off: Vec; size: number } | null>();

/** The planet over a region of the Deep, if it has one. Not in the upper left: that's where the sun is. */
function over(id: string, biome: Biome): { p: Planet; off: Vec; size: number } | null {
  let it = known.get(id);
  if (it === undefined) {
    const rnd = prng(hashStr(`sky ${id}`));
    if (rnd() < 0.3) it = null;
    else {
      const looks = LOOKS[biome], [dark, light, air] = looks[Math.floor(rnd() * looks.length)];
      const spots = [[0.31, 0.3], [-0.31, 0.3], [0.33, -0.27]], [x, y] = spots[Math.floor(rnd() * spots.length)];
      const size = 0.06 + rnd() ** 1.6 * 0.26;
      it = {
        p: { dark, light, air, tilt: rnd() * 1.6 - 0.8, bands: 0.25 + rnd() * 0.8, seed: rnd(), ring: rnd() < 0.3 ? 0.5 + rnd() * 0.5 : 0 },
        off: { x: x + rnd() * 0.08 - 0.04, y: y + rnd() * 0.08 - 0.04 }, size,
      };
    }
    known.set(id, it);
  }
  return it;
}

/** Writes the planets in view to `out` at `o`: places in the page's pixels from the middle of the screen. */
export function bodies(cam: Vec, started: boolean, w: number, h: number, out: Float32Array, o: number): void {
  let n = 0;
  const put = (p: Planet, x: number, y: number, radius: number, strength: number): void => {
    if (n >= 3 || strength < 0.01) return;
    out.set([x, y, radius, strength, ...p.dark, p.tilt, ...p.light, p.bands, ...p.air, p.seed, p.ring, 0, 0, 0], o + n++ * EACH);
  };
  const deep = started ? skyAt(cam)?.deep ?? 0 : 0;
  const sick = started ? Math.min(1, Math.max(0, 1 - Math.hypot(cam.x + 4600, cam.y + 4000) / 3800) ** 1.2 * 1.5) : 0;
  const near = (1 - deep) * (1 - sick);
  put(GIANT, w * 0.31 - cam.x * 0.022, h * 0.3 - cam.y * 0.022, h * 0.24, near);
  put(MOON, w * 0.31 - h * 0.36 - cam.x * 0.026, h * 0.17 - cam.y * 0.026, h * 0.029, near);
  put(SICK, -w * 0.29 - (cam.x + 4600) * 0.022, h * 0.27 - (cam.y + 4000) * 0.022, h * 0.17, (1 - deep) * sick);
  if (deep > 0) {
    const [a, b] = nearestRegions(cam), it = over(a.region.id, a.region.biome);
    if (it) put(it.p, w * it.off.x - (cam.x - a.region.center.x) * 0.012, h * it.off.y - (cam.y - a.region.center.y) * 0.012, h * it.size, deep * Math.min(1, (b.d - a.d) / 2200));
  }
}
