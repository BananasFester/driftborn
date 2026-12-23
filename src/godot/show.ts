import { fromAngle, type Vec } from '../core/vec';
import type { Particle, Pickup, PickupKind, Projectile, Rock, Scar, Station } from '../game/entities';
import type { Game } from '../game/game';
import { isWeapon, rarityColor } from '../game/modules';
import type { PlacedModule, Ship } from '../game/ship';
import { RESOURCE_INFO } from '../game/types';
import { SITE_INFO, type Site } from '../game/universe';
import { PALETTES, type ArtStyle } from '../render/shipArt';
import { BLAST, BOLT, Bursts, DUST, FIRE, GLASS, GLOW, MUZZLE, PLATE, RING, SHELL, SLUG, SMOKE, STONE } from './bursts';
import { rgb, type Rgb } from './colors';
import { Lights, type Box, type Flash } from './lights';
import { layoutKey, type HullMesh } from './hulls';
import { wreckLayout } from './rocks';
import { buildBeacon, buildStation, type Glow, type Tier } from './stations';
import { HULK, HullView, KIT, Meshes, SHIP, STRUCTURE, STYLES, WRECK } from './views';

/**
 * Turns what happens in the game into light, fire, debris and shake. It only watches: the rules run as they do in
 * the live game, and once a frame this compares the world with what it drew last. What can't be seen that way (what
 * hit whom, and where) comes from the stand-ins under swaps/ and from `Live.damageShip`.
 */

const HOT: Rgb = [1, 0.62, 0.26], EMBER: Rgb = [1, 0.7, 0.36], SOOT: Rgb = [0.25, 0.24, 0.235], GREY: Rgb = [0.55, 0.49, 0.43];
const STEEL: Rgb = [0.5, 0.53, 0.58], STONES: Rgb = [0.46, 0.39, 0.33], ICE: Rgb = [0.56, 0.94, 1], VOID: Rgb = [0.77, 0.55, 1];
const PALE: Rgb = [0.8, 0.88, 1], SHIELD: Rgb = [0.5, 0.85, 1], ASH: Rgb = [0.5, 0.47, 0.44];
/** Pickup shapes (pickup.gdshader). */
const KINDS: Record<PickupKind, number> = { scrap: 0, ore: 1, crystal: 2, credits: 3, voidglass: 4, blueprint: 5 };
export const MISSILE = 6;
export const MOST_CUTS = 24;

const STILL: Vec = { x: 0, y: 0 };
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const by = (v: Vec, k: number): Vec => ({ x: v.x * k, y: v.y * k });
const plus = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const unit = (x: number, y: number): Vec => {
  const l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
};
/** A direction part of the way from one to another. */
const between = (a: Vec, b: Vec, t: number): Vec => unit(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);

/** A round in flight, and what was lit for it. */
interface Round {
  slot: number;
  born: number;
  glow: Flash | null;
  seen: number;
  /** Missiles: when the next puff of exhaust is due. */
  puff: number;
  streak: Streak | null;
}

/** A line of light that stays for a moment: a rail slug's path, or lightning. */
export interface Streak {
  from: Vec;
  to: Vec;
  color: Rgb;
  width: number;
  born: number;
  life: number;
  /** Straight (0) or forked like lightning (1). */
  forked: number;
}

/** A piece of a rock that broke up. */
export interface Shard {
  rock: Rock;
  pos: Vec;
  vel: Vec;
  angle: number;
  spin: number;
  radius: number;
  at: number;
  half: number;
  size: number;
  born: number;
}

export interface Ripple {
  view: HullView;
  dir: Vec;
  born: number;
  strength: number;
}

export interface Loose {
  kind: number;
  seed: number;
  size: number;
  color: Rgb;
  pos: Vec;
  spin: number;
}

/** A rock that isn't one of the game's: the middle of a station. */
export interface Stone {
  cell: number;
  pos: Vec;
  angle: number;
  radius: number;
}

/** A place drawn by site.gdshader: a gravity well (0), an ion storm (1), a beacon's song (2). */
export interface Haze {
  kind: number;
  pos: Vec;
  radius: number;
  seed: number;
  color: Rgb;
}

interface Standing {
  tiers: { tier: Tier; below: HullView | null; above: HullView | null; pods: HullView[] }[];
  seen: number;
}

export interface Wave {
  at: Vec;
  born: number;
  reach: number;
  push: number;
  life: number;
}

export class Show {
  /** The effects' own clock. It stands still while the game does, and never goes back. */
  now = 1;
  /** Counts frames. */
  tick = 0;
  /** What's drawn from the page this frame: the camera with its shake, and the size of the view. */
  cam: Vec = { x: 0, y: 0 };
  zoom = 1;
  readonly under = new Bursts(64);
  readonly puffs = new Bursts(96);
  readonly sparks = new Bursts(96);
  readonly chips = new Bursts(64);
  readonly flares = new Bursts(144);
  readonly bolts = new Bursts(224);
  readonly trails = new Bursts(256);
  readonly lights = new Lights();
  readonly meshes = new Meshes();

  /** On screen this frame, bottom first. */
  hulls: HullView[] = [];
  rocks: Rock[] = [];
  stones: Stone[] = [];
  hazes: Haze[] = [];
  shards: Shard[] = [];
  loose: Loose[] = [];
  darts: Loose[] = [];
  beams: { from: Vec; to: Vec; color: Rgb; width: number; power: number; mining: number }[] = [];
  streaks: Streak[] = [];
  ripples: Ripple[] = [];
  waves: Wave[] = [];

  trauma = 0;
  jolt = 0;
  /** Seconds of slowed time left after something big. */
  freeze = 0;
  kick: Vec = { x: 0, y: 0 };
  /** Above 0: explosions and smoke the rules ask for are part of something this draws its own way. */
  quiet = 0;

  private readonly rounds = new Map<Projectile, Round>();
  private readonly views = new Map<Ship | Rock, HullView>();
  /** What has come apart and is drifting off. */
  private broken: HullView[] = [];
  private later: { at: number; what: () => void }[] = [];
  private readonly loot = new Map<Pickup, number>();
  private readonly standing = new Map<string, Standing>();
  private beacon: { stone: HullView; ring: HullView } | null = null;
  /** When each cut was made, counted without the clock's turnovers (see `rewind`). */
  private readonly cutAt = new WeakMap<Scar, number>();
  private epoch = 0;
  private contact: { at: Vec; tick: number } | null = null;
  private blast = -1;
  private flashed = new Map<PlacedModule, number>();
  private calm = 0;
  private game: Game | null = null;

