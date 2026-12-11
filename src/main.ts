import './style.css';
import { Game } from './game/game';
import { initSpace } from './render/spaceArt';

const canvas = document.getElementById('game') as HTMLCanvasElement;

// Painting the backdrop takes a moment (longer on a phone), so let the loading screen
// reach the display first: two animation frames guarantees one paint in between.
requestAnimationFrame(() => requestAnimationFrame(start));

function start(): void {
  initSpace();
  const game = new Game(canvas);
  document.getElementById('loading')?.remove();

  let last = performance.now();
  function loop(now: number): void {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    game.frame(dt);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // Handy for poking at state from the dev console.
  if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
}
