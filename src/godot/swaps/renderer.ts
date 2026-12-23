import type { Game } from '../../game/game';
import { show } from '../show';
import { title } from '../title';
import { yard } from '../yard';
import { asked } from './shipArt';

/** Build mode asks for the system's font by name; its labels should look like the rest. */
function oxanium(ctx: CanvasRenderingContext2D): void {
  const font = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'font')!;
  Object.defineProperty(ctx, 'font', { get: () => font.get!.call(ctx), set: (v: string) => font.set!.call(ctx, v.replace('"Segoe UI"', 'Oxanium, "Segoe UI"')) });
}
let dressed: CanvasRenderingContext2D | null = null;

/** Stands in for render/renderer.ts: works out what there is to draw, and leaves the drawing to Godot. */
export function render(game: Game, dt: number): void {
  if (game.panel !== 'build') yard.close();
  if (!game.started) return title.frame(game, dt);
  title.close();
  if (game.panel !== 'build') return show.frame(game, dt);
  const { ctx, camera } = game;
  if (ctx !== dressed) oxanium((dressed = ctx));
  // Build mode still draws its own grid and labels over the picture, but not the dark sheet it lays over the world
  // first: that would cover the ship.
  const rect = ctx.fillRect;
  ctx.fillRect = (x, y, w, h) => {
    if (w < camera.w || h < camera.h) rect.call(ctx, x, y, w, h);
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, game.canvas.width, game.canvas.height);
  asked.length = 0;
  try {
    game.ui.build.render(ctx);
  } finally {
    ctx.fillRect = rect;
  }
  yard.frame(game, asked, dt);
}