  /** Everything on screen goes: a new game, or another save. */
  clear(): void {
    for (const b of this.all()) b.clear();
    this.lights.clear();
    this.rounds.clear();
    for (const v of this.views.values()) this.meshes.drop(v.mesh, this.now);
    for (const v of this.broken) this.meshes.drop(v.mesh, this.now);
    this.views.clear();
    this.broken = [];
    this.later = [];
    this.loot.clear();
    this.flashed.clear();
    this.shards = [];
    this.streaks = [];
    this.ripples = [];
    this.waves = [];
    this.trauma = this.jolt = this.freeze = 0;
    this.contact = null;
  }

  all(): Bursts[] {
    return [this.under, this.puffs, this.sparks, this.chips, this.flares, this.bolts, this.trails];
  }

  seen(margin = 0): Box {
    const c = this.game!.camera, w = c.w / 2 / this.zoom + margin, h = c.h / 2 / this.zoom + margin;
    return { x0: this.cam.x - w, y0: this.cam.y - h, x1: this.cam.x + w, y1: this.cam.y + h };
  }

  /** Too far off screen to be worth an effect. */
  private far(at: Vec, margin = 260): boolean {
    if (!this.game) return true;
    const c = this.game.camera;
    return Math.abs(at.x - this.cam.x) > c.w / 2 / this.zoom + margin || Math.abs(at.y - this.cam.y) > c.h / 2 / this.zoom + margin;
  }

