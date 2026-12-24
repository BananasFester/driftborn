import { TEMPLATES } from '../game/templates';
import { PALETTES } from '../render/shipArt';
import type { Rock } from '../game/entities';
import { bodies, BODIES } from './bodies';
import { STRIDE } from './bursts';
import { rgb, type Rgb } from './colors';
import { Ink, MOST as INKS } from './ink';
import type { Live } from './live';
import { Markers, prepare } from './markers';
import { Pace, SHARP } from './pace';
import { pulse, ratio } from './page';
import type { Loose, Picture } from './picture';
import { variant } from './rocks';
import { show } from './show';
import { skyColors } from './sky';
import { title } from './title';
import { HULK, HullView, STYLES, WRECK } from './views';
import { yard } from './yard';

/**
 * What Godot is given. Once a frame its main script calls `link.frame()`, which steps the game and returns one
 * buffer of floats: a header, a small data texture for the shaders, then sections the script passes on to the renderer
 * without looking inside. godot/main.gd, scene.gd and stage.gd read the same layout: they must be changed together.
 */

/** Header slots. 12 to 27: shock waves; 28 to 39: the sky; 40 to 43: the nearest gravity well; 44 to 47: how far and how
 * fast the camera has flown, for the dust; 84: how bright the sun's glow is; from 96: planets. */
const CLOCK = 0, CAM = 1, ZOOM = 3, SIZE = 4, JOLT = 6, HURT = 7, DIM = 8, LIGHTS = 9, QUALITY = 10, NEWS = 11, WAVES = 12, SKY = 28, LENS = 40, DRIFT = 44, TABLE = 48, SUN = 84, PLANETS = 96, HEAD = PLANETS + BODIES;
/** Behind the header, always in the same place, the data texture: a row of lights, four about hulls, four of mining cuts. */
const TEXELS = 1024, CELLS = HEAD + 256 * 4, CUTS = CELLS + TEXELS * 4, BODY = CUTS + TEXELS * 4;
/** Then sections, each with its offset and its count in the table. An offset of 0: nothing new since last time. */
const S_HULLS = 0, S_ROCKS = 1, S_BURSTS = 2, S_LOOSE = 9, S_DARTS = 10, S_BEAMS = 11, S_SHIELDS = 12, S_INK = 13, S_SITES = 14;
/** Instances Godot has room for in each batch. */
const ROCKS = 128, LOOSE = 128, DARTS = 64, BEAMS = 64, SHIELDS = 48, SITES = 8, HULLS = 96, HULL = 10;
/** Frames in which one of everything is drawn, unseen, so that no shader has to be built in the middle of a fight. */
const REHEARSAL = 12;

const out = new Float32Array(48000);
const bytes = (floats: number): Uint8Array => new Uint8Array(out.buffer, 0, floats * 4);

export class Link {
  readonly ink = new Ink();
  readonly pace: Pace;
  private readonly markers: Markers;
  private last = performance.now();
  private n = 0;
  private frames = 0;
  private dim = 0;
  /** Seconds the game has been waiting behind a menu, frames since then, and time since the last picture. */
  private still = 0;
  private skipped = 0;
  private since = 0;
  /** What's being shown. */
  private pic: Picture = title;
  private flown = { x: 0, y: 0, vx: 0, vy: 0, from: { x: 0, y: 0 } };
  private cutKey = '';
  private cuts = new Map<Rock, [first: number, count: number]>();
  /** Called once everything has been drawn once. */
  onready: (() => void) | null = null;

  constructor(private readonly game: Live) {
    this.markers = new Markers(game, show, this.ink);
    this.pace = new Pace((text) => game.started && game.msg(text, '#8a98a8'));
  }

  /** Steps the game and packs what there is to draw; null if the last picture can stay. */
  frame(): Uint8Array | null {
    const t = performance.now(), delta = Math.max(0, (t - this.last) / 1000);
    this.last = t;
    this.game.frame(Math.min(0.05, delta)); // ends in swaps/renderer.ts, which fills in the picture
    this.pace.step(delta);
    this.since += delta;
    // Behind a menu, or while somebody talks, nothing moves: a third of the frames will do, and a phone can cool down.
    const { game } = this;
    this.still = game.started && game.paused && game.panel !== 'build' ? this.still + delta : 0;
    if (this.still > 0.7 && ++this.skipped % 3) return null;
    const passed = this.since;
    this.since = 0;
    return this.pack(passed);
  }

