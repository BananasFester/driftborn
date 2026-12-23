import type { Vec } from '../core/vec';
import { skyAt } from '../game/universe';

/** The sky's colours over a place. Four for each of the live game's six nebulae (render/spaceArt.ts), in its order. */

type Palette = readonly number[];
const PALETTES: Palette[] = [
  // deep, mid, high, warm
  [0.022, 0.018, 0.085, 0.13, 0.095, 0.36, 0.58, 0.36, 0.82, 0.2, 0.56, 0.8], // violet: around Haven
  [0.052, 0.012, 0.024, 0.34, 0.085, 0.13, 0.9, 0.46, 0.3, 0.92, 0.58, 0.2], // red: Gallows Rock
  [0.01, 0.052, 0.045, 0.055, 0.25, 0.2, 0.42, 0.74, 0.36, 0.62, 0.72, 0.16], // green: the Hollow
  [0.012, 0.039, 0.086, 0.06, 0.2, 0.4, 0.31, 0.62, 0.82, 0.72, 0.25, 0.2], // blue: the graveyard
  [0.014, 0.043, 0.04, 0.1, 0.27, 0.235, 0.74, 0.64, 0.34, 0.3, 0.72, 0.66], // ion storm veils
  [0.024, 0.024, 0.033, 0.155, 0.15, 0.19, 0.5, 0.47, 0.56, 0.5, 0.4, 0.32], // ash: the wreck graveyards of the Deep
];
/** Where in the Drift each one has its place, and how far it reaches. */
const PLACES: [number, number, number][] = [[0, 0, 0], [5200, 3400, 4200], [-4600, -4000, 3800], [-3200, 2400, 3600]];

/** Writes the twelve numbers to `out` at `o`. */
export function skyColors(at: Vec, started: boolean, out: Float32Array, o: number): void {
  const sky = started ? skyAt(at) : null;
  for (let k = 0; k < 12; k++) out[o + k] = PALETTES[0][k];
  for (let i = 0; i < PALETTES.length; i++) {
    const p = PLACES[i];
    let a = i === 0 ? 1 : p ? Math.min(1, Math.max(0, 1 - Math.hypot(at.x - p[0], at.y - p[1]) / p[2]) ** 1.2 * 1.5) : 0;
    if (sky) a = a * (1 - sky.deep) + Math.min(1, sky.weights[i]) * sky.deep;
    if (i === 0 || a <= 0.004) continue;
    for (let k = 0; k < 12; k++) out[o + k] += (PALETTES[i][k] - out[o + k]) * a;
  }
}
