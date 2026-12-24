import type { Vec } from '../../core/vec';
import type { FloatText, ParticleKind } from '../../game/entities';
import type { Game } from '../../game/game';
import type { Ship } from '../../game/ship';
import { rgb } from '../colors';
import { show } from '../show';

/**
 * Stands in for game/fx.ts. The rules ask for particles where something happens; here the show gets told what it
 * was instead, and draws it its own way. Which call means what follows from the numbers the live game passes.
 */

const STILL: Vec = { x: 0, y: 0 };

/** Single particles: the show has its own for all of them. */
export function emit(_game: Game, _kind: ParticleKind, _pos: Vec, _vel: Vec, _life: number, _color: string, _size: number, _drag = 1.5, _spin = 0): void {
  // Nothing.
}

export function burst(_game: Game, pos: Vec, color: string, count: number, speed: number, life: number, size: number, baseVel: Vec = STILL): void {
  if (show.quiet) return;
  if (life === 0.12) return; // a gun fires: the show sees the new round
  if (life === 0.25 || color === '#ffb27a') return; // a round or a beam lands: `flash` and damageShip tell more
  if (color === '#a89a8a') return show.chipped(pos, true, count < 3);
  if (color === '#9fb3c8') return show.chipped(pos, false, false);
  if (life === 1.2 && size === 4) return; // a rock breaks up: `crumbleRock`
  if (color === '#fff3b0') return; // lightning: the show sees the bolt
  show.spray(pos, rgb(color), count, speed, life, baseVel);
}

export function flash(_game: Game, pos: Vec, color: string, size: number, life = 0.12, baseVel: Vec = STILL): void {
  if (show.quiet || life === 0.08 || life === 0.1) return;
  if (life === 0.15) return show.touch(pos);
  // A missile shot down, or out of fuel.
  show.boom(pos, baseVel, Math.max(7, size * 0.45), 2.4);
  void color;
}

export function smoke(_game: Game, pos: Vec, size: number, life: number, baseVel: Vec = STILL): void {
  if (show.quiet || size === 4.5 || size === 9 || size === 8) return; // missiles have their own trails and blasts
  show.puff(pos, size, life, baseVel);
}

export function explosion(_game: Game, pos: Vec, magnitude: number, baseVel: Vec = STILL): void {
  if (show.quiet) return;
  if (magnitude < 1) return show.burstAt(pos, baseVel);
  show.boom(pos, baseVel, 14 + magnitude * 7, 5);
}

/** Wounded ships: the show looks at them itself. */
export function shipDamageFx(_game: Game, _ship: Ship, _dt: number): void {
  // Nothing.
}

export function jettisonFx(_game: Game, pos: Vec, color: string, amount: number, baseVel: Vec, dir: Vec): void {
  show.vent(pos, rgb(color), amount, baseVel, dir);
}

/**
 * Things coming aboard are counted up in one number per kind, which stays put while it counts and then floats away. A
 * "+1" for each of them would be a heap nobody can read.
 */
class Count implements FloatText {
  readonly pos: Vec;
  readonly maxLife = 1.4;
  text = '';
  life = 0;
  private n = 0;
  private y: number;

  /** `lift`: how far it has to stand above the others that are counting. */
  constructor(readonly what: string, readonly color: string, at: Vec, readonly row: number, lift: number) {
    const me = this;
    this.y = at.y - 20;
    this.pos = { x: at.x, get y() { return me.y - lift; }, set y(v) { if (me.life < 0.95) me.y = v + lift; } }; // the game lifts all texts
  }

  add(n: number, at: Vec): void {
    this.n += n;
    this.text = `+${this.n} ${this.what}`;
    this.life = this.maxLife;
    this.pos.x += (at.x - this.pos.x) * 0.3;
    this.y += (at.y - 20 - this.y) * 0.3;
  }
}

export function floatText(game: Game, pos: Vec, text: string, color: string): void {
  const more = /^\+(\d+) (.+)$/.exec(text);
  if (!more) return void game.texts.push({ pos: { x: pos.x, y: pos.y - 20 }, text, color, life: 1.4, maxLife: 1.4 });
  const counts = game.texts.filter((t) => t instanceof Count), rows = counts.map((c) => c.row);
  let count = counts.find((c) => c.what === more[2] && c.life > 0.4);
  if (!count) {
    let row = 0;
    while (rows.includes(row)) row++;
    game.texts.push((count = new Count(more[2], color, pos, row, (row * 17) / game.camera.zoom)));
  }
  count.add(Number(more[1]), pos);
}
