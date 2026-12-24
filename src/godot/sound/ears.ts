import type { AudioFrame } from '../../audio/audio';
import type { Vec } from '../../core/vec';
import type { Game } from '../../game/game';
import { defOf } from '../../game/modules';
import type { Ship } from '../../game/ship';
import { inDrift } from '../../game/universe';
import type { Mixer } from './mixer';
import type { Danger, Place } from './score';

/**
 * Listens to the game: what hums, burns and creaks around the ship, how closed in the place is, and how much trouble
 * the player is in. Single effects come from the rules and the show (swaps/audio.ts); this is everything that goes on.
 */

const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));
const gap = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
/** The bigger the hull, the deeper it sounds. */
const deep = (s: Ship): number => clamp(1.25 - 0.13 * Math.log(s.design.length), 0.68, 1.1);

export class Ears {
  danger: Danger = 0;
  place: Place = 'title';
  /** Seconds since things looked as bad as `danger` says. */
  private eased = 0;
  private horn = -99;
  private rocks = 0;
  private wreck: Vec | null = null;
  private lookAt = 0;
  private creakAt = 0;
  private weldAt = 0;
  /** The shield has been down. */
  private bare = false;

  /** Once a frame. `jolt`: how hard the ship was just hit, 0 to 1. */
  listen(game: Game, f: AudioFrame, jolt: number, dt: number, m: Mixer): void {
    const p = game.player as Ship | undefined, started = game.started && !!p;
    this.place = !started ? 'title' : f.mood === 'docked' || f.mood === 'hollow' ? f.mood : inDrift(p.pos) ? 'drift' : 'deep';
    m.ear = started && !p.dead ? p.pos : game.camera.pos;
    m.enter(this.place === 'docked' ? 'hangar' : this.place === 'hollow' ? 'cavern' : 'open');
    if (started) {
      this.judge(game, p, dt, m);
      if (this.place === 'docked') m.loop('station', 'station', { gain: 0.16, tone: 650, tau: 0.6 });
      else if (!game.paused) {
        if (!p.dead) this.own(game, p, f, m);
        this.around(game, p, m);
      }
    } else this.danger = 0;
    m.settle({ jolt, rocks: this.place === 'docked' ? 0 : this.rocks, hull: started ? p.hull / Math.max(1, p.stats.maxHull) : 1, alive: !started || !p.dead });
  }

  /** The ship itself: the reactor, the engines, the mining laser, the shield, MOTH's repairs. */
  private own(game: Game, p: Ship, f: AudioFrame, m: Mixer): void {
    const size = deep(p), on = f.thrust, cut = f.mining === 1;
    m.loop('engine', 'engine', { gain: 0.1, rate: size, tau: 0.3 });
    m.loop('thrust', 'thrust', { gain: 0.48 * on, rate: size * (0.87 + 0.2 * on), tone: 500 + 9000 * on * on, tau: on ? 0.07 : 0.16 });
    m.loop('beam', 'beam', { gain: f.mining ? (cut ? 0.2 : 0.26) : 0, rate: cut ? 0.94 : 1.03, tau: f.mining ? 0.015 : 0.05 });
    m.loop('bite', 'bite', { gain: cut ? 0.46 : 0, tau: cut ? 0.03 : 0.07 });
    if (p.shield <= 0) this.bare = p.stats.maxShield > 0;
    else if (this.bare && p.shield > 0.04 * p.stats.maxShield) {
      this.bare = false;
      m.play('shield_up');
    }
    if (game.repairing() && game.time > this.weldAt) {
      this.weldAt = game.time + rand(1.3, 3.6);
      const hurt = p.parts.filter((c) => c.hp < defOf(c).hp);
      if (hurt.length) m.play('weld', { at: p.moduleWorldPos(hurt[Math.floor(Math.random() * hurt.length)]), level: rand(0.5, 1) });
    }
  }