  /** The mesh of every hull that's new, and the numbers of those no longer needed. */
  meshes(): Uint8Array {
    const { fresh, gone } = show.meshes;
    const data = new Float32Array(2 + gone.length + fresh.reduce((n, m) => n + 2 + m.data.length, 0));
    data[0] = fresh.length;
    data[1] = gone.length;
    data.set(gone, 2);
    let o = 2 + gone.length;
    for (const m of fresh) {
      data[o] = m.id;
      data[o + 1] = m.vertices;
      data.set(m.data, o + 2);
      o += 2 + m.data.length;
    }
    show.meshes.fresh = [];
    show.meshes.gone = [];
    return new Uint8Array(data.buffer);
  }

  /** Colours for every kind of hull: base, paint, second paint, trim, engine, windows; stripe, lights on, rust, wear. */
  styles(): Uint8Array {
    this.game.repaint = false;
    const list: number[] = [];
    for (const style of STYLES) {
      const p = PALETTES[style], c = (v: string | readonly number[]): readonly number[] => (typeof v === 'string' ? rgb(v) : v.map((x) => x / 255));
      for (const v of [p.base, p.paint, p.paint2, p.trim, p.engine, p.window]) list.push(...c(v));
      list.push(['none', 'solid', 'hazard', 'saw'].indexOf(p.stripe), p.lit ? 1 : 0, p.corroded ? 1 : 0, style === 'player' ? 0.35 : 0.62);
    }
    return new Uint8Array(Float32Array.from(list).buffer);
  }

  /** The letters drawn so far. */
  glyphs(): Uint8Array {
    this.ink.dirty = false;
    return this.ink.atlas;
  }

  // -------------------------------------------------------------------------------------------- packing

  private section(which: number, offset: number, count: number): void {
    out[TABLE + which * 2] = offset;
    out[TABLE + which * 2 + 1] = count;
  }

  /** Room for `size` floats; remembers where it starts. */
  private room(which: number, count: number, size: number): number {
    const o = this.n;
    this.section(which, o, count);
    this.n += size;
    return o;
  }

  private pack(delta: number): Uint8Array {
    const game = this.game, c = game.camera, p = game.player, rehearsing = this.frames < REHEARSAL;
    const pic = !game.started ? title : game.panel === 'build' ? yard : show;
    if (pic !== this.pic) {
      this.pic = pic;
      this.flown.from = { ...pic.eye };
      this.dim = 0.85; // a cut, softened
      for (const b of pic.pools) b.dirty = true;
    }
    if (rehearsing) this.rehearse(pic);
    out.fill(0, 0, HEAD);
    this.n = BODY;
    out[CLOCK] = pic.clock;
    out[CAM] = pic.cam.x;
    out[CAM + 1] = pic.cam.y;
    out[ZOOM] = pic.zoom;
    out[SIZE] = c.w;
    out[SIZE + 1] = c.h;
    out[JOLT] = pic.jolt;
    if (game.started && !p.dead) out[HURT] = Math.min(0.8, Math.max(0, (0.3 - p.hull / p.stats.maxHull) * 4)) * (0.8 + 0.2 * Math.sin(pic.clock * 6));
    const menu = ['none', 'dead', 'build', 'title', 'station'].includes(game.panel) ? 0 : 0.5;
    this.dim += (menu - this.dim) * (1 - Math.exp(-14 * delta));
    out[DIM] = this.dim;
    out[QUALITY] = this.pace.quality;
    pic.waves.forEach((w, i) => {
      const t = (pic.clock - w.born) / w.life, o = WAVES + i * 4;
      out[o] = 0.5 + ((w.at.x - pic.cam.x) * pic.zoom) / c.w;
      out[o + 1] = 0.5 + ((w.at.y - pic.cam.y) * pic.zoom) / c.h;
      out[o + 2] = ((w.reach * pic.zoom) / c.h) * (1 - (1 - t) ** 2.2);
      out[o + 3] = w.push * (1 - t) * (1 - t);
    });
    skyColors(pic.eye, game.started, out, SKY);
    bodies(pic.eye, game.started, c.w, c.h, out, PLANETS);
    out[SUN] = pic.sky < 1 ? pic.sky * 0.6 : 1;
    if (pic.sky < 1) {
      for (let i = SKY; i < LENS; i++) out[i] *= pic.sky;
      for (let i = PLANETS + 3; i < HEAD; i += BODIES / 3) out[i] *= pic.sky;
    }
    const lens = pic.lens;
    if (lens) {
      const x = ((lens.pos.x - pic.cam.x) * pic.zoom) / c.h, y = ((lens.pos.y - pic.cam.y) * pic.zoom) / c.h;
      out.set([0.5 + (x * c.h) / c.w, 0.5 + y, (64 * pic.zoom) / c.h, Math.min(1, Math.max(0, 2.4 - Math.hypot(x, y)))], LENS);
    }

    this.drift(delta);

    out[LIGHTS] = pic.lights.count;
    out.set(pic.lights.data, HEAD);
    this.carvings();
    this.hulls();
    this.rocks();
    pic.pools.forEach((b, i) => {
      const live = b.live(pic.clock) ? 1 : 0;
      if (b.dirty) out.set(b.data, this.room(S_BURSTS + i, live, b.data.length));
      else this.section(S_BURSTS + i, 0, live);
      b.dirty = false;
    });
    this.sites();
    this.solids(S_LOOSE, pic.loose, LOOSE);
    this.solids(S_DARTS, pic.darts, DARTS);
    this.beams();
    this.shields();
    this.ink.begin(ratio() * SHARP[this.pace.quality]);
    if (rehearsing) prepare(this.ink);
    this.markers.draw();
    if (this.ink.count) out.set(this.ink.data, this.room(S_INK, this.ink.count, INKS * STRIDE));

    out[NEWS] = (show.meshes.fresh.length || show.meshes.gone.length ? 1 : 0) + (game.repaint ? 2 : 0) + (this.ink.dirty ? 4 : 0);
    if (++this.frames === REHEARSAL + 3) this.onready?.();
    return bytes(this.n);
  }

