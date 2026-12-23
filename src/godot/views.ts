import { CELL } from '../game/constants';
import type { Rock } from '../game/entities';
import { defOf } from '../game/modules';
import type { PlacedModule, Ship } from '../game/ship';
import type { ArtStyle } from '../render/shipArt';
import type { Vec } from '../core/vec';
import { buildHull, layoutKey, partsInOrder, type HullMesh } from './hulls';

/** The looks a hull can have; Godot keeps one material for each (wrecks: `WRECK` higher, torn and cut open). */
export const STYLES: ArtStyle[] = ['player', 'guild', 'reavers', 'rust', 'wayfarers', 'cartographers', 'derelict'];
export const WRECK = 8;
/** Added to a style's number: made of station parts. */
export const KIT = 16;
/** Which layer a hull is drawn in, bottom first. */
export const STRUCTURE = 0, HULK = 1, SHIP = 2;

/** Hull meshes by layout, so that three raiders of a kind share one. */
export class Meshes {
  /** Built since Godot last asked. */
  fresh: HullMesh[] = [];
  /** No longer needed. */
  gone: number[] = [];
  private known = new Map<string, { mesh: HullMesh; users: number; since: number }>();

  take(layout: Parameters<typeof buildHull>[0], lamps = true): HullMesh {
    const key = (lamps ? '' : 'dark ') + layoutKey(layout);
    let k = this.known.get(key);
    if (!k) {
      k = { mesh: buildHull(layout, key, lamps), users: 0, since: 0 };
      this.known.set(key, k);
      this.fresh.push(k.mesh);
    }
    k.users++;
    return k.mesh;
  }

  /** A mesh somebody else built and looks after (stations). */
  add(mesh: HullMesh): HullMesh {
    this.fresh.push(mesh);
    return mesh;
  }

  remove(mesh: HullMesh): void {
    this.gone.push(mesh.id);
  }

  drop(mesh: HullMesh, now: number): void {
    const k = this.known.get(mesh.key);
    if (!k || --k.users > 0) return;
    k.since = now;
    // A few unused ones are kept: raiders come in the same makes.
    const idle = [...this.known].filter(([, v]) => v.users <= 0);
    if (idle.length <= 24) return;
    const [key, oldest] = idle.reduce((a, b) => (b[1].since < a[1].since ? b : a));
    this.known.delete(key);
    this.gone.push(oldest.mesh.id);
  }
}

const turnTo = (from: number, to: number, most: number): number => {
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + Math.max(-most, Math.min(most, d));
};

/** What a hull on screen remembers between frames: burns that glow, turrets that turn, an engine that eases. */
export class HullView {
  /** Where it's drawn. (A wreck shrinks a little as it's mined.) */
  pos: Vec = { x: 0, y: 0 };
  angle = 0;
  scale = 1;
  /** The frame it was last on screen. */
  seen = 0;
  /** How it drifts once it has come apart. */
  vel: Vec = { x: 0, y: 0 };
  spin = 0;
  /** 0: solid. Towards 1 it's see-through. */
  fade = 0;
  /** Smoothed thrust. */
  power = 0;
  /** When it came apart (show time), or -1. */
  brokeAt = -1;
  smokeAt = 0;
  /** Mining sparks, chips, dust and glow owed (see Show.mining). */
  debt = [0, 0, 0, 0];
  readonly plate: Vec = { x: Math.random(), y: Math.random() };
  /** Per module: damage (1: knocked out), heat of a recent hit, turret angle, recoil. */
  cells: Float32Array;
  parts: (PlacedModule | undefined)[] = [];
  private stats: Ship['stats'] | null = null;
  private hot = false;

  constructor(public mesh: HullMesh, readonly style: number, readonly layer: number, readonly ship: Ship | null = null, readonly rock: Rock | null = null) {
    this.cells = new Float32Array(mesh.cells.length * 4);
  }

