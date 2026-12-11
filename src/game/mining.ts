import { audio } from '../audio/audio';
import { coarse } from '../core/platform';
import { rng } from '../core/rng';
import { Vec, add, fromAngle, norm, scale, sub } from '../core/vec';
import { carveRock, crumbleRock, rockProfile } from '../render/rockArt';
import { PROFILE_N, type PieceRef, type Rock, type RockKind, type Scar } from './entities';
import { burst, emit } from './fx';
import type { Game } from './game';
import type { Ship } from './ship';
import { RESOURCE_INFO, type CargoResource } from './types';

/*
 * What mining looks like. A rock's sprite is cut as it's mined (render/rockArt.ts carves each Scar): chips with
 * the rock's own texture fly off the cut, the laser follows the cut surface in, sparks and grit spray off the
 * face, each unit mined streaks into the ship, and a mined-out rock breaks into tumbling pieces. The rock still
 * shrinks as it empties (Rock.radius); the cuts happen on top of that.
 */

const TAU = Math.PI * 2;

/** Cuts over a rock's life, give or take (they follow the share of its resource mined). */
const CUTS_PER_LIFE = 20;

const SPARKS: Record<RockKind, string[]> = {
  asteroid: ['#fff1c8', '#ffc46b', '#ff8a3a'],
  crystal: ['#e8ffff', '#8ff4ff', '#5fd6e8'],
  wreck: ['#ffffff', '#fff1c8', '#ffd28a', '#ff9a3a'],
};
const GRIT: Record<RockKind, string[]> = {
  asteroid: ['#6b5a4a', '#8a7360', '#4f443a', '#a08468'],
  crystal: ['#5fd6e8', '#2a8fa6', '#3a4450', '#9ff6ff'],
  wreck: ['#4a4f58', '#5c626c', '#6d6256', '#3a3e46', '#8a8f98'],
};
const DUST: Record<RockKind, string> = { asteroid: '#7a6655', crystal: '#56626f', wreck: '#4a4c52' };

/** A whole number of events for a rate of `x` this frame (the fraction becomes a chance). */
function count(x: number): number {
  const n = Math.floor(x);
  return n + (rng.chance(x - n) ? 1 : 0);
}

/** The surface radius (sprite space) at a sprite-space angle, from a profile. */
function profileAt(prof: Float32Array, a: number): number {
  const f = ((((a / TAU) % 1) + 1) % 1) * PROFILE_N - 0.5;
  const i = Math.floor(f);
  const t = f - i;
  return prof[(i + PROFILE_N) % PROFILE_N] * (1 - t) + prof[(i + 1) % PROFILE_N] * t;
}

/** World point to the rock's sprite space (unrotated, at full size). */
function toLocal(rock: Rock, p: Vec): [number, number] {
  const k = rock.radius / rock.baseRadius;
  const x = p.x - rock.pos.x;
  const y = p.y - rock.pos.y;
  const c = Math.cos(rock.angle);
  const s = Math.sin(rock.angle);
  return [(x * c + y * s) / k, (-x * s + y * c) / k];
}

function toWorld(rock: Rock, x: number, y: number): Vec {
  const k = rock.radius / rock.baseRadius;
  const c = Math.cos(rock.angle);
  const s = Math.sin(rock.angle);
  return { x: rock.pos.x + (x * c - y * s) * k, y: rock.pos.y + (x * s + y * c) * k };
}

/**
 * How far along a ray (origin + dir * t, t from t0 to t1) it meets the rock's actual surface, cuts included.
 * Null if the rock's profile isn't known yet (its sprite hasn't been made) or the ray misses.
 */
export function rockSurface(rock: Rock, origin: Vec, dir: Vec, t0: number, t1: number): number | null {
  const prof = rockProfile(rock);
  if (!prof) return null;
  const inside = (t: number) => {
    const [x, y] = toLocal(rock, { x: origin.x + dir.x * t, y: origin.y + dir.y * t });
    return Math.hypot(x, y) <= profileAt(prof, Math.atan2(y, x));
  };
  if (inside(t0)) return t0;
  const step = Math.max(0.75, rock.radius * 0.025);
  for (let t = t0 + step; t <= t1 + step * 0.5; t += step) {
    if (!inside(t)) continue;
    let lo = t - step;
    let hi = t;
    for (let i = 0; i < 5; i++) {
      const m = (lo + hi) / 2;
      if (inside(m)) hi = m;
      else lo = m;
    }
    return hi;
  }
  return null;
}

