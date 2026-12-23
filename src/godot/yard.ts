import type { Vec } from '../core/vec';
import { CELL } from '../game/constants';
import type { Game } from '../game/game';
import type { ModuleCell, Ship } from '../game/ship';
import { DUST, GLOW, PLATE, RING, SMOKE } from './bursts';
import type { Rgb } from './colors';
import { layoutKey, spot, type HullMesh } from './hulls';
import { Picture } from './picture';
import { show } from './show';
import { AMBER, Parts, WARM } from './stations';
import type { Asked } from './swaps/shipArt';
import { HullView, KIT, SHIP, STRUCTURE, STYLES } from './views';

const STILL: Vec = { x: 0, y: 0 };
const LAMP: Rgb = [1, 0.86, 0.62], ARC: Rgb = [0.66, 0.84, 1], EMBER: Rgb = [1, 0.7, 0.36], HOT: Rgb = [1, 0.5, 0.2], CURSOR: Rgb = [0.37, 0.88, 1];
const STEEL: Rgb = [0.5, 0.53, 0.58], SOOT: Rgb = [0.3, 0.29, 0.28], GAIN: Rgb = [0.62, 1, 0.55], GOLD: Rgb = [1, 0.84, 0.36];

/** The shipyard, while build mode is open: the ship on a slipway, lit by lamps, and sparks when something's fitted. */
class Yard extends Picture {
  private ship: Ship | null = null;
  private view: HullView | null = null;
  private ghost: HullView | null = null;
  private slip: { mesh: HullMesh; view: HullView; lamps: Vec[]; key: string } | null = null;
  private later: { at: number; what: () => void }[] = [];

  constructor() {
    super();
    this.sky = 0.42;
  }

  close(): void {
    if (!this.ship) return;
    this.ship = null;
    for (const v of [this.view, this.ghost]) if (v) show.meshes.drop(v.mesh, this.clock);
    this.view = this.ghost = null;
    this.clear();
  }

  private clear(): void {
    for (const b of this.pools) b.clear();
    this.lights.clear();
    this.later = [];
  }

  frame(game: Game, asked: Asked[], dt: number): void {
    const build = game.ui.build, { cx, cy, cs, v, full } = build['origin'](), ship = build.ship, { w, h } = game.camera;
    this.clock += dt;
    if (this.clock > 4000) {
      this.clock = 1;
      this.clear();
    }
    // It stands where the player's ship is, so the sky stays as it was.
    const at = game.player.pos, station = ship.anchored;
    this.zoom = cs / CELL;
    this.cam = { x: at.x - (cx - w / 2) / this.zoom, y: at.y - (cy - h / 2) / this.zoom };
    this.eye = game.camera.pos;
    const world = (c: Vec): Vec => ({ x: at.x + c.x * CELL, y: at.y + c.y * CELL });
    if (this.ship !== ship) {
      this.close();
      this.ship = ship;
      this.view = new HullView(show.meshes.take(ship.design), 0, SHIP, ship);
      this.view.changed();
    }
    const view = this.view!;
    if (view.changed() && view.mesh.key !== layoutKey(ship.design)) this.fitted(view, ship, world);
    view.place(at, 0, 1);
    view.step(dt, 1e9);
    view.power = station ? 0 : 0.16 + 0.02 * Math.sin(this.clock * 3);

    const due = this.later.filter((l) => l.at <= this.clock);
    this.later = this.later.filter((l) => l.at > this.clock);
    for (const l of due) l.what();

    const half = { x: w / 2 / this.zoom + 40, y: h / 2 / this.zoom + 40 };
    this.lights.begin({ x0: this.cam.x - half.x, y0: this.cam.y - half.y, x1: this.cam.x + half.x, y1: this.cam.y + half.y });
    this.hulls = [view];
    this.slipway(full && !station, v, at);
    if (!full || station) {
      // No room for the slipway: only its light, and less of it, as the lamps are closer.
      for (const [x, y] of [[v.x0, v.y0], [v.x1, v.y0], [v.x0, v.y1], [v.x1, v.y1]]) this.lamp(world({ x, y }), 0.5);
    }
    if (view.power > 0) for (const n of view.mesh.nozzles.slice(0, 6)) this.lights.add(at.x + n.x - 9, at.y + n.y, 8, 46, [0.5, 0.78, 1], 0.55);

    const hover = build['hover'];
    if (hover) this.lights.add(at.x + hover.x * CELL, at.y + hover.y * CELL, 15, 62, CURSOR, 1.5);
    const wish = asked.find((a) => a.alpha < 1);
    this.trial(wish, wish ? { x: this.cam.x + (wish.x / game.dpr - w / 2) / this.zoom, y: this.cam.y + (wish.y / game.dpr - h / 2) / this.zoom } : null);
    this.lights.commit(this.clock);
  }

  /** The module under the cursor, before it's bought. */
  private trial(wish: Asked | undefined, at: Vec | null): void {
    if (!wish || !at) {
      if (this.ghost) show.meshes.drop(this.ghost.mesh, this.clock);
      this.ghost = null;
      return;
    }
    if (!this.ghost || !this.ghost.mesh.key.endsWith(layoutKey(wish.cells))) {
      if (this.ghost) show.meshes.drop(this.ghost.mesh, this.clock);
      this.ghost = new HullView(show.meshes.take(wish.cells, false), 0, SHIP);
    }
    this.ghost.fade = 0.38 + 0.14 * Math.sin(this.clock * 5);
    this.ghost.place(at, 0, 1);
    this.hulls.push(this.ghost);
  }

  private lamp(at: Vec, power = 1): void {
    this.lights.add(at.x, at.y, 30, 190, LAMP, power * (1.05 + 0.03 * Math.sin(this.clock * 11 + at.x)));
  }