  shake(at: Vec, amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount * clamp(1.4 - Math.hypot(at.x - this.cam.x, at.y - this.cam.y) / 900, 0, 1));
  }

  private after(wait: number, what: () => void): void {
    this.later.push({ at: this.now + wait, what });
  }

  /** Shaders count in single precision: after an hour or so, everything that remembers a time is set back. */
  private rewind(by: number): void {
    this.epoch += by;
    this.now -= by;
    this.calm -= by;
    for (const b of this.all()) b.rewind(by);
    this.lights.rewind(by);
    for (const l of this.later) l.at -= by;
    for (const r of this.rounds.values()) {
      r.born -= by;
      r.puff -= by;
    }
    for (const list of [this.streaks, this.ripples, this.waves, this.shards]) for (const x of list) x.born -= by;
    for (const v of [...this.views.values(), ...this.broken]) {
      v.smokeAt -= by;
      if (v.brokeAt >= 0) v.brokeAt -= by;
    }
  }

  // -------------------------------------------------------------------------------------------- each frame

  frame(game: Game, dt: number): void {
    this.game = game;
    this.tick++;
    const running = !game.started || !game.paused;
    const step = running ? dt : 0;
    this.now += step;
    if (this.now > 4096) this.rewind(4000);
    const now = this.now;
    if (this.later.length) {
      const due = this.later.filter((l) => l.at <= now);
      this.later = this.later.filter((l) => l.at > now);
      for (const l of due) l.what();
    }
    this.look(game, step);
    this.lights.begin(this.seen(40));
    this.hulls = [];
    this.stones = [];
    this.hazes = [];
    this.beams = [];
    this.darts = [];
    if (game.started) {
      const box = this.seen(180);
      this.stations(game, box);
      this.sites(game, box);
      this.boulders(game, box, step);
      this.ships(game, box, step);
      this.shots(game);
      this.burning(game, step);
      this.pickups(game, box);
    } else {
      this.rocks = [];
      this.loose = [];
    }
    this.wreckage(step);
    for (const s of this.streaks) {
      const left = 1 - (now - s.born) / s.life;
      if (left > 0) this.lights.add((s.from.x + s.to.x) / 2, (s.from.y + s.to.y) / 2, 14, Math.min(260, 60 + Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y) * 0.5), s.color, 1.6 * left * left);
    }
    this.streaks = this.streaks.filter((s) => now - s.born < s.life);
    this.ripples = this.ripples.filter((r) => now - r.born < 0.9 && r.view.brokeAt < 0);
    this.waves = this.waves.filter((w) => now - w.born < w.life);
    this.lights.commit(now);
    this.trauma = Math.max(0, this.trauma - step * 1.5);
    this.jolt = Math.max(0, this.jolt - step * 3);
    this.freeze = Math.max(0, this.freeze - dt);
    this.kick = by(this.kick, Math.exp(-11 * step));
    this.contact = null;
  }

  /** The camera, with the shake and shoves that only the picture gets. */
  private look(game: Game, step: number): void {
    const c = game.camera, t = this.now * 31, amp = step > 0 ? this.trauma * this.trauma * 15 : 0;
    this.zoom = c.zoom;
    this.cam = {
      x: c.pos.x + this.kick.x + (Math.sin(t * 1.3) + Math.sin(t * 2.17 + 1)) * 0.5 * amp,
      y: c.pos.y + this.kick.y + (Math.sin(t * 1.7 + 2) + Math.sin(t * 2.63)) * 0.5 * amp,
    };
  }

  // -------------------------------------------------------------------------------------------- rocks and wrecks

  private boulders(game: Game, box: Box, step: number): void {
    const now = this.now;
    this.rocks = [];
    for (const r of game.rocks) {
      const reach = r.baseRadius * 1.3;
      if (r.pos.x < box.x0 - reach || r.pos.x > box.x1 + reach || r.pos.y < box.y0 - reach || r.pos.y > box.y1 + reach) continue;
      if (r.kind !== 'wreck') {
        this.rocks.push(r);
        if (r.kind === 'crystal') {
          const c: Rgb = r.exotic ? [0.62, 0.36, 1] : [0.35, 0.85, 1];
          this.lights.add(r.pos.x, r.pos.y, 30, r.radius * 3.4, c, 0.75 + 0.1 * Math.sin(now * 1.3 + r.baseRadius));
        }
        continue;
      }
      let v = this.views.get(r);
      if (!v) {
        v = new HullView(this.meshes.take(wreckLayout(r), false), STYLES.indexOf(r.infested ? 'rust' : 'derelict') + WRECK, HULK, null, r);
        for (let o = 0; o < v.cells.length; o += 4) {
          v.cells[o] = rand(0.35, 1);
          v.cells[o + 2] = rand(-3, 3);
        }
        this.views.set(r, v);
      }
      v.seen = this.tick;
      v.place(r.pos, r.angle, r.radius / r.baseRadius);
      v.step(step, game.time);
      this.hulls.push(v);
      if (r.infested) {
        // The Rust glows in the seams.
        for (let i = 0; i < 3; i++) {
          const a = i * 2.1 + r.id, d = r.radius * 0.5;
          this.lights.add(r.pos.x + Math.cos(a) * d, r.pos.y + Math.sin(a) * d, 26, r.radius * 1.1, [0.55, 0.85, 0.2], 0.5 + 0.25 * Math.sin(now * 0.9 + i * 2));
        }
      }
    }
    for (const s of this.shards) {
      s.pos = plus(s.pos, by(s.vel, step));
      s.angle += s.spin * step;
    }
    this.shards = this.shards.filter((s) => now - s.born < 2.6);
  }

  /** The newest cuts in a rock, oldest first. Older ones have long been swallowed by those around them. */
  cutsOf(rock: Rock): Scar[] {
    return rock.scars.length > MOST_CUTS ? rock.scars.slice(-MOST_CUTS) : rock.scars;
  }

  cutTime(s: Scar): number {
    return (this.cutAt.get(s) ?? -999) - this.epoch;
  }

  /** A mining laser took a bite (called where the live game carves the rock's sprite). */
  cut(rock: Rock, s: Scar): void {
    this.cutAt.set(s, this.now + this.epoch);
    const k = rock.radius / rock.baseRadius, c = Math.cos(rock.angle), n = Math.sin(rock.angle);
    const at = { x: rock.pos.x + (s.x * c - s.y * n) * k, y: rock.pos.y + (s.x * n + s.y * c) * k };
    if (this.far(at)) return;
    const out = unit(at.x - rock.pos.x, at.y - rock.pos.y);
    const [color, kind] = this.matter(rock);
    this.chips.add(this.now, at, rock.vel, by(out, 75), 0.8, 2.2, color, 0.7, 2.6 + s.r * 0.2, kind, 6);
    this.puffs.add(this.now, at, rock.vel, by(out, 30), 1, 1.7, GREY, 0.55, 8 + s.r * 0.45, DUST, 4);
  }

  /** A mined-out rock comes apart. */
  crumble(rock: Rock): void {
    const now = this.now;
    if (this.far(rock.pos)) return;
    const [color, kind] = this.matter(rock);
    const v = this.views.get(rock);
    if (v) {
      this.views.delete(rock);
      v.breakUp(now, rock.vel, rock.spin);
      this.broken.push(v);
      this.sparks.add(now, rock.pos, rock.vel, { x: 230, y: 0 }, Math.PI, 0.6, EMBER, 1, 1.1, 0, 14);
    } else {
      const n = 5, turn = Math.random() * 6.28;
      for (let i = 0; i < n; i++) {
        let a = turn + ((i + rand(-0.2, 0.2)) * Math.PI * 2) / n;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        this.shards.push({
          rock, pos: { ...rock.pos }, vel: plus(rock.vel, fromAngle(a + rock.angle, rand(20, 55))), angle: rock.angle, spin: rand(-0.9, 0.9),
          radius: rock.radius, at: a, half: (Math.PI / n) * rand(0.85, 1.1), size: Math.max(1, rock.baseRadius / 26), born: now,
        });
      }
    }
    this.puffs.add(now, rock.pos, rock.vel, { x: rock.radius * 1.3, y: 0 }, Math.PI, 2.8, GREY, 0.6, rock.radius * 0.75, DUST, 8);
    for (let i = 0; i < 2; i++) this.chips.add(now, rock.pos, rock.vel, { x: rock.radius * (2 + i), y: 0 }, Math.PI, 3, color, 0.5, 5.5 - i * 1.5, kind, 8);
    this.shake(rock.pos, 0.2);
  }

  /** What flies off a rock: its colour, and what the pieces are made of. */
  private matter(rock: Rock): [Rgb, number] {
    return rock.kind === 'wreck' ? [STEEL, PLATE] : rock.kind === 'crystal' ? [rock.exotic ? VOID : ICE, GLASS] : [STONES, STONE];
  }

  // -------------------------------------------------------------------------------------------- stations and sites

  private stations(game: Game, box: Box): void {
    for (const st of game.stations) {
      const reach = st.radius * 1.75;
      if (st.hulk || st.pos.x < box.x0 - reach || st.pos.x > box.x1 + reach || st.pos.y < box.y0 - reach || st.pos.y > box.y1 + reach) continue;
      let v = this.standing.get(st.id);
      if (!v) this.standing.set(st.id, (v = this.raise(st)));
      v.seen = this.tick;
      for (const { tier, below, above, pods } of v.tiers) {
        const a = st.angle * tier.spin, c = Math.cos(a), n = Math.sin(a);
        const world = (p: Vec): Vec => ({ x: st.pos.x + p.x * c - p.y * n, y: st.pos.y + p.x * n + p.y * c });
        if (below) this.stand(below, st.pos, a, 1);
        if (tier.stone) this.stones.push({ cell: tier.stone.cell, pos: st.pos, angle: a + tier.stone.turn, radius: tier.stone.radius });
        pods.forEach((p, i) => this.stand(p, world(tier.pods[i].at), a + tier.pods[i].turn, tier.pods[i].scale));
        if (above) this.stand(above, st.pos, a, 1);
        for (const g of tier.glows) this.glowOf(g, world(g.at));
      }
    }
    for (const [id, v] of this.standing) {
      if (this.tick - v.seen < 900) continue;
      this.standing.delete(id);
      for (const t of v.tiers) {
        for (const k of [t.below, t.above]) if (k) this.meshes.remove(k.mesh);
        for (const p of t.pods) this.meshes.drop(p.mesh, this.now);
      }
    }
  }

  private stand(v: HullView, at: Vec, angle: number, scale: number): void {
    v.place(at, angle, scale);
    this.hulls.push(v);
  }

  private glowOf(g: Glow, at: Vec): void {
    const on = g.phase < 0 ? 0.92 + 0.08 * Math.sin(this.now * 7 + at.x) : clamp((Math.sin(this.now * 2.4 + g.phase) - 0.9) / 0.1, 0, 1);
    this.lights.add(at.x, at.y, g.z, g.reach, g.color, g.power * on);
  }

  /** Builds what a station is drawn with, the first time it comes into view. */
  private raise(st: Station): Standing {
    const { style, tiers } = buildStation(st), look = KIT + STYLES.indexOf(style);
    const view = (m: HullMesh | null, layer: number): HullView | null => (m ? new HullView(this.meshes.add(m), look, layer) : null);
    return {
      seen: this.tick,
      tiers: tiers.map((tier) => ({
        tier, below: view(tier.below, STRUCTURE), above: view(tier.above, HULK),
        pods: tier.pods.map((p) => {
          const dead = p.style === 'derelict', v = new HullView(this.meshes.take(p.layout, false), STYLES.indexOf(p.style) + (dead ? WRECK : 0), HULK);
          if (dead) for (let o = 0; o < v.cells.length; o += 4) v.cells[o] = rand(0.4, 1);
          return v;
        }),
      })),
    };
  }

  private sites(game: Game, box: Box): void {
    const now = this.now;
    for (const s of game.explore.active) {
      const reach = s.kind === 'beacon' ? 440 : s.radius;
      if (s.pos.x < box.x0 - reach || s.pos.x > box.x1 + reach || s.pos.y < box.y0 - reach || s.pos.y > box.y1 + reach) continue;
      const { x, y } = s.pos, seed = (Math.abs(x * 0.0137 + y * 0.0071) % 1) * 0.9;
      if (s.kind === 'well') {
        this.hazes.push({ kind: 0, pos: s.pos, radius: reach, seed, color: [1, 1, 1] });
        for (let i = 0; i < 3; i++) {
          const a = now * 0.6 + i * 2.1;
          this.lights.add(x + Math.cos(a) * 95, y + Math.sin(a) * 95, 30, 420, [0.72, 0.45, 1], 0.9);
        }
      } else if (s.kind === 'storm') {
        this.hazes.push({ kind: 1, pos: s.pos, radius: reach, seed, color: [1, 1, 1] });
      } else if (s.kind === 'beacon') this.sing(s, game.explore.state(s.id) === 'known');
    }
  }

  private sing(s: Site, known: boolean): void {
    if (!this.beacon) {
      const { stone, ring } = buildBeacon(), look = KIT + STYLES.indexOf('cartographers');
      this.beacon = { stone: new HullView(this.meshes.add(stone), look, HULK), ring: new HullView(this.meshes.add(ring), look, HULK) };
    }
    const color = rgb(SITE_INFO.beacon.color), beat = 0.7 + 0.3 * Math.sin(this.now * 2);
    this.hazes.push({ kind: 2, pos: s.pos, radius: 440, seed: known ? 1 : 0, color });
    this.stand(this.beacon.ring, s.pos, this.now * 0.15, 1);
    this.stand(this.beacon.stone, s.pos, 0, 1);
    this.lights.add(s.pos.x, s.pos.y - 8, 26, 260, color, 1.7 * beat);
  }

  /** The nearest gravity well on screen: light bends around it (screen.gdshader). */
  get lens(): Haze | null {
    return this.hazes.find((h) => h.kind === 0) ?? null;
  }

  // -------------------------------------------------------------------------------------------- ships

  viewOf(s: Ship): HullView | undefined {
    return this.views.get(s);
  }

  private ships(game: Game, box: Box, step: number): void {
    for (const layer of [STRUCTURE, SHIP]) {
      for (const s of game.ships) {
        if (s.dead || (layer === STRUCTURE) !== s.anchored) continue;
        const reach = s.stats.radius + 30;
        if (s.pos.x < box.x0 - reach || s.pos.x > box.x1 + reach || s.pos.y < box.y0 - reach || s.pos.y > box.y1 + reach) continue;
        let v = this.views.get(s);
        if (!v) {
          v = new HullView(this.meshes.take(s.design), STYLES.indexOf(s.faction), layer, s);
          this.views.set(s, v);
        }
        if (v.changed() && v.mesh.key !== layoutKey(s.design)) {
          const mesh = this.meshes.take(s.design);
          this.meshes.drop(v.mesh, this.now);
          v.refit(mesh);
        }
        v.seen = this.tick;
        v.place(s.pos, s.angle, 1);
        v.step(step, game.time);
        this.hulls.push(v);
        this.run(v, s, step);
      }
    }
    // Views of ships that have left, or been out of sight for a while.
    for (const [who, v] of this.views) {
      if (this.tick - v.seen < 600 && !who.dead) continue;
      this.views.delete(who);
      this.meshes.drop(v.mesh, this.now);
    }
  }

  /** Engines and wounds. */
  private run(v: HullView, s: Ship, step: number): void {
    const now = this.now, style: ArtStyle = s.faction, engine = rgb(PALETTES[style].engine);
    const world = (p: Vec): Vec => {
      const c = Math.cos(s.angle), n = Math.sin(s.angle);
      return { x: s.pos.x + p.x * c - p.y * n, y: s.pos.y + p.x * n + p.y * c };
    };
    const nozzles = v.mesh.nozzles;
    if (nozzles.length) {
      let x = 0, y = 0;
      for (const n of nozzles) {
        x += n.x;
        y += n.y;
      }
      const at = world({ x: x / nozzles.length - 10 - 8 * v.power, y: y / nozzles.length });
      this.lights.add(at.x, at.y, 9, 70 + 85 * v.power, engine, 0.5 + 2.6 * v.power);
      if (v.power > 0.4 && Math.random() < step * 26 * v.power) {
        this.sparks.add(now, world(nozzles[Math.floor(Math.random() * nozzles.length)]), by(s.vel, 0.6), fromAngle(s.angle + Math.PI, 190), 0.22, 0.45, engine, 1, 0.7, 0, 2);
      }
    }
    if (now <= v.smokeAt || step <= 0) return;
    const lost = s.offline.length;
    // The live game's battered ships smoke before anything fails; so do these.
    const frac = s.hull / Math.max(1, s.stats.maxHull);
    const worst = lost ? s.offline[Math.floor(Math.random() * lost)] : frac < 0.45 && s.modules.length ? s.modules[Math.floor(Math.random() * s.modules.length)] : null;
    if (!worst) {
      v.smokeAt = now + 0.3;
      return;
    }
    v.smokeAt = now + rand(0.1, 0.22) / (lost ? Math.min(3, Math.sqrt(lost)) : 0.5);
    const at = world({ x: worst.x * 20 + rand(-6, 6), y: worst.y * 20 + rand(-6, 6) });
    this.puffs.add(now, at, by(s.vel, 0.55), { x: 16, y: 0 }, Math.PI, 1.7, SOOT, 0.55, 8.5, SMOKE, 2);
    if (Math.random() < 0.22) {
      this.sparks.add(now, at, s.vel, { x: 110, y: 0 }, Math.PI, 0.5, EMBER, 1, 0.8, 0, 5);
      this.lights.flash(now, at, s.vel, 8, 46, HOT, 1.3, 0.13);
    }
  }

  /** What's left of ships (and wrecks), drifting apart. */
  private wreckage(step: number): void {
    this.broken = this.broken.filter((v) => {
      if (this.now - v.brokeAt > 4.6) {
        this.meshes.drop(v.mesh, this.now);
        return false;
      }
      v.place(plus(v.pos, by(v.vel, step)), v.angle + v.spin * step, v.scale);
      v.step(step, 0);
      if (!this.far(v.pos, 300)) this.hulls.push(v);
      return true;
    });
  }

  // -------------------------------------------------------------------------------------------- rounds

  private shots(game: Game): void {
    for (const p of game.projectiles) {
      let r = this.rounds.get(p);
      if (!r) this.rounds.set(p, (r = this.shot(game, p)));
      r.seen = this.tick;
      if (r.streak) r.streak.to = { ...p.pos };
      if (p.kind === 'missile') this.fly(p, r);
    }
    for (const [p, r] of this.rounds) {
      if (r.seen === this.tick) continue;
      this.rounds.delete(p);
      if (r.slot >= 0) this.bolts.stop(r.slot, r.born);
      if (r.glow) r.glow.life = 0;
      if (r.streak) {
        r.streak.to = { ...p.pos };
        r.streak.born = this.now;
      }
    }
    for (const [m, at] of this.flashed) if (this.tick - at > 2) this.flashed.delete(m);
  }

  /** The gun a new round came out of: the one nearest to where it started that has just fired. */
  private gunOf(p: Projectile): PlacedModule | null {
    const s = p.owner;
    if (!s) return null;
    let best: PlacedModule | null = null, near = 1e9;
    for (const m of s.modules) {
      if (!isWeapon(m.type) && !(m.x === 0 && m.y === 0)) continue;
      if (!m.fired || m.fired - m.cooldown > 0.06) continue;
      const at = s.moduleWorldPos(m), d = Math.hypot(at.x - p.pos.x, at.y - p.pos.y);
      if (d < near) {
        near = d;
        best = m;
      }
    }
    return best;
  }

  private shot(game: Game, p: Projectile): Round {
    const now = this.now, color = rgb(p.color), s = p.owner, drift = s?.vel ?? STILL;
    const round: Round = { slot: -1, born: now, glow: null, seen: this.tick, puff: now, streak: null };
    if (this.far(p.pos, 80 + Math.hypot(p.vel.x, p.vel.y) * p.life)) return round;
    const heavy = p.kind === 'rail' || p.damage > 20, dir = unit(p.vel.x - drift.x * 0.5, p.vel.y - drift.y * 0.5);
    const gun = this.gunOf(p), view = s ? this.views.get(s) : undefined;
    const reach = (gun && view?.mesh.muzzle.get(view.numberOf(gun))) ?? 8;
    const from = gun && s ? s.moduleWorldPos(gun) : p.pos;
    const tip = plus(from, by(dir, reach));
    const first = !gun || this.flashed.get(gun) !== this.tick;
    if (gun) this.flashed.set(gun, this.tick);
    if (p.kind === 'missile') {
      if (first) {
        this.puffs.add(now, tip, by(drift, 0.8), by(dir, -70), 0.7, 0.9, ASH, 0.5, 9, SMOKE, 5);
        this.flares.add(now, tip, drift, dir, 0, 0.12, color, 1, 18, MUZZLE);
        this.lights.flash(now, tip, drift, 12, 130, HOT, 2.4, 0.16);
      }
      return round;
    }
    if (p.kind === 'rail') {
      round.slot = this.bolts.add(now, p.pos, STILL, p.vel, 0, p.life, color, 1, p.size, SLUG);
      round.streak = { from: tip, to: { ...p.pos }, color, width: p.size, born: now, life: 0.5, forked: 0 };
      this.streaks.push(round.streak);
    } else {
      const shell = heavy;
      round.slot = this.bolts.add(now, p.pos, STILL, p.vel, 0, p.life, color, p.kind === 'pellet' ? 0.8 : 1, p.size * (shell ? 1.15 : 1), shell ? SHELL : BOLT);
    }
    if (p.kind !== 'pellet' || first) {
      const strong = heavy ? 2 : p.kind === 'pellet' ? 1.4 : 0.85;
      round.glow = this.lights.flash(now, p.pos, p.vel, 7, heavy ? 120 : p.kind === 'pellet' ? 95 : 72, color, strong, p.life, true);
    }
    if (!first) return round;
    const wide = heavy || p.kind === 'pellet';
    this.flares.add(now, tip, drift, dir, 0, wide ? 0.1 : 0.065, color, 1, p.kind === 'rail' ? 30 : wide ? 24 : 12, MUZZLE);
    this.lights.flash(now, tip, drift, 12, wide ? 190 : 105, color, wide ? 4.2 : 1.8, wide ? 0.14 : 0.085);
    if (wide) {
      this.puffs.add(now, tip, by(drift, 0.8), by(dir, 95), 0.5, 0.7, ASH, 0.4, 7.5, SMOKE, 4);
      this.sparks.add(now, tip, drift, by(dir, 420), p.kind === 'pellet' ? 0.5 : 0.28, 0.32, EMBER, 1, 0.9, 0, p.kind === 'pellet' ? 11 : 7);
    }
    if (p.kind === 'rail') {
      // The slug tears the air it doesn't have: a ring at the muzzle.
      this.flares.add(now, tip, drift, STILL, 0, 0.3, color, 0.5, 46, RING);
    }
    if (s === game.player && wide) {
      const hard = p.kind === 'rail' ? 1.8 : 1;
      this.kick = plus(this.kick, by(dir, -5 * hard));
      this.shake(tip, 0.1 * hard);
    }
    return round;
  }

  /** A missile's body, flame and smoke. */
  private fly(p: Projectile, r: Round): void {
    if (this.far(p.pos, 120)) return;
    const back = unit(-p.vel.x, -p.vel.y), k = p.size / 3;
    const tail = plus(p.pos, by(back, 6 * k));
    this.darts.push({ kind: MISSILE, seed: (r.born * 7.7) % 1, size: 7.5 * k, color: rgb(p.color), pos: p.pos, spin: Math.atan2(p.vel.y, p.vel.x) });
    this.lights.add(tail.x, tail.y, 8, 90 * k, HOT, 1.4 + Math.random() * 0.5);
    while (r.puff <= this.now) {
      r.puff += 0.028;
      this.trails.add(this.now, plus(tail, by(p.vel, (r.puff - this.now) * -0.6)), by(p.vel, 0.08), { x: 12, y: 0 }, Math.PI, 0.95, ASH, 0.5, 5.2 * k + 1.5, SMOKE);
    }
  }

  // -------------------------------------------------------------------------------------------- beams

  private burning(game: Game, step: number): void {
    const now = this.now;
    for (const b of game.beams) {
      if (this.far(b.from, 700) && this.far(b.to, 200)) continue;
      const color = rgb(b.color), tracer = b.width < 2;
      this.beams.push({ from: b.from, to: b.to, color, width: b.width, power: b.alpha, mining: 0 });
      this.lights.add(b.from.x, b.from.y, 10, tracer ? 50 : 120, color, (tracer ? 1 : 2.2) * b.alpha);
      if (tracer) continue;
      this.lights.add((b.from.x + b.to.x) / 2, (b.from.y + b.to.y) / 2, 16, 60 + Math.hypot(b.to.x - b.from.x, b.to.y - b.from.y) * 0.4, color, 0.7 * b.alpha);
      if (!b.hit) continue;
      this.lights.add(b.to.x, b.to.y, 11, 60 + b.width * 24, color, (2.4 + Math.random()) * b.alpha);
      if (Math.random() < step * 26) {
        const back = unit(b.from.x - b.to.x, b.from.y - b.to.y);
        this.sparks.add(now, b.to, STILL, by(back, 260), 1.1, 0.45, Math.random() < 0.5 ? EMBER : color, 1, 0.9, 0, 4);
        this.flares.add(now, b.to, STILL, STILL, 0, 0.1, color, 1, b.width * rand(4, 7), GLOW);
      }
      if (Math.random() < step * 9) this.puffs.add(now, b.to, STILL, { x: 24, y: 0 }, Math.PI, 0.9, SOOT, 0.5, 7, SMOKE, 2);
    }
    for (const s of game.ships) if (s.beam && !s.dead) this.mining(game, s, step);
    for (const b of game.explore.bolts) if (b.life > 0.3) this.lightning(b.from, b.to);
  }

  private lit = new Set<string>();

  /** Lightning in an ion storm: a forked line, once for every strike. */
  private lightning(from: Vec, to: Vec): void {
    const key = `${from.x},${to.x}`;
    if (this.lit.has(key)) return;
    this.lit.add(key);
    if (this.lit.size > 20) this.lit.delete(this.lit.values().next().value!);
    const now = this.now, c: Rgb = [1, 0.95, 0.7];
    this.streaks.push({ from: { ...from }, to: { ...to }, color: c, width: 7, born: now, life: 0.42, forked: 1 });
    this.lights.flash(now, to, STILL, 40, 520, c, 6, 0.3);
    this.sparks.add(now, to, STILL, { x: 330, y: 0 }, Math.PI, 0.6, c, 1, 1.1, 0, 14);
    this.flares.add(now, to, STILL, STILL, 0, 0.3, c, 1, 60, GLOW);
    this.shake(to, 0.3);
  }

  /** The mining laser, cutting or just reaching. */
  private mining(game: Game, s: Ship, step: number): void {
    const { from, to, color, hot } = s.beam!, now = this.now;
    if (this.far(from, 500) && this.far(to, 200)) return;
    const laser = rgb(color), dir = unit(to.x - from.x, to.y - from.y), v = this.views.get(s);
    this.beams.push({ from, to, color: laser, width: 3, power: 1, mining: 1 });
    this.lights.add(from.x, from.y, 8, 60, laser, 1.3);
    let rock: Rock | null = null, near = 1e9;
    for (const r of game.rocks) {
      const d = Math.hypot(r.pos.x - to.x, r.pos.y - to.y) - r.radius * 1.3;
      if (d < near) {
        near = d;
        rock = r;
      }
    }
    if (!rock || near > 8 || !v) return;
    this.lights.add(to.x - dir.x * 5, to.y - dir.y * 5, 13, 150, laser, 2.9 * rand(0.7, 1.25));
    const k = (hot ? 1 : 0.4) * (s.isPlayer ? 1 : 0.5) * step, d = v.debt;
    d[0] += 38 * k;
    d[1] += 14 * k;
    d[2] += 6 * k;
    d[3] += 12 * k;
    const out = between(unit(to.x - rock.pos.x, to.y - rock.pos.y), by(dir, -1), 0.45), [stuff, kind] = this.matter(rock);
    if (d[0] >= 4) {
      d[0] -= 4;
      this.sparks.add(now, to, rock.vel, by(out, 270), 1, 0.55, Math.random() < 0.6 ? [1, 0.85, 0.5] : laser, 1, 0.85, 0, 4);
    }
    if (d[1] >= 3) {
      d[1] -= 3;
      this.chips.add(now, to, rock.vel, by(out, 92), 0.95, 1.5, stuff, 0.9, 2.1, kind, 3);
    }
    if (d[2] >= 1) {
      d[2] -= 1;
      this.puffs.add(now, to, rock.vel, by(out, 34), 0.8, 1.35, GREY, 0.42, 8.5, DUST, 2);
    }
    if (d[3] >= 1) {
      d[3] -= 1;
      this.flares.add(now, to, rock.vel, STILL, 0, 0.1, laser, 1, rand(9, 17), GLOW);
    }
  }

  // -------------------------------------------------------------------------------------------- pickups

  private pickups(game: Game, box: Box): void {
    const now = this.now;
    this.loose = [];
    const inside = (p: Vec): boolean => p.x > box.x0 && p.x < box.x1 && p.y > box.y0 && p.y < box.y1;
    for (const p of game.pickups) {
      let seed = this.loot.get(p);
      if (seed === undefined) this.loot.set(p, (seed = Math.random()));
      if (!inside(p.pos) || (p.life < 10 && Math.sin(p.life * 12) < 0)) continue;
      const color = rgb(p.kind === 'blueprint' ? (p.blueprint ? rarityColor(p.blueprint) : '#d39bff') : RESOURCE_INFO[p.kind].color);
      this.loose.push({ kind: KINDS[p.kind], seed, size: (p.kind === 'blueprint' ? 10 : 6.5) * Math.min(1, p.life * 2), color, pos: p.pos, spin: (seed - 0.5) * 3 * now + seed * 6 });
      if (p.kind === 'blueprint') this.lights.add(p.pos.x, p.pos.y, 14, 90, color, 1 + 0.4 * Math.sin(now * 4));
    }
    for (const [p] of this.loot) {
      if (!p.dead && (p.life > 0 || game.pickups.includes(p))) continue;
      this.loot.delete(p);
      if (p.life <= 0) continue;
      const color = rgb(p.kind === 'blueprint' ? '#d39bff' : RESOURCE_INFO[p.kind].color);
      this.flares.add(now, p.pos, game.player.vel, STILL, 0, 0.22, color, 1, p.kind === 'blueprint' ? 40 : 15, GLOW);
    }
    // What's being mined streaks into the hold.
    for (const pt of game.particles) if (pt.kind === 'nugget' && inside(pt.pos)) this.loose.push(this.nugget(pt));
  }

  private nugget(pt: Particle): Loose {
    const kind = (Object.keys(KINDS) as PickupKind[]).find((k) => k !== 'blueprint' && RESOURCE_INFO[k].color === pt.color) ?? 'ore';
    return { kind: KINDS[kind], seed: (pt.rot ?? pt.size) % 1, size: 3.4, color: rgb(pt.color), pos: pt.pos, spin: pt.life * 9 };
  }

  // -------------------------------------------------------------------------------------------- recipes

  boom(at: Vec, drift: Vec, size: number, power: number): void {
    const now = this.now;
    if (this.far(at)) return;
    this.flares.add(now, at, drift, STILL, 0, 0.26, HOT, 1, size * 3.3, BLAST);
    if (size > 14) this.flares.add(now, at, drift, STILL, 0, 0.42, [1, 0.72, 0.5], 0.22, size * 3.4, RING);
    this.puffs.add(now, at, by(drift, 0.5), { x: size * 3, y: 0 }, Math.PI, 0.85, SOOT, 0.95, size * 0.66, FIRE, 8);
    this.puffs.add(now, at, by(drift, 0.4), { x: size * 1.6, y: 0 }, Math.PI, 2.4, SOOT, 0.72, size * 0.75, SMOKE, 6);
    this.sparks.add(now, at, drift, { x: size * 13, y: 0 }, Math.PI, 1, EMBER, 1, 1.2, 0, 16);
    this.lights.flash(now, at, by(drift, 0.5), 34, size * 10, HOT, power, 0.55);
  }

  hitSparks(at: Vec, back: Vec, drift: Vec, color: Rgb, much: number): void {
    const now = this.now;
    if (this.far(at)) return;
    const k = Math.sqrt(much);
    this.sparks.add(now, at, drift, by(back, 330 * k), 0.9, 0.5, color, 1, 1, 0, clamp(Math.floor(7 * much), 3, 16));
    this.flares.add(now, at, drift, STILL, 0, 0.11, color, 1, 17 * k, GLOW);
    this.lights.flash(now, at, drift, 10, 90 * k, color, 2 * much, 0.16);
  }

  /** A round struck a rock or a station. */
  chipped(at: Vec, stone: boolean, small: boolean): void {
    if (!this.game || this.far(at)) return;
    let rock: Rock | null = null, near = 1e9;
    if (stone) {
      for (const r of this.game.rocks) {
        const d = Math.hypot(r.pos.x - at.x, r.pos.y - at.y) - r.radius;
        if (d < near) {
          near = d;
          rock = r;
        }
      }
    }
    const now = this.now, much = small ? 0.5 : 1, drift = rock?.vel ?? STILL;
    const back = rock ? unit(at.x - rock.pos.x, at.y - rock.pos.y) : fromAngle(Math.random() * 6.28);
    const [stuff, kind]: [Rgb, number] = rock ? this.matter(rock) : [STEEL, PLATE];
    this.hitSparks(at, back, drift, kind === GLASS ? stuff : EMBER, much * 0.6);
    if (kind !== PLATE) this.puffs.add(now, at, drift, by(back, 40), 1, 1.3, GREY, 0.6, 7 + much * 2.5, DUST, small ? 1 : 3);
    this.chips.add(now, at, drift, by(back, 95), 1, 1.7, stuff, 0.25, 2.2 + much, kind, small ? 1 : 3);
  }

  /** Where the next hit lands: the rules flash there just before they deal the damage. */
  touch(at: Vec): void {
    this.contact = { at: { ...at }, tick: this.tick };
  }

  /** A missile goes off (its damage follows, spread over the modules around it). */
  burstAt(at: Vec, drift: Vec): void {
    this.blast = this.tick;
    this.boom(at, drift, 15, 4.5);
    this.shake(at, 0.09);
  }

  /** Something was hit (called around the live game's own damage). `power`: what the hit would do unshielded. */
  struck(s: Ship, power: number, from: Ship | null, at: PlacedModule | Vec | undefined, shielded: boolean, down: PlacedModule[]): void {
    const now = this.now, me = s.isPlayer, v = this.views.get(s);
    const near = !this.far(s.pos, s.stats.radius + 60);
    const module = at && 'type' in at ? at : null;
    if (near && v && module) {
      const i = v.numberOf(module), beam = this.game?.beams[this.game.beams.length - 1];
      const much = clamp(power / 11, 0.35, 2.6);
      const ray = !this.contact && this.blast !== this.tick && beam?.hit ? beam : null;
      const where = this.contact?.at ?? (ray ? ray.to : s.moduleWorldPos(module));
      const home = ray ? ray.from : from?.pos ?? where;
      const back = unit(home.x - where.x, home.y - where.y), splash = this.blast === this.tick && !this.contact;
      if (shielded) {
        const out = unit(where.x - s.pos.x, where.y - s.pos.y);
        this.ripple(v, between(out, back, 0.4), Math.min(1.4, 0.65 + much * 0.3) * (ray || splash ? 0.6 : 1));
        if (!ray && !splash) this.hitSparks(plus(where, by(back, 6)), back, s.vel, SHIELD, much * 0.55);
      } else {
        v.heat(i, (splash ? 0.25 : ray ? 0.16 : 0.45) * much);
        if (!ray && !splash) this.hole(where, back, s.vel, much);
      }
      if (me) {
        this.shake(where, (0.05 + 0.1 * much * (shielded ? 0.4 : 1)) * (ray ? 0.35 : 1));
        if (!ray) this.kick = plus(this.kick, by(back, -1.6 * much));
        if (!shielded) this.jolt = Math.min(1, this.jolt + (ray ? 0.06 : 0.25) * much);
      }
    } else if (near && at && !module) this.bump(s, at as Vec, power);
    this.contact = null;
    for (const m of down) if (near && !s.dead) this.partDown(s, m, v);
    if (s.dead) this.destroyed(s);
  }

  /** A round goes into the hull. */
  private hole(at: Vec, back: Vec, drift: Vec, much: number): void {
    const now = this.now, big = much > 1.5;
    this.hitSparks(at, back, drift, EMBER, much);
    if (much < 0.5 && Math.random() < 0.5) return;
    this.chips.add(now, at, by(drift, 0.8), by(back, 120), 1.1, 1.2, STEEL, 0.9, 2.3 + much * 0.5, PLATE, big ? 6 : 2);
    this.puffs.add(now, at, by(drift, 0.7), by(back, 45), 1, 0.75, SOOT, 0.55, 5 + much * 2, SMOKE, big ? 4 : 2);
    if (!big) return;
    this.puffs.add(now, at, by(drift, 0.7), by(back, 60), 1.4, 0.45, SOOT, 0.9, 9, FIRE, 5);
    this.flares.add(now, at, drift, STILL, 0, 0.3, [1, 0.75, 0.5], 0.5, 42, RING);
  }

  private ripple(view: HullView, dir: Vec, strength: number): void {
    const same = this.ripples.filter((r) => r.view === view);
    if (same.length >= 4) this.ripples.splice(this.ripples.indexOf(same[0]), 1);
    this.ripples.push({ view, dir, born: this.now, strength });
  }

  private bump(s: Ship, at: Vec, power: number): void {
    const now = this.now, much = clamp(power / 14, 0.3, 2.2);
    const inside = Math.hypot(at.x - s.pos.x, at.y - s.pos.y) < 1;
    const p = inside ? plus(s.pos, fromAngle(Math.random() * 6.28, s.stats.radius * 0.6)) : at;
    this.sparks.add(now, p, by(s.vel, 0.3), { x: 210 * much, y: 0 }, Math.PI, 0.45, EMBER, 1, 0.9, 0, 8);
    this.chips.add(now, p, STILL, { x: 85 * much, y: 0 }, Math.PI, 1.6, inside ? STEEL : STONES, 0.2, 3, inside ? PLATE : STONE, 5);
    if (!inside) this.puffs.add(now, p, STILL, { x: 55, y: 0 }, Math.PI, 1.3, GREY, 0.6, 9 * much, DUST, 5);
    if (s.isPlayer) this.shake(p, 0.2 * much);
  }

  private partDown(s: Ship, m: PlacedModule, v: HullView | undefined): void {
    const at = s.moduleWorldPos(m);
    this.boom(at, s.vel, 15, 5);
    this.chips.add(this.now, at, s.vel, { x: 170, y: 0 }, Math.PI, 2.3, STEEL, 1, 4.4, PLATE, 8);
    if (v) v.heat(v.numberOf(m), 1.3);
    this.shake(at, s.isPlayer ? 0.34 : 0.16);
    if (s.isPlayer) this.jolt = 1;
  }

  private destroyed(s: Ship): void {
    const now = this.now, v = this.views.get(s), big = s.stats.radius, pos = { ...s.pos }, vel = { ...s.vel };
    if (v) {
      this.views.delete(s);
      if (this.far(pos, big + 200)) this.meshes.drop(v.mesh, now);
      else {
        v.place(pos, s.angle, 1);
        v.breakUp(now, vel, 0);
        this.broken.push(v);
      }
    }
    if (this.far(pos, big + 200)) return;
    this.boom(pos, vel, big * 0.95, 8);
    this.flares.add(now, pos, vel, STILL, 0, 0.85, PALE, 0.42, big * 5.6, RING);
    this.puffs.add(now, pos, by(vel, 0.4), { x: big * 5, y: 0 }, Math.PI, 1.35, SOOT, 0.95, big * 0.62, FIRE, 8);
    this.puffs.add(now, pos, by(vel, 0.4), { x: big * 2.6, y: 0 }, Math.PI, 1, SOOT, 0.95, big * 0.8, FIRE, 8);
    this.under.add(now, pos, by(vel, 0.3), { x: big * 2.4, y: 0 }, Math.PI, 4.6, SOOT, 0.5, big * 1.15, SMOKE, 8);
    for (let i = 0; i < 3; i++) {
      this.chips.add(now, pos, vel, { x: 150 + 90 * i, y: 0 }, Math.PI, 3.4, STEEL, 1, 6.5 - i * 1.4, PLATE, 8);
      this.sparks.add(now, pos, vel, { x: 340 + 190 * i, y: 0 }, Math.PI, 1.6, EMBER, 1, 1.5, 0, 16);
    }
    if (this.waves.length < 4) this.waves.push({ at: pos, born: now, reach: 420, push: 0.075, life: 0.75 });
    this.shake(pos, 0.85);
    if (now > this.calm) {
      this.calm = now + 1.2;
      this.freeze = 0.07;
    }
    // What's left cooks off over the next second.
    for (let i = 0; i < 5; i++) {
      const p = s.design[Math.floor(Math.random() * s.design.length)], c = Math.cos(s.angle), n = Math.sin(s.angle);
      const x = p.x * 34, y = p.y * 34;
      this.after(rand(0.12, 1.1), () => {
        const t = this.now - now;
        this.boom({ x: pos.x + x * c - y * n + vel.x * t * 0.8, y: pos.y + x * n + y * c + vel.y * t * 0.8 }, by(vel, 0.7), rand(9, 17), 3.5);
      });
    }
  }

  /** Cargo vented out of the hold. */
  vent(at: Vec, color: Rgb, amount: number, vel: Vec, dir: Vec): void {
    const now = this.now;
    this.puffs.add(now, at, vel, by(dir, 70), 0.6, 1.2, PALE, 0.4, 11, SMOKE, 6);
    this.chips.add(now, at, vel, by(dir, 120), 0.5, 3.6, color, 0.3, 3.2, STONE, clamp(Math.ceil(amount / 4) + 3, 3, 8));
    this.sparks.add(now, at, vel, by(dir, 170), 0.5, 0.5, PALE, 1, 0.8, 0, 8);
  }

  /** A small, plain burst for whatever has no recipe of its own. */
  spray(at: Vec, color: Rgb, count: number, speed: number, life: number, drift: Vec): void {
    if (this.far(at)) return;
    this.sparks.add(this.now, at, drift, { x: speed * 1.6, y: 0 }, Math.PI, life * 1.5, color, 1, 0.9, 0, clamp(count, 1, 16));
  }

  puff(at: Vec, size: number, life: number, drift: Vec): void {
    if (this.far(at)) return;
    this.puffs.add(this.now, at, drift, { x: 22, y: 0 }, Math.PI, life * 1.3, SOOT, 0.55, size, SMOKE, 3);
  }
}

export const show = new Show();