  /** Follows the ship's layout: true if its mesh no longer fits. */
  changed(): boolean {
    const s = this.ship;
    if (!s || this.stats === s.stats) return false;
    // A ship works its stats out again whenever a module is fitted, knocked out or patched.
    this.stats = s.stats;
    if (this.mesh.cells.length !== s.design.length || !this.mesh.key.endsWith(layoutKey(s.design))) return true;
    this.parts = partsInOrder(this.mesh, s.parts);
    return false;
  }

  /** Takes on a new mesh, keeping the turrets where they pointed. */
  refit(mesh: HullMesh): void {
    const old = this.mesh, cells = this.cells;
    this.mesh = mesh;
    this.cells = new Float32Array(mesh.cells.length * 4);
    for (const [at, i] of mesh.index) {
      const j = old.index.get(at);
      if (j !== undefined) this.cells.set(cells.subarray(j * 4, j * 4 + 4), i * 4);
    }
    this.parts = this.ship ? partsInOrder(mesh, this.ship.parts) : [];
  }

  place(pos: Vec, angle: number, scale: number): void {
    this.pos.x = pos.x;
    this.pos.y = pos.y;
    this.angle = angle;
    this.scale = scale;
  }

  numberOf(m: PlacedModule): number {
    return this.parts.indexOf(m);
  }

  /** A hit warms up the module it lands on. */
  heat(i: number, by: number): void {
    if (i < 0) return;
    this.cells[i * 4 + 1] = Math.min(1.4, this.cells[i * 4 + 1] + by);
    this.hot = true;
  }

  breakUp(now: number, vel: Vec, spin: number): void {
    this.brokeAt = now;
    this.vel = { ...vel };
    this.spin = spin;
    for (let o = 0; o < this.cells.length; o += 4) {
      this.cells[o] = Math.max(this.cells[o], 0.7 + Math.random() * 0.3);
      this.cells[o + 1] = 0.7 + Math.random() * 0.6;
    }
    this.hot = true;
  }

  /** `time` is the game's own clock, which its ships stamp things with. */
  step(dt: number, time: number): void {
    const s = this.ship, c = this.cells;
    if (this.hot) {
      const fade = Math.exp(-1.1 * dt);
      this.hot = false;
      for (let o = 1; o < c.length; o += 4) {
        if (c[o] <= 0.01) continue;
        c[o] *= fade;
        this.hot = true;
      }
    }
    if (!s || this.brokeAt >= 0) return;
    this.power += (Math.max(0, s.anchored ? 0 : s.control.thrust) - this.power) * (1 - Math.exp(-9 * dt));
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      if (p) c[i * 4] = p.down ? 1 : (1 - p.hp / defOf(p).hp) * 0.92;
    }
    const aim = s.aim && time - s.aimAt < 1.5 ? s.aim : null;
    for (const i of this.mesh.turrets) {
      const p = this.parts[i], o = i * 4;
      if (!p || p.down) continue;
      // Beams burn where the rules point them, and point defense picks its own targets.
      if (p.pulse || p.type === 'pointdef') c[o + 2] = p.turret ?? 0;
      else p.turret = c[o + 2] = turnTo(c[o + 2], aim ? this.bearing(p, aim) : 0, (aim ? 11 : 2.5) * dt);
      const w = defOf(p).weapon;
      const since = (p.fired ?? w?.cooldown ?? 1) - p.cooldown;
      c[o + 3] = w && w.kind !== 'beam' && p.cooldown > 0 ? Math.max(0, 1 - since / (w.kind === 'rail' ? 0.3 : 0.14)) * (w.kind === 'rail' ? 1.2 : 1) : 0;
    }
  }

  /** From one module to a point in the world, relative to the ship's heading. */
  private bearing(p: PlacedModule, to: Vec): number {
    const s = this.ship!, c = Math.cos(s.angle), n = Math.sin(s.angle), x = p.x * CELL, y = p.y * CELL;
    return Math.atan2(to.y - s.pos.y - x * n - y * c, to.x - s.pos.x - x * c + y * n) - s.angle;
  }
}
