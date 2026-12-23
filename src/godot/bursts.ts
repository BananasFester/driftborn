import type { Vec } from '../core/vec';
import type { Rgb } from './colors';

/** Floats per instance, as Godot's MultiMesh takes them: a 2D transform (8), a colour (4), custom data (4). */
export const STRIDE = 16;

/** What a flare looks like (flare.gdshader). */
export const GLOW = 0, MUZZLE = 1, RING = 2, BLAST = 3, BOLT = 4, SHELL = 5, SLUG = 6;
/** What a puff is made of (puff.gdshader). */
export const FIRE = 0, SMOKE = 1, DUST = 2;
/** What a chip is a piece of (chip.gdshader). */
export const PLATE = 0, STONE = 1, GLASS = 2;

/**
 * A ring buffer of bursts (or single flares). Each is written once, when it goes off; the shader moves and ages its
 * pieces (burst.gdshaderinc explains the layout), so nothing here runs per particle or per frame.
 */
export class Bursts {
  readonly data: Float32Array;
  /** Something changed since Godot last had the buffer. */
  dirty = true;
  private next = 0;
  private until = 0;

  constructor(readonly slots: number) {
    this.data = new Float32Array(slots * STRIDE);
    this.clear();
  }

  clear(): void {
    this.data.fill(0);
    for (let o = 0; o < this.data.length; o += STRIDE) {
      this.data[o + 2] = -1e6;
      this.data[o + 6] = 0.001;
    }
    this.until = 0;
    this.dirty = true;
  }

  /** `axis` is the direction of the cone times the speed of its fastest piece; `spread` is the cone's half angle. */
  add(now: number, at: Vec, drift: Vec, axis: Vec, spread: number, life: number, color: Rgb, alpha: number, size: number, kind: number, count = 1): number {
    const slot = this.next, o = slot * STRIDE, d = this.data;
    this.next = (this.next + 1) % this.slots;
    d[o] = drift.x;
    d[o + 1] = axis.x;
    d[o + 2] = now;
    d[o + 3] = at.x;
    d[o + 4] = drift.y;
    d[o + 5] = axis.y;
    d[o + 6] = life;
    d[o + 7] = at.y;
    d[o + 8] = color[0];
    d[o + 9] = color[1];
    d[o + 10] = color[2];
    d[o + 11] = alpha;
    d[o + 12] = count + kind * 32;
    d[o + 13] = spread;
    d[o + 14] = size;
    d[o + 15] = Math.random();
    this.dirty = true;
    this.until = Math.max(this.until, now + life);
    return slot;
  }

  /** Ends one early, unless its slot has been reused since. */
  stop(slot: number, born: number): void {
    const o = slot * STRIDE;
    if (Math.abs(this.data[o + 2] - born) > 0.002) return;
    this.data[o + 6] = 0.0001;
    this.dirty = true;
  }

  /** Sets every birth back by so many seconds (see Show.rewind). */
  rewind(by: number): void {
    for (let o = 2; o < this.data.length; o += STRIDE) this.data[o] -= by;
    this.until -= by;
    this.dirty = true;
  }

  /** Whether any of them is still going. */
  live(now: number): boolean {
    return now < this.until + 0.1;
  }
}