/** Lower the profile wherever a cut (circle at x, y of radius r, sprite space) breaks through the outer surface. */
function lowerProfile(prof: Float32Array, x: number, y: number, r: number): void {
  const d = Math.hypot(x, y);
  if (d <= r) return;
  const phi = Math.atan2(y, x);
  const half = Math.asin(r / d);
  const i0 = Math.floor(((phi - half) / TAU) * PROFILE_N - 0.5);
  const i1 = Math.ceil(((phi + half) / TAU) * PROFILE_N - 0.5);
  for (let i = i0; i <= i1; i++) {
    const j = ((i % PROFILE_N) + PROFILE_N) % PROFILE_N;
    const dl = ((i + 0.5) / PROFILE_N) * TAU - phi;
    const side = d * Math.sin(dl);
    if (Math.abs(side) >= r) continue;
    const mid = d * Math.cos(dl);
    const h = Math.sqrt(r * r - side * side);
    if (mid + h >= prof[j] && mid - h < prof[j]) prof[j] = Math.max(0, mid - h);
  }
}

/** A tumbling piece of rock or wreck (an image cut from its sprite), starting exactly where it was cut from. */
function emitPiece(game: Game, pos: Vec, vel: Vec, piece: PieceRef, rot: number, spin: number, life: number): void {
  game.particles.push({ pos, vel, life, maxLife: life, color: '', size: 0, drag: 0.2, kind: 'piece', piece, rot, spin });
}

/** One cut into the rock near where the beam (along `dir`) meets it at `hit`, with the chip it knocks loose. */
function cut(game: Game, rock: Rock, hit: Vec, dir: Vec): void {
  const prof = rock.profile;
  const prof0 = rock.profile0;
  if (!prof || !prof0) return;
  const R = rock.baseRadius;
  const big = rng.chance(0.2);
  const r = Math.min(big ? 22 : 15, Math.max(4.5, R * rng.range(0.12, 0.17) * (big ? 1.45 : 1))) * (coarse ? 1.1 : 1);
  const [hx, hy] = toLocal(rock, hit);
  const rho = Math.max(1, Math.hypot(hx, hy));
  const ac = Math.atan2(hy, hx);
  // How deep this spot already is (0 untouched, 1 cut to the middle). Deep spots get wider, shallower cuts, so
  // the laser chews away a face of the rock instead of boring a tunnel into it.
  const depth = Math.max(0, 1 - profileAt(prof, ac) / Math.max(1, profileAt(prof0, ac)));
  const a = ac + rng.range(-1, 1) * ((0.8 * r + depth * R * 1.4) / rho);
  const surf = profileAt(prof, a);
  const bite = r * rng.range(0.55, 0.85) * Math.max(0.3, 1 - depth / 0.5);
  // The centre sits outside the surface, so only a cap `bite` deep comes off.
  const cr = surf + r - bite;
  const sc: Scar = { x: Math.cos(a) * cr, y: Math.sin(a) * cr, r, seed: rng.int(1, 2 ** 30), t: game.time };
  rock.scars.push(sc);
  lowerProfile(prof, sc.x, sc.y, r * 0.85);
  const piece = carveRock(rock, sc);
  const at = toWorld(rock, sc.x, sc.y);
  const out = norm(sub(toWorld(rock, Math.cos(a) * surf, Math.sin(a) * surf), rock.pos));
  if (piece) {
    const v = add(add(rock.vel, scale(out, rng.range(30, 75))), add(scale(dir, -rng.range(0, 25)), fromAngle(rng.range(0, TAU), rng.range(0, 18))));
    emitPiece(game, at, v, piece, rock.angle, rng.range(-3, 3), rng.range(1.4, 2.4));
  }
  if (big) audio.sfxAt(rock.kind === 'wreck' ? 'hit_hull' : 'hit_rock', at, 0.3);
}

/**
 * The player's laser is eating into `rock` at `hit` (on its surface), travelling along `dir`. `share` is the
 * part of the rock's resource mined this frame; cuts follow it, so a rock is chewed up as it empties.
 */
export function mineCut(game: Game, rock: Rock, hit: Vec, dir: Vec, share: number): void {
  rock.carve += share * CUTS_PER_LIFE * (coarse ? 0.75 : 1);
  let guard = 0;
  while (rock.carve >= 1 && guard++ < 4) {
    rock.carve -= 1;
    cut(game, rock, hit, dir);
  }
}

