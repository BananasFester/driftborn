import type { Vec } from '../core/vec';
import type { Rock, Station } from '../game/entities';
import type { Game } from '../game/game';
import { readSave } from '../game/save';
import type { ModuleCell } from '../game/ship';
import { TEMPLATES, type TemplateId } from '../game/templates';
import { cleanLivery } from '../render/livery';
import type { ArtStyle } from '../render/shipArt';
import { DUST, GLOW, STONE } from './bursts';
import type { Rgb } from './colors';
import { Picture } from './picture';
import { StationView } from './places';
import { profileOf } from './rocks';
import { show } from './show';
import { HullView, SHIP, STYLES } from './views';

const STILL: Vec = { x: 0, y: 0 };
const LASER: Rgb = [0.49, 1, 0.7], EMBER: Rgb = [1, 0.85, 0.5], STONES: Rgb = [0.46, 0.39, 0.33], GREY: Rgb = [0.55, 0.49, 0.43], ENGINE: Rgb = [0.5, 0.78, 1];

/** A ship of the scene, and where it's going. */
interface Actor {
  view: HullView;
  pos: Vec;
  angle: number;
  scale: number;
  engine: Rgb;
}

/** Somebody passing through: in at one side and out at the other, once every so many seconds. */
interface Run {
  who: TemplateId;
  style: ArtStyle;
  from: Vec;
  to: Vec;
  /** How far the path bows out to its left. */
  bow: number;
  every: number;
  at: number;
  lasts: number;
}

const RUNS: Run[] = [
  { who: 'guild_miner', style: 'guild', from: { x: 640, y: -330 }, to: { x: -260, y: 520 }, bow: 130, every: 34, at: -7, lasts: 17 },
  { who: 'guild_guard', style: 'guild', from: { x: -520, y: -300 }, to: { x: 760, y: -60 }, bow: -150, every: 41, at: 6, lasts: 13 },
  { who: 'guild_guard', style: 'guild', from: { x: -590, y: -265 }, to: { x: 720, y: -10 }, bow: -150, every: 41, at: 6.3, lasts: 13 },
  { who: 'player_start', style: 'wayfarers', from: { x: 700, y: 420 }, to: { x: -600, y: -190 }, bow: 90, every: 53, at: 22, lasts: 21 },
];

/**
 * The scene behind the title: Haven turning over the ringed planet, traffic coming and going, a miner at work, and in
 * front of it all the player's own ship as they left it.
 */
class Title extends Picture {
  private haven: StationView | null = null;
  private hero: Actor | null = null;
  private miner: Actor | null = null;
  private belt: Rock[] = [];
  /** The outline of the rock that's being mined. */
  private shape: Float32Array = new Float32Array(1);
  private passing = new Map<Run, Actor>();
  private debt = [0, 0, 0];
  private open = false;

  close(): void {
    if (!this.open) return;
    this.open = false;
    for (const a of [this.hero, this.miner, ...this.passing.values()]) if (a) show.meshes.drop(a.view.mesh, this.clock);
    this.haven?.drop(this.clock);
    this.haven = this.hero = this.miner = null;
    this.passing.clear();
    for (const b of this.pools) b.clear();
    this.lights.clear();
    this.clock = 1;
  }

  private actor(layout: readonly ModuleCell[], style: ArtStyle, scale = 1): Actor {
    return { view: new HullView(show.meshes.take(layout), STYLES.indexOf(style), SHIP), pos: { x: 0, y: 0 }, angle: 0, scale, engine: style === 'wayfarers' ? [0.75, 0.6, 1] : ENGINE };
  }

  private setUp(game: Game): void {
    this.open = true;
    const layout = (id: TemplateId): ModuleCell[] => TEMPLATES[id].layout.map(([x, y, type]) => ({ x, y, type }));
    this.haven = new StationView({ id: 'title', faction: 'guild', radius: 130 } as Station, show.meshes);
    // The player's own ship, if there's a save; else what the Lantern can become.
    const save = readSave();
    if (save) game.setLivery(cleanLivery(save.livery));
    const hero = this.actor(save?.design ?? [...layout('player_start'), ...([[-1, -1, 'thruster'], [-1, 1, 'thruster'], [1, -1, 'blaster'], [1, 1, 'blaster'], [-2, 0, 'reactor'], [0, -2, 'shield'], [0, 2, 'cargo']] as const).map(([x, y, type]) => ({ x, y, type }))], 'player');
    hero.scale = Math.min(1.75, 128 / hero.view.mesh.radius);
    this.hero = hero;
    this.miner = this.actor(layout('guild_miner'), 'guild', 0.9);
    let id = 9000;
    const rock = (x: number, y: number, radius: number, kind: Rock['kind'] = 'asteroid'): Rock => ({ id: id += 7, kind, pos: { x, y }, vel: { x: 0, y: 0 }, angle: id % 6, spin: ((id % 13) - 6) * 0.008, radius, baseRadius: radius, scars: [] }) as unknown as Rock;
    this.belt = [
      rock(296, 214, 46), rock(-122, -236, 34), rock(-72, -282, 19), rock(-262, 62, 36), rock(-226, 236, 25), rock(352, -128, 29), rock(396, -196, 16), rock(-318, -30, 15), rock(160, 268, 23, 'crystal'),
      rock(-120, 282, 16), rock(420, 60, 30), rock(-470, 262, 33), rock(376, 292, 18), rock(24, -300, 22),
    ];
    this.shape = profileOf(this.belt[0]);
  }