  /** How the camera moves, in the page's pixels, so that zooming doesn't stir the dust. */
  private drift(delta: number): void {
    const f = this.flown, { eye, zoom } = this.pic, dx = eye.x - f.from.x, dy = eye.y - f.from.y;
    f.from = { ...eye };
    if (delta > 0 && Math.hypot(dx, dy) < 300) {
      const k = 1 - Math.exp(-9 * delta);
      f.x += dx * zoom;
      f.y += dy * zoom;
      f.vx += ((dx * zoom) / delta - f.vx) * k;
      f.vy += ((dy * zoom) / delta - f.vy) * k;
    }
    out.set([f.x, f.y, f.vx, f.vy], DRIFT);
  }

  /** Every cut in what's on screen, one after the other. Written again only when a rock was cut, came or went. */
  private carvings(): void {
    const list = new Set<Rock>();
    for (const r of this.pic.rocks) if (r.scars.length) list.add(r);
    for (const s of this.pic.shards) if (s.rock.scars.length) list.add(s.rock);
    for (const h of this.pic.hulls) if (h.rock?.scars.length) list.add(h.rock);
    let key = `${show.epoch} `;
    for (const r of list) key += `${r.id}:${r.scars.length} `;
    if (key === this.cutKey) return;
    this.cutKey = key;
    this.cuts.clear();
    if (!list.size) return;
    let n = 0;
    for (const r of list) {
      const cuts = show.cutsOf(r);
      if (n + cuts.length > TEXELS) break;
      this.cuts.set(r, [n, cuts.length]);
      for (const s of cuts) {
        const q = CUTS + n++ * 4;
        out[q] = s.x;
        out[q + 1] = s.y;
        out[q + 2] = s.r;
        out[q + 3] = show.cutTime(s);
      }
    }
  }