  private around(game: Game, p: Ship, m: Mixer): void {
    const me = m.ear, t = game.time;
    // The loudest ships nearby, a little higher as they come closer.
    const ships: { s: Ship; d: number; gain: number }[] = [];
    let miner: Ship | null = null, near = 900;
    for (const s of game.ships) {
      if (s === p || s.dead || s.anchored) continue;
      const d = gap(s.pos, me);
      if (d < 1700) ships.push({ s, d, gain: (0.3 * (0.3 + 0.7 * Math.min(1, Math.abs(s.control.thrust))) * clamp(0.6 + s.design.length / 20, 0.6, 1.3)) / (1 + (d / 330) ** 1.8) });
      if (s.beam && d < near) {
        near = d;
        miner = s;
      }
    }
    ships.sort((a, b) => b.gain - a.gain);
    for (const { s, d, gain } of ships.slice(0, 3)) {
      const closing = d > 1 ? ((p.vel.x - s.vel.x) * (s.pos.x - me.x) + (p.vel.y - s.vel.y) * (s.pos.y - me.y)) / d : 0;
      m.loop(`ship${s.id}`, 'thrust', { gain, rate: 0.82 * deep(s) * (1 + clamp(closing / 1400, -0.3, 0.3)), tone: 7000 * 0.05 ** clamp(d / 1600), dx: s.pos.x - me.x, tau: 0.12 });
    }
    if (miner) m.loop('miner', 'beam', { gain: 0.16 / (1 + (near / 260) ** 1.8), rate: 0.9, tone: 6000 * 0.1 ** (near / 900), dx: miner.pos.x - me.x });

    // A missile on its way here.
    let shot: Vec | null = null, off = 800;
    for (const q of game.projectiles) {
      if (q.kind !== 'missile' || q.dead || q.target !== p) continue;
      const d = gap(q.pos, me);
      if (d < off) {
        off = d;
        shot = q.pos;
      }
    }
    if (shot) m.loop('missile', 'thrust', { gain: 0.42 / (1 + (off / 220) ** 1.6), rate: 1.75 - 0.4 * (off / 800), tone: 12000 * 0.1 ** (off / 800), dx: shot.x - me.x });

    let port: { at: Vec; d: number } | null = null;
    for (const st of game.stations) {
      const d = Math.max(0, gap(st.pos, me) - st.radius);
      if (d < 1500 && (!port || d < port.d)) port = { at: st.pos, d };
    }
    if (port) m.loop('station', 'station', { gain: 0.26 / (1 + (port.d / 300) ** 1.7), tone: 5000 * 0.1 ** (port.d / 1500), dx: (port.at.x - me.x) * clamp(port.d / 300), tau: 0.3 });

    for (const s of game.explore.active) {
      const d = gap(s.pos, me), dx = s.pos.x - me.x;
      if (s.kind === 'storm' && d < s.radius + 900) {
        const out = Math.max(0, d - s.radius) / 900; // 0 anywhere inside it
        m.loop('storm', 'storm', { gain: 0.5 * (1 - out) ** 2, tone: 900 + 15000 * (1 - out) ** 3, dx: dx * out, tau: 0.4 });
      } else if (s.kind === 'well' && d < s.radius * 1.9) {
        const u = 1 - d / (s.radius * 1.9);
        m.loop('well', 'well', { gain: 0.75 * u ** 1.6, rate: 0.85 + 0.35 * u, tone: 500 + 8000 * u * u, dx, tau: 0.3 });
      } else if (s.kind === 'beacon' && d < 1400) {
        m.loop('beacon', 'beacon', { gain: 0.34 / (1 + (d / 380) ** 1.9), tone: 9000 * 0.12 ** (d / 1400), dx, tau: 0.3 });
      }
    }

    // How closed in it is here, and whether there's a wreck to creak.
    if (t > this.lookAt || t < this.lookAt - 1) {
      this.lookAt = t + 0.25;
      this.wreck = null;
      let shut = 0;
      for (const r of game.rocks) {
        const d = gap(r.pos, me);
        if (d < 480) {
          shut += r.radius / Math.max(70, d);
          if (r.kind === 'wreck') this.wreck = r.pos;
        }
      }
      this.rocks = clamp(shut * 0.45);
    }
    if (this.place === 'hollow') this.wreck ??= { x: me.x + rand(-600, 600), y: me.y + rand(-600, 600) };
    if (!this.wreck || this.danger > 1) this.creakAt = Math.max(this.creakAt, t + 2);
    else if (t > this.creakAt || t < this.creakAt - 40) {
      if (t > this.creakAt) m.play('creak', { at: this.wreck, level: rand(0.5, 1) });
      this.creakAt = t + rand(9, 24);
    }
  }

  /**
   * How much trouble the player is in, for the score. It rises at once and falls after a while, so the music doesn't
   * flicker as ships circle.
   */
  private judge(game: Game, p: Ship, dt: number, m: Mixer): void {
    let foe: Ship | null = null, near = 1900, against = 0, hunting = false;
    if (!p.dead && !game.dockedAt) {
      for (const s of game.ships) {
        if (s === p || s.dead || s.routed || !game.rep.hostile('player', s.faction)) continue;
        const d = gap(s.pos, p.pos) - s.stats.radius * 0.5;
        if (d < 950 && s.stats.dps > 0) against += s.design.length;
        // Long guns start a fight before anyone is close.
        if (d < 1900 && s.lastAttacker?.faction === 'player' && game.time - s.lastAttackedAt < 4) hunting = true;
        if (d < near) {
          near = d;
          foe = s;
        }
      }
    }
    let now: Danger = 0;
    if (!p.dead && !game.dockedAt && game.time - p.lastAttackedAt < 4) now = 2;
    if (foe) now = now || hunting || (near < 720 && foe.stats.dps > 0) ? 2 : 1;
    if (now === 2 && (p.hull < p.stats.maxHull * 0.5 || against > p.design.length * 1.2 || (foe && foe.design.length > 7 && foe.hull < foe.stats.maxHull * 0.4))) now = 3;
    if (now >= this.danger) {
      // A Reaver that finds you makes sure you know.
      if (now >= 2 && this.danger < 2 && foe?.faction === 'reavers' && game.time - this.horn > 45) {
        this.horn = game.time;
        m.play('contact', { at: foe.pos });
      }
      this.danger = now;
      this.eased = 0;
      return;
    }
    if (!game.paused || game.dockedAt) this.eased += dt;
    if (this.eased > (!foe || p.dead ? 0.6 : 5)) this.danger = now;
  }
}