  frame(game: Game, dt: number): void {
    if (this.clock > 4000) this.close(); // starts again from the top: once an hour nobody minds
    if (!this.open) this.setUp(game);
    const t = (this.clock += dt);
    const { w, h } = game.camera;
    // The scene is laid out for a view 760 tall, its middle at two thirds of the width: the menu has the left.
    this.zoom = Math.min(h / 640, w / 1090);
    const drift = { x: 26 * Math.sin(t * 0.06), y: 13 * Math.sin(t * 0.045 + 1) };
    this.cam = { x: drift.x - (w * 0.185) / this.zoom, y: drift.y };
    this.eye = { x: this.cam.x * 2, y: this.cam.y * 2 };
    const half = { x: w / 2 / this.zoom + 60, y: h / 2 / this.zoom + 60 };
    this.lights.begin({ x0: this.cam.x - half.x, y0: this.cam.y - half.y, x1: this.cam.x + half.x, y1: this.cam.y + half.y });
    for (const list of [this.hulls, this.stones, this.beams, this.loose, this.darts, this.hazes, this.ripples]) list.length = 0;
    this.rocks = this.belt;
    for (const r of this.belt) r.angle += r.spin * dt;

    this.haven!.draw(this, { x: 62, y: -96 }, t * 0.045);
    this.mine(dt);
    this.traffic(dt);

    const hero = this.hero!;
    hero.pos = { x: -62 + 5 * Math.sin(t * 0.31), y: 150 + 4 * Math.sin(t * 0.43) };
    hero.angle = -0.42 + 0.03 * Math.sin(t * 0.27);
    this.fly(hero, 0.3 + 0.05 * Math.sin(t * 2.1), dt);
    this.lights.commit(t);
  }

  private fly(a: Actor, power: number, dt: number): void {
    const c = Math.cos(a.angle), n = Math.sin(a.angle), k = a.scale;
    a.view.place(a.pos, a.angle, k);
    a.view.power = power;
    a.view.step(dt, 0);
    this.hulls.push(a.view);
    const jets = a.view.mesh.nozzles;
    if (!jets.length) return;
    const x = (jets.reduce((s, j) => s + j.x, 0) / jets.length - 14) * k, y = (jets.reduce((s, j) => s + j.y, 0) / jets.length) * k;
    this.lights.add(a.pos.x + x * c - y * n, a.pos.y + x * n + y * c, 9, 70 + 70 * power, a.engine, 0.5 + 2.2 * power);
  }

  private traffic(dt: number): void {
    for (const r of RUNS) {
      const since = (((this.clock - r.at) % r.every) + r.every) % r.every, s = since / r.lasts;
      let a = this.passing.get(r);
      if (s >= 1 || this.clock < r.at) {
        if (a) show.meshes.drop(a.view.mesh, this.clock);
        this.passing.delete(r);
        continue;
      }
      if (!a) this.passing.set(r, (a = this.actor(TEMPLATES[r.who].layout.map(([x, y, type]) => ({ x, y, type })), r.style, 0.92)));
      const dx = r.to.x - r.from.x, dy = r.to.y - r.from.y, l = Math.hypot(dx, dy), side = (v: number): number => 4 * r.bow * v * (1 - v), lean = (4 * r.bow * (1 - 2 * s)) / l;
      a.pos = { x: r.from.x + dx * s + (dy / l) * side(s), y: r.from.y + dy * s - (dx / l) * side(s) };
      a.angle = Math.atan2(dy - dx * lean, dx + dy * lean);
      this.fly(a, 0.75, dt);
    }
  }

  /** The miner by the big rock: a beam, sparks and dust. */
  private mine(dt: number): void {
    const rock = this.belt[0], m = this.miner!, t = this.clock;
    m.pos = { x: rock.pos.x - 118 + 4 * Math.sin(t * 0.5), y: rock.pos.y + 26 + 3 * Math.sin(t * 0.37) };
    const aim = Math.atan2(rock.pos.y + 7 * Math.sin(t * 0.7) - m.pos.y, rock.pos.x - m.pos.x);
    m.angle = aim;
    this.fly(m, 0.12, dt);
    const c = Math.cos(aim), n = Math.sin(aim), from = { x: m.pos.x + c * 30, y: m.pos.y + n * 30 };
    // The surface on the line from the laser to the middle of the rock.
    const face = aim + Math.PI - rock.angle, shape = this.shape, at = shape[Math.floor((((face / (Math.PI * 2)) % 1) + 1) * shape.length) % shape.length];
    const to = { x: rock.pos.x - c * at, y: rock.pos.y - n * at };
    this.beams.push({ from, to, color: LASER, width: 3, power: 1, mining: 1 });
    this.lights.add(from.x, from.y, 8, 60, LASER, 1.3);
    this.lights.add(to.x - c * 5, to.y - n * 5, 13, 150, LASER, 2.9 * (0.75 + 0.5 * Math.random()));
    const d = this.debt, back = (v: number): Vec => ({ x: -c * v, y: -n * v });
    d[0] += dt * 34;
    d[1] += dt * 12;
    d[2] += dt * 9;
    if (d[0] >= 4) {
      d[0] -= 4;
      this.sparks.add(t, to, STILL, back(250), 1, 0.55, Math.random() < 0.6 ? EMBER : LASER, 1, 0.85, 0, 4);
    }
    if (d[1] >= 3) {
      d[1] -= 3;
      this.chips.add(t, to, STILL, back(80), 0.95, 1.5, STONES, 0.9, 2.1, STONE, 3);
      this.puffs.add(t, to, STILL, back(30), 0.8, 1.35, GREY, 0.42, 8.5, DUST, 2);
    }
    if (d[2] >= 1) {
      d[2] -= 1;
      this.flares.add(t, to, STILL, STILL, 0, 0.1, LASER, 1, 9 + Math.random() * 8, GLOW);
    }
  }
}

export const title = new Title();