  /** Two gantries along the ship, with clamps and lamps, open at the bow and the stern. */
  private slipway(on: boolean, v: { x0: number; x1: number; y0: number; y1: number }, at: Vec): void {
    const key = on ? `${v.x0} ${v.x1} ${v.y0} ${v.y1}` : '';
    if (this.slip && this.slip.key !== key) {
      show.meshes.remove(this.slip.mesh);
      this.slip = null;
    }
    if (!on) return;
    if (!this.slip) {
      const p = new Parts(), lamps: Vec[] = [], x0 = (v.x0 - 0.5) * CELL, x1 = (v.x1 + 0.5) * CELL, n = Math.round((x1 - x0) / 40), each = (x1 - x0) / n;
      for (const side of [-1, 1]) {
        const y = side < 0 ? (v.y0 - 0.5) * CELL - 13 : (v.y1 + 0.5) * CELL + 13, inward = (-side * Math.PI) / 2;
        for (let i = 0; i < n; i++) p.put('truss', x0 + i * each, y, 0, { stretch: each / 40 });
        for (let i = 0; i < n; i++) if (i % 2 === 0) p.put('clamp', x0 + (i + 0.5) * each, y - side * 1.5, inward, { shadow: 1.5 });
        p.put('crates', x0 + each * 1.5, y + side * 11, 0.1 * side, { scale: 0.8 });
        p.put('tank', x1 - each * 1.5, y + side * 11, 0, { scale: 0.7 });
        for (const [x, turn] of [[x0, 0], [x1, Math.PI]]) {
          p.put('foot', x, y, 0, { scale: 1.1, shadow: 1.5 });
          const a = inward + (turn ? 1 : -1) * side * -0.6;
          p.put('lantern', x + Math.cos(a) * 7, y + Math.sin(a) * 7, a, { light: WARM });
          p.lamp(x + Math.cos(a) * 8.4, y + Math.sin(a) * 8.4, WARM, x, 16);
          lamps.push({ x: x + Math.cos(a) * 14, y: y + Math.sin(a) * 14 });
        }
        for (let i = 1; i < n; i += 2) p.lamp(x0 + i * each, y, AMBER, i * 1.3 + side, 8);
      }
      const mesh = show.meshes.add(p.mesh(`slip ${key}`)!);
      this.slip = { mesh, view: new HullView(mesh, KIT + STYLES.indexOf('guild'), STRUCTURE), lamps, key };
    }
    this.slip.view.place(at, 0, 1);
    this.hulls.unshift(this.slip.view);
    for (const l of this.slip.lamps) this.lamp({ x: at.x + l.x, y: at.y + l.y });
  }

  /** The layout changed: shows what was fitted, taken off or refitted since. */
  private fitted(view: HullView, ship: Ship, world: (c: Vec) => Vec): void {
    const old = view.mesh, mesh = show.meshes.take(ship.design);
    view.refit(mesh);
    for (const c of mesh.cells) {
      const was = old.index.get(spot(c.x, c.y));
      if (was === undefined) this.weld(world(c));
      else if ((old.cells[was].mk ?? 1) !== (c.mk ?? 1)) this.raise(world(c), c);
    }
    for (const c of old.cells) if (!mesh.index.has(spot(c.x, c.y))) this.strip(world(c));
    show.meshes.drop(old, this.clock);
  }

  private weld(at: Vec): void {
    const t = this.clock;
    this.flares.add(t, at, STILL, STILL, 0, 0.2, ARC, 1, 40, GLOW);
    this.lights.flash(t, at, STILL, 16, 170, ARC, 5.5, 0.3);
    this.lights.flash(t, at, STILL, 9, 46, HOT, 2.6, 1.6);
    this.puffs.add(t, at, STILL, { x: 26, y: 0 }, Math.PI, 1.3, SOOT, 0.4, 9, SMOKE, 5);
    // Round the seams, one corner after the other.
    [[-9, -9], [9, -9], [9, 9], [-9, 9]].forEach(([x, y], i) => {
      this.later.push({ at: t + i * 0.085, what: () => this.arc({ x: at.x + x, y: at.y + y }, { x: x * 16, y: y * 16 }) });
    });
  }

  private arc(at: Vec, out: Vec): void {
    const t = this.clock;
    this.sparks.add(t, at, STILL, out, 0.9, 0.65, EMBER, 1, 0.95, 0, 9);
    this.flares.add(t, at, STILL, STILL, 0, 0.13, ARC, 1, 13, GLOW);
    this.lights.flash(t, at, STILL, 9, 80, ARC, 3, 0.14);
  }

  private strip(at: Vec): void {
    const t = this.clock;
    this.chips.add(t, at, STILL, { x: 105, y: 0 }, Math.PI, 1.7, STEEL, 0.4, 3.4, PLATE, 8);
    this.sparks.add(t, at, STILL, { x: 150, y: 0 }, Math.PI, 0.5, EMBER, 1, 0.9, 0, 10);
    this.puffs.add(t, at, STILL, { x: 34, y: 0 }, Math.PI, 1.2, SOOT, 0.5, 11, DUST, 5);
    this.lights.flash(t, at, STILL, 12, 90, EMBER, 1.8, 0.22);
  }

  /** A refit: the module lights up in the colour of its new level. */
  private raise(at: Vec, c: ModuleCell): void {
    const t = this.clock, color = (c.mk ?? 1) > 2 ? GOLD : GAIN;
    this.weld(at);
    this.flares.add(t, at, STILL, STILL, 0, 0.55, color, 0.9, 52, RING);
    this.lights.flash(t, at, STILL, 18, 130, color, 3.2, 0.9);
  }
}

export const yard = new Yard();