  /** Ships, stations and wrecks: where each is drawn, and a run of texels with the state of its modules. */
  private hulls(): void {
    const list = this.pic.hulls.slice().sort((a, b) => a.layer - b.layer).slice(0, HULLS);
    const at = this.room(S_HULLS, 0, HULLS * HULL);
    let texel = 0, n = 0;
    for (const v of list) {
      const size = 2 + v.mesh.cells.length;
      if (texel + size > TEXELS) break;
      const o = at + n++ * HULL, c = Math.cos(v.angle), s = Math.sin(v.angle), cut = v.rock ? this.cuts.get(v.rock) : undefined;
      out[o] = v.mesh.id;
      out[o + 1] = v.style;
      out[o + 2] = v.layer;
      // The first texel's number rides on the length of one axis (one more, so it's never nothing), the scale on the other's.
      out[o + 3] = c * (texel + 1);
      out[o + 4] = s * (texel + 1);
      out[o + 5] = -s * v.scale;
      out[o + 6] = c * v.scale;
      out[o + 7] = v.pos.x;
      out[o + 8] = v.pos.y;
      const q = CELLS + texel * 4;
      out[q] = v.power;
      out[q + 1] = v.brokeAt < 0 ? -1 : Math.max(0, this.pic.clock - v.brokeAt);
      out[q + 2] = v.plate.x;
      out[q + 3] = v.plate.y;
      out[q + 4] = cut?.[0] ?? 0;
      out[q + 5] = cut?.[1] ?? 0;
      out[q + 6] = v.mesh.radius;
      out[q + 7] = v.fade;
      out.set(v.cells, q + 8);
      texel += size;
    }
    this.section(S_HULLS, at, n);
  }

  private sites(): void {
    const n = Math.min(SITES, this.pic.hazes.length);
    if (!n) return this.section(S_SITES, 0, 0);
    const at = this.room(S_SITES, n, SITES * STRIDE);
    for (let i = 0; i < n; i++) {
      const h = this.pic.hazes[i];
      this.put(at + i * STRIDE, h.radius, 0, 0, h.radius, h.kind, h.seed, h.pos.x, h.pos.y, h.color, 1, 0, 0, 0, 0);
    }
  }

  private rocks(): void {
    const total = Math.min(ROCKS, this.pic.stones.length + this.pic.rocks.length + this.pic.shards.length);
    if (!total) return this.section(S_ROCKS, 0, 0);
    const at = this.room(S_ROCKS, total, ROCKS * STRIDE);
    let n = 0;
    /** `cell`: the picture in the atlas, plus 16 for crystal, 32 for void glass, 48 for grey stone. */
    const put = (cell: number, base: number, cut: [number, number] | undefined, x: number, y: number, angle: number, radius: number, wedge: number, half: number, gone: number): void => {
      if (n >= ROCKS) return;
      const o = at + n++ * STRIDE;
      out[o] = Math.cos(angle) * radius;
      out[o + 4] = Math.sin(angle) * radius;
      out[o + 1] = cell;
      out[o + 5] = base;
      out[o + 2] = cut?.[0] ?? 0;
      out[o + 6] = cut?.[1] ?? 0;
      out[o + 3] = x;
      out[o + 7] = y;
      out[o + 8] = out[o + 9] = out[o + 10] = out[o + 11] = 1;
      out[o + 12] = wedge;
      out[o + 13] = half;
      out[o + 14] = gone;
      out[o + 15] = 0;
    };
    const cellOf = (r: Rock): number => variant(r) + (r.kind === 'crystal' ? (r.exotic ? 32 : 16) : 0);
    for (const s of this.pic.stones) put(s.cell, s.radius, undefined, s.pos.x, s.pos.y, s.angle, s.radius, 0, 7, 0);
    for (const r of this.pic.rocks) put(cellOf(r), r.baseRadius, this.cuts.get(r), r.pos.x, r.pos.y, r.angle, r.radius, 0, 7, 0);
    for (const s of this.pic.shards) put(cellOf(s.rock), s.rock.baseRadius, this.cuts.get(s.rock), s.pos.x, s.pos.y, s.angle, s.radius, s.at, s.half, Math.max(0, ((this.pic.clock - s.born) / 2.6) * 1.5 - 0.45) * s.size);
  }

  /** One instance: a 2D transform (x axis, y axis, two spare numbers, origin), a colour, four numbers of its own. */
  private put(o: number, xx: number, xy: number, yx: number, yy: number, a: number, b: number, x: number, y: number, c: Rgb, alpha: number, d0: number, d1: number, d2: number, d3: number): void {
    out[o] = xx;
    out[o + 1] = yx;
    out[o + 2] = a;
    out[o + 3] = x;
    out[o + 4] = xy;
    out[o + 5] = yy;
    out[o + 6] = b;
    out[o + 7] = y;
    out[o + 8] = c[0];
    out[o + 9] = c[1];
    out[o + 10] = c[2];
    out[o + 11] = alpha;
    out[o + 12] = d0;
    out[o + 13] = d1;
    out[o + 14] = d2;
    out[o + 15] = d3;
  }

