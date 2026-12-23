import type { Game } from '../../game/game';
import { show } from '../show';

/** Stands in for render/renderer.ts: the show takes note of what there is to draw. Build mode still paints itself. */
export function render(game: Game, dt: number): void {
  show.frame(game, dt);
  if (game.started && game.panel === 'build') {
    game.ctx.setTransform(1, 0, 0, 1, 0, 0);
    game.ctx.clearRect(0, 0, game.canvas.width, game.canvas.height);
    game.ui.build.render(game.ctx);
  }
}