/** Sparks, grit, dust and embers where a mining beam meets rock. `strong` for the player's beam. */
export function beamContactFx(game: Game, rock: Rock, hit: Vec, dir: Vec, dt: number, strong: boolean): void {
  const out = norm(sub(hit, rock.pos));
  const n = norm(add(scale(out, 0.65), scale(dir, -0.35)));
  const face = Math.atan2(n.y, n.x);
  const k = strong ? 1 : 0.4;
  const base = rock.vel;
  for (let i = count(dt * 38 * k); i > 0; i--) {
    const v = add(base, fromAngle(face + rng.range(-1.1, 1.1), rng.range(60, 230)));
    emit(game, 'spark', hit, v, rng.range(0.12, 0.38), rng.pick(SPARKS[rock.kind]), rng.range(1, 2), 2.5);
  }
  for (let i = count(dt * 14 * k); i > 0; i--) {
    const v = add(base, fromAngle(face + rng.range(-0.9, 0.9), rng.range(30, 120)));
    emit(game, 'debris', hit, v, rng.range(0.7, 1.4), rng.pick(GRIT[rock.kind]), rng.range(0.7, 1.6), 0.6, rng.range(-12, 12));
  }
  for (let i = count(dt * 6 * k); i > 0; i--) {
    const v = add(add(base, scale(n, rng.range(8, 30))), fromAngle(rng.range(0, TAU), rng.range(2, 10)));
    emit(game, 'dust', hit, v, rng.range(0.8, 1.5), DUST[rock.kind], rng.range(5, 9), 0.9);
  }
  if (rock.kind !== 'crystal') {
    for (let i = count(dt * 3 * k); i > 0; i--) {
      emit(game, 'ember', hit, add(base, fromAngle(face + rng.range(-1, 1), rng.range(20, 70))), rng.range(0.5, 1.1), '#ff7a2a', rng.range(0.8, 1.4), 1.2);
    }
  }
}

/** A unit of mined resource streaking from the cut into the ship's hold. */
export function nugget(game: Game, from: Vec, res: CargoResource, ship: Ship): void {
  const life = 1.4;
  game.particles.push({
    pos: { ...from },
    vel: add(ship.vel, fromAngle(rng.range(0, TAU), rng.range(40, 100))),
    life,
    maxLife: life,
    color: RESOURCE_INFO[res].color,
    size: rng.range(1.8, 2.6),
    drag: 0,
    kind: 'nugget',
    home: ship,
  });
}

/** A mined-out rock breaks up: what's left splits into tumbling pieces, with a dust cloud, grit and sparks. */
export function crumble(game: Game, rock: Rock): void {
  const pieces = crumbleRock(rock, rock.kind === 'wreck' ? 5 : rng.int(4, 6));
  if (!pieces.length) {
    burst(game, rock.pos, DUST[rock.kind], 18, 90, 1.2, 4);
    return;
  }
  for (const p of pieces) {
    const at = toWorld(rock, p.x, p.y);
    const d = sub(at, rock.pos);
    const out = d.x || d.y ? norm(d) : fromAngle(p.a + rock.angle, 1);
    const v = add(add(rock.vel, scale(out, rng.range(18, 55))), fromAngle(rng.range(0, TAU), rng.range(0, 12)));
    emitPiece(game, at, v, p.piece, rock.angle, rng.range(-1.2, 1.2), rng.range(2.6, 4));
  }
  const R = rock.radius;
  for (let i = 0; i < 10; i++) {
    const p = add(rock.pos, fromAngle(rng.range(0, TAU), rng.range(0, R * 0.6)));
    emit(game, 'dust', p, add(scale(rock.vel, 0.8), fromAngle(rng.range(0, TAU), rng.range(6, 26))), rng.range(1.5, 2.6), DUST[rock.kind], rng.range(10, 18) * (R / 50 + 0.5), 0.7);
  }
  for (let i = 0; i < 22; i++) {
    emit(game, 'debris', rock.pos, add(rock.vel, fromAngle(rng.range(0, TAU), rng.range(40, 150))), rng.range(1, 2.2), rng.pick(GRIT[rock.kind]), rng.range(0.8, 2), 0.5, rng.range(-10, 10));
  }
  for (let i = 0; i < (rock.kind === 'wreck' ? 18 : 10); i++) {
    emit(game, 'spark', rock.pos, add(rock.vel, fromAngle(rng.range(0, TAU), rng.range(60, 200))), rng.range(0.2, 0.5), rng.pick(SPARKS[rock.kind]), rng.range(1, 2), 2.2);
  }
}

/** Roughly on screen (for effects only worth making where they can be seen). */
export function inView(game: Game, p: Vec, margin = 120): boolean {
  const c = game.camera;
  return Math.abs(p.x - c.pos.x) * c.zoom < c.w / 2 + margin && Math.abs(p.y - c.pos.y) * c.zoom < c.h / 2 + margin;
}