  private solids(which: number, list: Loose[], most: number): void {
    const n = Math.min(most, list.length);
    if (!n) return this.section(which, 0, 0);
    const at = this.room(which, n, most * STRIDE);
    for (let i = 0; i < n; i++) {
      const s = list[i];
      this.put(at + i * STRIDE, 1, 0, 0, 1, s.spin, 0, s.pos.x, s.pos.y, s.color, 1, s.kind, s.seed, s.size, 0);
    }
  }

  private beams(): void {
    const total = Math.min(BEAMS, this.pic.beams.length + this.pic.streaks.length);
    if (!total) return this.section(S_BEAMS, 0, 0);
    const at = this.room(S_BEAMS, total, BEAMS * STRIDE);
    let n = 0;
    for (const b of this.pic.beams) {
      if (n >= total) break;
      this.put(at + n++ * STRIDE, b.to.x - b.from.x, b.to.y - b.from.y, b.width, b.power, 0, 0, b.from.x, b.from.y, b.color, 1, b.mining, 0, 0, 0);
    }
    for (const s of this.pic.streaks) {
      if (n >= total) break;
      const age = (this.pic.clock - s.born) / s.life;
      this.put(at + n++ * STRIDE, s.to.x - s.from.x, s.to.y - s.from.y, s.width, (1 - age) ** 2, 0, 0, s.from.x, s.from.y, s.color, 1, 2 + s.forked, age, (s.from.x * 0.013) % 1, 0);
    }
  }

  private shields(): void {
    const n = Math.min(SHIELDS, this.pic.ripples.length);
    if (!n) return this.section(S_SHIELDS, 0, 0);
    const at = this.room(S_SHIELDS, n, SHIELDS * STRIDE);
    for (let i = 0; i < n; i++) {
      const r = this.pic.ripples[i], R = r.view.mesh.radius + 13, trim = rgb(PALETTES[STYLES[r.view.style & 7]].trim);
      const c: Rgb = [trim[0] + (0.45 - trim[0]) * 0.6, trim[1] + (0.75 - trim[1]) * 0.6, trim[2] + (1 - trim[2]) * 0.6];
      this.put(at + i * STRIDE, R, 0, 0, R, 0, 0, r.view.pos.x, r.view.pos.y, c, 1, r.dir.x, r.dir.y, this.pic.clock - r.born, r.strength);
    }
  }

  private dummies: HullView[] = [];

  /** One of everything, too faint or too small to see. */
  private rehearse(pic: Picture): void {
    const { cam, clock: now } = pic, white: Rgb = [1, 1, 1], none = { x: 0, y: 0 };
    if (!this.dummies.length) {
      const layout = TEMPLATES.player_start.layout.map(([x, y, type]) => ({ x, y, type }));
      this.dummies = [0, WRECK].map((style) => new HullView(show.meshes.take(layout), style, HULK));
    }
    if (this.frames % 4 === 0) for (const b of pic.pools) b.add(now, cam, none, { x: 1, y: 0 }, 0, 0.3, white, 0, 0.001, 0);
    const fake = { kind: 0, seed: 0.5, size: 0.001, color: white, pos: cam, spin: 0 };
    pic.loose = [fake];
    pic.darts = [fake];
    pic.beams = [{ from: cam, to: { x: cam.x + 0.01, y: cam.y }, color: white, width: 0.001, power: 0, mining: 0 }];
    for (const v of this.dummies) v.place(cam, 0, 0.0001);
    pic.hulls = [...this.dummies, ...pic.hulls];
    pic.ripples = [{ view: this.dummies[0], dir: { x: 1, y: 0 }, born: now, strength: 0 }];
    pic.hazes = [{ kind: 0, pos: cam, radius: 0.001, seed: 0, color: white }];
    pic.rocks = [{ id: 1, kind: 'asteroid', pos: cam, angle: 0, radius: 0.0001, baseRadius: 1, scars: [] } as unknown as Rock, ...pic.rocks];
  }

  /** For the tests: what the page and the game are doing. */
  report(): object {
    return { fps: this.pace.fps, quality: this.pace.quality, busy: pulse.busy, drawn: pulse.drawn, floats: this.n, hulls: this.pic.hulls.length, rocks: this.pic.rocks.length, ink: this.ink.count, lights: this.pic.lights.count };
  }
}
