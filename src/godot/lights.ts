import type { Vec } from '../core/vec';
import type { Rgb } from './colors';

/** The width of the texture the shaders read (common.gdshaderinc): the most lights there can be at once. */
export const MOST = 32;

export interface Flash {
  at: Vec;
  vel: Vec;
  z: number;
  reach: number;
  color: Rgb;
  power: number;
  born: number;
  life: number;
  /** Holds its strength to the end, instead of dying away. */
  steady: boolean;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Every moving light in the world, packed into one small texture each frame. Shaders add them up per vertex, so the
 * cost depends on how many there are, not on how much they overlap: only the strongest `limit` make it.
 */
export class Lights {
  limit = 24;
  count = 0;
  /** Row 0: x, y, height, reach. Row 1: colour times strength. */
  readonly data = new Float32Array(MOST * 8);
  private flashes: Flash[] = [];
  private found: number[][] = [];
  private n = 0;
  private box: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };

  clear(): void {
    this.flashes = [];
  }

  rewind(by: number): void {
    for (const f of this.flashes) f.born -= by;
  }

  /** Starts a frame. Lights that can't reach `box` are left out. */
  begin(box: Box): void {
    this.n = 0;
    this.box = box;
  }

  /** A light for this frame only. */
  add(x: number, y: number, z: number, reach: number, color: Rgb, power: number): void {
    const b = this.box;
    if (power <= 0.004 || x < b.x0 - reach || x > b.x1 + reach || y < b.y0 - reach || y > b.y1 + reach) return;
    const l = (this.found[this.n++] ??= [0, 0, 0, 0, 0, 0, 0, 0]);
    l[0] = x;
    l[1] = y;
    l[2] = z;
    l[3] = reach;
    l[4] = color[0] * color[0] * power;
    l[5] = color[1] * color[1] * power;
    l[6] = color[2] * color[2] * power;
    l[7] = power * reach;
  }

  /** A light that moves and dies away by itself. */
  flash(now: number, at: Vec, vel: Vec, z: number, reach: number, color: Rgb, power: number, life: number, steady = false): Flash {
    const f: Flash = { at: { x: at.x, y: at.y }, vel: { x: vel.x, y: vel.y }, z, reach, color, power, born: now, life, steady };
    this.flashes.push(f);
    return f;
  }

  commit(now: number): void {
    let kept = 0;
    for (const f of this.flashes) {
      const t = now - f.born;
      if (t >= f.life) continue;
      this.flashes[kept++] = f;
      const left = 1 - t / f.life;
      this.add(f.at.x + f.vel.x * t, f.at.y + f.vel.y * t, f.z, f.reach, f.color, f.power * (f.steady ? 1 : left * left));
    }
    this.flashes.length = kept;
    let list = this.found;
    if (this.n > this.limit) {
      list = this.found.slice(0, this.n).sort((a, b) => b[7] - a[7]);
    }
    this.count = Math.min(this.n, this.limit);
    for (let i = 0; i < this.count; i++) {
      const l = list[i], o = i * 4, q = o + MOST * 4;
      this.data[o] = l[0];
      this.data[o + 1] = l[1];
      this.data[o + 2] = l[2];
      this.data[o + 3] = l[3];
      this.data[q] = l[4];
      this.data[q + 1] = l[5];
      this.data[q + 2] = l[6];
    }
  }
}
