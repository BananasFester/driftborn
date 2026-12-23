import type { Vec } from '../core/vec';
import type { Station } from '../game/entities';
import type { HullMesh } from './hulls';
import type { Picture } from './picture';
import { buildStation, type Glow, type Tier } from './stations';
import { HULK, HullView, KIT, STRUCTURE, STYLES, WRECK, type Meshes } from './views';

interface Level {
  tier: Tier;
  below: HullView | null;
  above: HullView | null;
  pods: HullView[];
}

/** A station as it's drawn. Its meshes are made when it first comes into view. */
export class StationView {
  /** The frame it was last on screen. */
  seen = 0;
  private readonly levels: Level[];

  constructor(st: Station, private readonly meshes: Meshes) {
    const { style, tiers } = buildStation(st), look = KIT + STYLES.indexOf(style);
    const view = (m: HullMesh | null, layer: number): HullView | null => (m ? new HullView(meshes.add(m), look, layer) : null);
    this.levels = tiers.map((tier) => ({
      tier, below: view(tier.below, STRUCTURE), above: view(tier.above, HULK),
      pods: tier.pods.map((p) => {
        const dead = p.style === 'derelict', v = new HullView(meshes.take(p.layout, false), STYLES.indexOf(p.style) + (dead ? WRECK : 0), HULK);
        if (dead) for (let o = 0; o < v.cells.length; o += 4) v.cells[o] = 0.4 + Math.random() * 0.6;
        return v;
      }),
    }));
  }

  draw(into: Picture, pos: Vec, angle: number): void {
    const stand = (v: HullView, at: Vec, a: number, scale: number): void => {
      v.place(at, a, scale);
      into.hulls.push(v);
    };
    for (const { tier, below, above, pods } of this.levels) {
      const a = angle * tier.spin, c = Math.cos(a), n = Math.sin(a);
      const world = (p: Vec): Vec => ({ x: pos.x + p.x * c - p.y * n, y: pos.y + p.x * n + p.y * c });
      if (below) stand(below, pos, a, 1);
      if (tier.stone) into.stones.push({ cell: tier.stone.cell, pos, angle: a + tier.stone.turn, radius: tier.stone.radius });
      pods.forEach((p, i) => stand(p, world(tier.pods[i].at), a + tier.pods[i].turn, tier.pods[i].scale));
      if (above) stand(above, pos, a, 1);
      for (const g of tier.glows) glow(into, g, world(g.at));
    }
  }

  drop(now: number): void {
    for (const l of this.levels) {
      for (const v of [l.below, l.above]) if (v) this.meshes.remove(v.mesh);
      for (const p of l.pods) this.meshes.drop(p.mesh, now);
    }
  }
}

/** The light a lamp throws, blinking in step with it (hull.gdshaderinc). */
export function glow(into: Picture, g: Glow, at: Vec): void {
  const t = into.clock;
  const on = g.phase < 0 ? 0.92 + 0.08 * Math.sin(t * 7 + at.x) : Math.max(0, Math.min(1, (Math.sin(t * 2.4 + g.phase) - 0.9) / 0.1));
  into.lights.add(at.x, at.y, g.z, g.reach, g.color, g.power * on);
}
