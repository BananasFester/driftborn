import { Vec, fromAngle, add } from '../core/vec';
import { rng } from '../core/rng';
import type { Game } from './game';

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
    const l = rng.range(life * 0.5, life);
    game.particles.push({ pos: { ...pos }, vel: v, life: l, maxLife: l, color, size: rng.range(size * 0.5, size), drag: 1.5 });
  }
}

export function explosion(game: Game, pos: Vec, magnitude: number, baseVel: Vec = { x: 0, y: 0 }): void {
  const n = Math.min(80, 12 + magnitude * 4);
  burst(game, pos, '#fff4c2', n * 0.3, 60 + magnitude * 12, 0.4, 4, baseVel);
  burst(game, pos, '#ffad4a', n * 0.5, 90 + magnitude * 16, 0.9, 5, baseVel);
  burst(game, pos, '#ff5a3c', n * 0.4, 120 + magnitude * 10, 1.2, 3, baseVel);
  burst(game, pos, '#5c6470', n * 0.3, 50 + magnitude * 8, 2.0, 3, baseVel);
}

export function floatText(game: Game, pos: Vec, text: string, color: string): void {
  game.texts.push({ pos: { x: pos.x, y: pos.y - 20 }, text, color, life: 1.4, maxLife: 1.4 });
}
