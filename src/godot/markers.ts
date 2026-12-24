import { SENSOR_RANGE } from '../game/constants';
import { SCAN_RANGE } from '../game/explore';
import { FACTIONS } from '../game/factions';
import { defOf, isWeapon } from '../game/modules';
import type { Rock } from '../game/entities';
import { DRIFT_EDGE, SITE_INFO } from '../game/universe';
import type { Vec } from '../core/vec';
import { device } from '../ui/controls';
import type { Stick } from '../ui/touch';
import { rgb, type Rgb } from './colors';
import { ARC, ARROW, CORNERS, CROSS, GEM, ROUND, SOLID, type Ink } from './ink';
import { insets } from './page';
import type { Live } from './live';
import type { Show } from './show';

/** Names, bars, arrows, sticks and the reticle: everything drawn over the world that belongs to a place in it. */

const ACCENT: Rgb = [0.37, 0.88, 1], INK: Rgb = [0.86, 0.9, 0.94], DARK: Rgb = [0, 0, 0], AIM: Rgb = [1, 0.62, 0.42];
const LASER: Rgb = [0.49, 1, 0.7], LOCK: Rgb = [1, 0.82, 0.4], SHIELD: Rgb = [0.45, 0.8, 1], GOLD = rgb('#ffd65a'), SIGNAL = rgb('#8fe3ff');
/** The thumbsticks' size (ui/touch.ts). */
const REACH = 58;
/** What the quest goal's label goes by (see `name`). */
const GOAL = {};
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export class Markers {
  private x = 0;
  private y = 0;
  private z = 1;
  private w = 0;
  private h = 0;
  /** Where names stand in this frame (left, right, height), and how visible each one is: see `name`. */
  private taken: [number, number, number][] = [];
  private readonly seen = new WeakMap<object, number>();
  private last = 0;
  private ease = 0;
  /** What the display covers. Measured twice a second: asking makes the browser lay the page out. */
  private covered: DOMRect[] = [];
  private tick = 0;
  /** Where idle sticks rest: read from the page once per screen size. */
  private rest = { key: '', left: { x: 0, y: 0 }, right: { x: 0, y: 0 } };

  constructor(private readonly game: Live, private readonly show: Show, private readonly ink: Ink) {}

  draw(): void {
    const { game, show } = this;
    // Behind a panel that fills the screen, names would only be in the way.
    if (!game.started || game.cinematic || !['none', 'station', 'dead'].includes(game.panel)) return;
    const c = game.camera;
    this.z = show.zoom;
    this.w = c.w;
    this.h = c.h;
    this.x = c.w / 2 - show.cam.x * this.z;
    this.y = c.h / 2 - show.cam.y * this.z;
    this.taken = [];
    this.ease = 1 - Math.exp(-9 * Math.max(0, Math.min(0.1, show.now - this.last)));
    this.last = show.now;
    if (this.tick++ % 30 === 0) this.covered = [...document.querySelectorAll('.hud-status, .minimap, .hud-quest, .t-top, .t-mine')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
    this.ships();
    this.places();
    this.numbers();
    if (game.player.dead) return;
    this.edges();
    if (device.touch) this.touch();
    else if (game.panel === 'none') this.reticle();
  }

  private at(p: Vec): Vec {
    return { x: p.x * this.z + this.x, y: p.y * this.z + this.y };
  }

  private on(p: Vec, margin: number): boolean {
    return p.x > -margin && p.y > -margin && p.x < this.w + margin && p.y < this.h + margin;
  }

  /** Writes a name, centred. Where one already stands, the next fades until there's room for it. */
  private name(of: object, x: number, y: number, text: string, size: number, color: Rgb, alpha: number, weight = 600, spacing = 0): void {
    const w = this.ink.width(text, size, weight, spacing) / 2 + 3, free = !this.taken.some(([a, b, h]) => x - w < b && x + w > a && Math.abs(y - h) < size);
    const was = this.seen.get(of) ?? (free ? 1 : 0), now = was + ((free ? 1 : 0) - was) * this.ease;
    this.seen.set(of, now);
    if (free) this.taken.push([x - w, x + w, y]);
    if (now > 0.02) this.ink.text(x, y, text, size, color, alpha * now, 'center', weight, spacing);
  }

  /** A dashed circle round a place, as far as it's in view. */
  private ring(middle: Vec, radius: number, color: Rgb, alpha: number, dash: number): void {
    const { ink, z } = this, m = this.at(middle), r = radius * z;
    const n = Math.max(8, Math.round((Math.PI * radius) / dash)), half = (dash * z) / 2;
    // Only the part of the circle that can be on screen.
    const far = Math.hypot(this.w, this.h) / 2 + half, d = Math.hypot(this.w / 2 - m.x, this.h / 2 - m.y);
    if (d > r + far || d < r - far) return;
    const mid = Math.atan2(this.h / 2 - m.y, this.w / 2 - m.x);
    const reach = d < 1 || far >= r + d ? Math.PI : Math.acos(Math.max(-1, Math.min(1, (d * d + r * r - far * far) / (2 * d * r))));
    const step = (Math.PI * 2) / n, last = Math.floor((mid + reach) / step);
    for (let i = Math.ceil((mid - reach) / step), left = 90; i <= last && left > 0; i++) {
      const a = i * step, p = { x: m.x + Math.cos(a) * r, y: m.y + Math.sin(a) * r };
      if (!this.on(p, half)) continue;
      ink.mark(SOLID, p.x, p.y, 0.75, half, color, alpha, 0, a);
      left--;
    }
  }

  private places(): void {
    const { game, ink } = this;
    this.ring({ x: 0, y: 0 }, DRIFT_EDGE, SIGNAL, 0.24, 40);
    for (const p of game.pois) {
      if (!p.known) continue;
      const c = rgb(p.color);
      this.ring(p.pos, p.radius, c, 0.22, 22);
      const at = this.at({ x: p.pos.x, y: p.pos.y - p.radius });
      if (this.on(at, 100)) this.name(p, at.x, at.y - 9, p.name.toUpperCase(), 13, c, 0.62, 600, 2.5);
    }
    for (const st of game.stations) {
      const h = st.hulk, reach = h ? h.stats.radius + 22 : st.radius * 1.5 + 18, at = this.at({ x: st.pos.x, y: st.pos.y + reach });
      const c = rgb(FACTIONS[st.faction].color);
      this.ring(st.pos, st.radius + 160, c, 0.16, 16); // where docking works
      if (!this.on(at, 120)) continue;
      this.name(st, at.x, at.y + 6, st.name, 15, c, 1);
      ink.text(at.x, at.y + 23, h ? 'Your station' : `${FACTIONS[st.faction].name} · ${game.rep.standing(st.faction)}`, 12, c, 0.7, 'center', 400);
      if (h && h.hull < h.stats.maxHull) this.bar(at.x, at.y + 31, 80, 4, h.hull / h.stats.maxHull, c);
    }
    for (const s of game.explore.active) {
      if (game.explore.state(s.id) !== 'known' || s.kind === 'outpost') continue;
      const at = this.at({ x: s.pos.x, y: s.pos.y - (s.kind === 'storm' || s.kind === 'well' ? s.radius * 0.6 : 160) });
      if (this.on(at, 100)) this.name(s, at.x, at.y, s.name.toUpperCase(), 13, rgb(SITE_INFO[s.kind].color), 0.65, 600, 2.5);
    }
  }

  private bar(x: number, y: number, w: number, h: number, share: number, color: Rgb, alpha = 1): void {
    this.ink.box(x - w / 2 - 1, y - 1, w + 2, h + 2, DARK, 0.6 * alpha);
    this.ink.box(x - w / 2, y, w * clamp01(share), h, color, alpha);
  }

  private ships(): void {
    const { game, ink, z } = this, me = game.player;
    const lock = game.touch.lock;
    for (const s of game.ships) {
      if (s.dead || s.isPlayer || s.anchored || (s.drone && s.faction === 'player')) continue;
      const p = this.at(s.pos), r = s.stats.radius * z;
      if (!this.on(p, r) || Math.hypot(s.pos.x - me.pos.x, s.pos.y - me.pos.y) > 1600) continue;
      const c = rgb(FACTIONS[s.faction].color), foe = game.rep.hostile('player', s.faction), dim = s.routed ? 0.4 : 1;
      if (foe) ink.mark(CORNERS, p.x, p.y, r * 0.8 + 9, r * 0.8 + 9, c, 0.7 * dim, 1.5);
      const top = p.y - (foe ? r * 0.8 + 9 : r) - 9, w = Math.max(34, Math.min(90, r * 1.3));
      const hurt = s.hull < s.stats.maxHull, shield = s.stats.maxShield > 0;
      if (hurt || (foe && shield)) {
        this.bar(p.x, top, w, 3, s.hull / s.stats.maxHull, c, 0.9 * dim);
        if (shield) ink.box(p.x - w / 2, top - 4, w * clamp01(s.shield / s.stats.maxShield), 2, SHIELD, 0.85 * dim);
      }
      this.name(s, p.x, top - (hurt || (foe && shield) ? 8 : 0), s.name, 11, c, 0.88 * dim, 500);
    }
    if (lock) {
      const p = this.at(lock.pos), r = lock.radius * z + 14;
      ink.mark(ROUND, p.x, p.y, r, r, LOCK, 0.6 + 0.15 * Math.sin(this.show.now * 10), 1.5);
    }
    if (device.touch && !me.dead) {
      const rock = game.reachable();
      if (rock) this.mark(rock);
    }
  }

  /** The rock MINE would cut, or is cutting. */
  private mark(rock: Rock): void {
    const p = this.at(rock.pos), r = rock.radius * this.z + 6;
    this.ink.mark(CORNERS, p.x, p.y, r, r, LASER, this.game.touch.mineHeld ? 0.8 : 0.34, 1.5);
  }

  private numbers(): void {
    for (const t of this.game.texts) {
      const p = this.at(t.pos);
      this.ink.text(p.x, p.y, t.text, 13, rgb(t.color), Math.min(1, t.life / (t.maxLife * 0.5)), 'center');
    }
  }

  /** A point pushed in to the edge of the screen (clear of a notch and of the display's plates), and the way there. */
  private edge(p: Vec, margin: number): { x: number; y: number; a: number; out: boolean } {
    const pad = insets(), x0 = pad.left + margin, x1 = this.w - pad.right - margin, y0 = pad.top + margin, y1 = this.h - pad.bottom - margin;
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, a = Math.atan2(p.y - my, p.x - mx);
    if (p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1) return { ...p, a, out: false };
    const k = Math.min((x1 - mx) / Math.abs(Math.cos(a) || 1e-6), (y1 - my) / Math.abs(Math.sin(a) || 1e-6));
    let x = mx + Math.cos(a) * k, y = my + Math.sin(a) * k;
    const under = (x: number, y: number): DOMRect | undefined => this.covered.find((r) => x > r.left - margin && x < r.right + margin && y > r.top - margin && y < r.bottom + margin);
    for (let i = 0, r = under(x, y); r && i < 4; i++, r = under(x, y)) {
      // To the nearest side of the plate, if there's one with nothing else in the way.
      const m = margin + 0.5, ways = [[r.left - m, y], [r.right + m, y], [x, r.top - m], [x, r.bottom + m]]
        .filter(([u, v]) => u >= x0 && u <= x1 && v >= y0 && v <= y1)
        .map(([u, v]) => ({ u, v, far: Math.abs(u - x) + Math.abs(v - y) + (under(u, v) ? 1000 : 0) })).sort((p, q) => p.far - q.far);
      if (!ways.length) break;
      x = ways[0].u;
      y = ways[0].v;
    }
    return { x, y, a, out: true };
  }

  /** An arrow at the screen's edge, and its label behind it: sideways or up and down, whichever clears it sooner. */
  private pointer(of: object, e: { x: number; y: number; a: number }, text: string, color: Rgb): void {
    const dx = Math.cos(e.a), dy = Math.sin(e.a);
    const back = Math.min((this.ink.width(text, 12, 600, 0) / 2 + 18) / Math.abs(dx || 1e-6), 22 / Math.abs(dy || 1e-6));
    this.ink.mark(ARROW, e.x, e.y, 11, 11, color, 1, 0, e.a);
    this.name(of, e.x - dx * back, e.y - dy * back + 4, text, 12, color, 1);
  }

  private edges(): void {
    const { game, ink } = this, me = game.player, wp = game.quests.waypoint();
    if (wp) {
      const e = this.edge(this.at(wp), 50);
      if (e.out) this.pointer(GOAL, e, `${wp.label} · ${Math.round(Math.hypot(wp.x - me.pos.x, wp.y - me.pos.y))}m`, GOLD);
      else ink.mark(ARROW, e.x, e.y - 20 - 2 * Math.sin(this.show.now * 4), 9, 9, GOLD, 0.95, 0, Math.PI / 2);
    }
    // A hostile station's guns reach further than a phone shows. Not if the station or its name is in view.
    for (const st of game.stations) {
      const d = Math.hypot(st.pos.x - me.pos.x, st.pos.y - me.pos.y), at = this.at(st.pos);
      if (!st.weapon || d > st.weapon.range * 1.2 || !game.rep.hostile('player', st.faction)) continue;
      if (this.on(at, 0) || this.on({ x: at.x, y: at.y + st.radius * 1.5 * this.z }, 0)) continue;
      this.pointer(st.pos, this.edge(at, 30), `${st.name} · ${Math.round(d)}m`, rgb(FACTIONS[st.faction].color));
    }
    const foes = game.ships.filter((s) => !s.dead && game.rep.hostile('player', s.faction)).map((s) => ({ s, p: this.at(s.pos), d: Math.hypot(s.pos.x - me.pos.x, s.pos.y - me.pos.y) }));
    for (const { s, p, d } of foes.filter((f) => f.d <= SENSOR_RANGE * 0.6 && !this.on(f.p, 0)).sort((a, b) => a.d - b.d)) {
      const e = this.edge(p, 22), c = rgb(FACTIONS[s.faction].color);
      ink.mark(ARROW, e.x, e.y, 9, 9, c, 0.9, 0, e.a);
      this.name(s, e.x - Math.cos(e.a) * 22, e.y - Math.sin(e.a) * 20 + 4, String(Math.round(d)), 11, c, 0.9, 500);
    }
    for (const { site, state } of game.explore.marked()) {
      if (state !== 'signal') continue;
      const d = Math.hypot(site.pos.x - me.pos.x, site.pos.y - me.pos.y);
      if (d > SCAN_RANGE * 1.5) continue;
      const e = this.edge(this.at(site.pos), 34);
      ink.mark(ROUND, e.x, e.y, 10, 10, SIGNAL, 0.85, 1.5);
      ink.text(e.x, e.y + 5, '?', 14, SIGNAL, 0.9, 'center', 700);
      this.name(site, e.x, e.y + 24, `${(d / 1000).toFixed(1)}k`, 10, SIGNAL, 0.85, 500);
    }
  }

  private reticle(): void {
    const { game, ink } = this, { x, y } = game.input.mouse, me = game.player;
    if (!x && !y) return; // the mouse hasn't moved yet
    const armed = me.modules.some((m) => isWeapon(m.type)), c = armed ? ACCENT : LASER;
    // The slowest gun's reload: a ring of ticks that fills up.
    let wait = 0;
    for (const m of me.modules) {
      const w = defOf(m).weapon;
      if (w && w.cooldown >= 0.8 && m.cooldown > 0) wait = Math.max(wait, m.cooldown / (m.fired || w.cooldown));
    }
    for (const [ink2, a, w] of [[DARK, 0.5, 1.75], [c, 0.9, 0.75]] as [Rgb, number, number][]) {
      for (const side of [-1, 1]) {
        ink.box(x + side * 9 - 3, y - w, 6, w * 2, ink2, a);
        ink.box(x - w, y + side * 9 - 3, w * 2, 6, ink2, a);
      }
    }
    ink.mark(ROUND, x, y, 1.4, 1.4, c, 0.9);
    if (wait > 0.02) {
      for (let i = 0; i < Math.round(20 * (1 - wait)); i++) {
        const a = -Math.PI / 2 + (Math.PI * 2 * i) / 20;
        ink.mark(SOLID, x + Math.cos(a) * 16.5, y + Math.sin(a) * 16.5, 1.5, 0.8, LOCK, 0.75, 0, a);
      }
    }
  }

  private touch(): void {
    const g = this.game;
    if (g.panel !== 'none' || g.ui.dialogue.active || g.touch.blocking) return;
    const key = `${this.w}x${this.h}`;
    if (this.rest.key !== key) {
      const pad = insets();
      this.rest = { key, left: { x: pad.left + 96, y: this.h - pad.bottom - 92 }, right: { x: this.w - pad.right - 96, y: this.h - pad.bottom - 92 } };
    }
    this.stick(g.touch.move, this.rest.left, ACCENT, 'FLY');
    this.stick(g.touch.aim, this.rest.right, AIM, 'AIM · FIRE');
  }

  private stick(s: Stick, rest: Vec, c: Rgb, name: string): void {
    const { ink } = this, held = s.id !== null, bx = held ? s.bx : rest.x, by = held ? s.by : rest.y, kx = held ? s.kx : bx, ky = held ? s.ky : by;
    ink.mark(ROUND, bx, by, REACH, REACH, c, held ? 0.07 : 0.035);
    ink.mark(ROUND, bx, by, REACH, REACH, c, held ? 0.42 : 0.2, 1.5);
    if (held && s.mag > 0.02) ink.mark(ARC, bx, by, REACH, REACH, c, 0.95, 3.5, Math.atan2(s.y, s.x));
    ink.mark(ROUND, kx, ky, 24, 24, c, held ? 0.3 : 0.12);
    ink.mark(ROUND, kx, ky, 24, 24, c, held ? 0.8 : 0.35, 1.5);
    if (!held) ink.text(bx, by + 4, name, 10, c, 0.75, 'center', 600, 1);
  }
}

/** The letters, sizes and weights the markers use, drawn into the atlas before the first flight. */
export function prepare(ink: Ink): void {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,:;·+-\'’&?!()/';
  for (const [size, weight] of [[13, 600], [11, 500], [12, 600], [12, 400], [15, 600], [10, 600]]) ink.text(-99, -99, letters, size, INK, 0.005, 'left', weight);
  ink.mark(GEM, -99, -99, 1, 1, INK, 0.005);
  ink.mark(CROSS, -99, -99, 1, 1, INK, 0.005);
}
