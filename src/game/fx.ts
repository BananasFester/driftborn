import { Vec, fromAngle, add, scale } from '../core/vec';
import { rng } from '../core/rng';
import type { ParticleKind } from './entities';
import type { Game } from './game';
import type { Ship } from './ship';

export function emit(game: Game, kind: ParticleKind, pos: Vec, vel: Vec, life: number, color: string, size: number, drag = 1.5, spin = 0): void {
  game.particles.push({ pos: { ...pos }, vel, life, maxLife: life, color, size, drag, kind, rot: rng.range(0, Math.PI * 2), spin });
}

export function burst(
  game: Game,
  pos: Vec,
  color: string,
  count: number,
  speed: number,
  life: number,
  size: number,
  baseVel: Vec = { x: 0, y: 0 },
): void {
  for (let i = 0; i < count; i++) {
    const v = add(fromAngle(rng.range(0, Math.PI * 2), rng.range(speed * 0.2, speed)), baseVel);
    emit(game, 'spark', pos, v, rng.range(life * 0.5, life), color, rng.range(size * 0.5, size));
  }
}

/** Bright flash where a weapon fires or a round lands. */
export function flash(game: Game, pos: Vec, color: string, size: number, life = 0.12, baseVel: Vec = { x: 0, y: 0 }): void {
  emit(game, 'flash', pos, { ...baseVel }, life, color, size, 0);
}

export function smoke(game: Game, pos: Vec, size: number, life: number, baseVel: Vec = { x: 0, y: 0 }): void {
  emit(game, 'smoke', pos, add(fromAngle(rng.range(0, Math.PI * 2), rng.range(5, 25)), baseVel), life * rng.range(0.7, 1.2), '#444', size * rng.range(0.7, 1.3), 0.8);
}

export function explosion(game: Game, pos: Vec, magnitude: number, baseVel: Vec = { x: 0, y: 0 }): void {
  const m = Math.max(1, magnitude);
  const n = Math.min(60, 10 + m * 3);
  flash(game, pos, '#fff2d0', 30 + m * 7, 0.25, baseVel);
  flash(game, pos, '#ff9a3a', 45 + m * 9, 0.5, baseVel);
  emit(game, 'ring', pos, { ...baseVel }, 0.45 + m * 0.03, '#ffd6a0', 30 + m * 10, 0);
  // Fireball lobes.
  for (let i = 0; i < Math.min(10, 3 + m); i++) {
    const p = add(pos, fromAngle(rng.range(0, Math.PI * 2), rng.range(0, 6 + m * 2)));
    flash(game, p, rng.pick(['#ffb04a', '#ff7a2a', '#ffd07a']), rng.range(14, 24) + m * 2, rng.range(0.35, 0.7), add(baseVel, fromAngle(rng.range(0, Math.PI * 2), rng.range(10, 40))));
  }
  for (let i = 0; i < n; i++) {
    emit(game, 'spark', pos, add(fromAngle(rng.range(0, Math.PI * 2), rng.range(80, 240 + m * 12)), baseVel), rng.range(0.25, 0.8), rng.pick(['#fff4c2', '#ffc46b', '#ff8a3a']), rng.range(1.5, 3), 2.2);
  }
  for (let i = 0; i < Math.min(30, 4 + m * 2); i++) {
    emit(game, 'debris', pos, add(fromAngle(rng.range(0, Math.PI * 2), rng.range(30, 130)), baseVel), rng.range(1.5, 3.5), rng.pick(['#4a4f58', '#5c626c', '#3a3e46', '#6d6256']), rng.range(1.5, 4), 0.4, rng.range(-8, 8));
  }
  for (let i = 0; i < Math.min(16, 3 + m); i++) {
    emit(game, 'ember', pos, add(fromAngle(rng.range(0, Math.PI * 2), rng.range(20, 90)), baseVel), rng.range(1, 2.5), '#ff7a2a', rng.range(1, 2), 0.8);
  }
  for (let i = 0; i < Math.min(14, 3 + m); i++) smoke(game, add(pos, fromAngle(rng.range(0, Math.PI * 2), rng.range(0, 10))), 16 + m * 2, 2.2, { x: baseVel.x * 0.5, y: baseVel.y * 0.5 });
}

/** Burning ships trail smoke and spit sparks, and knocked-out modules smoulder. */
export function shipDamageFx(game: Game, ship: Ship, dt: number): void {
  for (let i = 0; i < Math.min(4, ship.offline.length); i++) {
    if (!rng.chance(dt * 2.5)) continue;
    const p = ship.moduleWorldPos(rng.pick(ship.offline));
    smoke(game, p, 6, 1.1, { x: ship.vel.x * 0.6, y: ship.vel.y * 0.6 });
    if (rng.chance(0.4)) emit(game, 'spark', p, add(fromAngle(rng.range(0, Math.PI * 2), rng.range(30, 90)), ship.vel), rng.range(0.15, 0.35), '#ffb46a', 1.3, 2);
  }
  const frac = ship.hull / Math.max(1, ship.stats.maxHull);
  if (frac > 0.5) return;
  const severity = 1 - frac / 0.5;
  if (!rng.chance(dt * (2 + severity * 8))) return;
  const m = rng.pick(ship.modules);
  if (!m) return;
  const p = ship.moduleWorldPos(m);
  smoke(game, p, 7 + severity * 6, 1.4, { x: ship.vel.x * 0.6, y: ship.vel.y * 0.6 });
  if (rng.chance(0.35 + severity * 0.3)) {
    for (let i = 0; i < 3; i++) emit(game, 'spark', p, add(fromAngle(rng.range(0, Math.PI * 2), rng.range(40, 120)), ship.vel), rng.range(0.15, 0.4), '#ffd28a', 1.5, 2);
  }
}

/** Cargo vented out of the hold: escaping air, and bits of the load tumbling away along `dir`. */
export function jettisonFx(game: Game, pos: Vec, color: string, amount: number, baseVel: Vec, dir: Vec): void {
  for (let i = 0; i < Math.min(24, 5 + Math.ceil(amount / 2)); i++) {
    const v = add(add(baseVel, scale(dir, rng.range(40, 120))), fromAngle(rng.range(0, Math.PI * 2), rng.range(5, 35)));
    const c = rng.chance(0.65) ? color : rng.pick(['#4a4f58', '#5c626c', '#6d6256']);
    emit(game, 'debris', pos, v, rng.range(2.5, 4.5), c, rng.range(1.5, 3.2), 0.35, rng.range(-6, 6));
  }
  for (let i = 0; i < 5; i++) smoke(game, add(pos, scale(dir, rng.range(0, 10))), 10, 1.2, add(baseVel, scale(dir, rng.range(30, 70))));
  for (let i = 0; i < 8; i++) {
    const v = add(baseVel, add(scale(dir, rng.range(60, 160)), fromAngle(rng.range(0, Math.PI * 2), rng.range(10, 40))));
    emit(game, 'spark', pos, v, rng.range(0.2, 0.5), '#d8e6f0', rng.range(1, 2), 2);
  }
}

export function floatText(game: Game, pos: Vec, text: string, color: string): void {
  game.texts.push({ pos: { x: pos.x, y: pos.y - 20 }, text, color, life: 1.4, maxLife: 1.4 });
}
