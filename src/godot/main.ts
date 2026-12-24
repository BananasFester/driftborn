import './page';
import '../style.css';
import './look.css';
import { BALANCE } from '../game/balance';
import { SAVE_KEY } from '../game/constants';
import { MODULES } from '../game/modules';
import { spawnShip } from '../game/spawner';
import { sitesNear } from '../game/universe';
import { dress } from './dress';
import { Link } from './link';
import { Live } from './live';
import { show } from './show';
import { audio } from './swaps/audio';
import { zooming } from './zoom';

/**
 * The game with Godot as its painter. The rules and the interface are the live game's own code, with stand-ins for what
 * it draws and plays (swaps/). Godot runs in the canvas underneath and asks for a frame at a time (link.ts).
 * See docs/GODOT.md.
 */

interface EngineClass {
  new (config: object): { startGame(options: object): Promise<void> };
  getMissingFeatures(options: object): string[];
}
declare global {
  interface Window {
    Engine: EngineClass;
    link: Link;
  }
}

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const bar = document.querySelector<HTMLElement>('#bar i')!, note = $('note'), load = $('loading');

/** The preview keeps its own save. The first time, it starts from a copy of the live game's, if there is one here. */
function borrowSave(): void {
  try {
    const live = localStorage.getItem('driftborn.save.v1');
    if (live && SAVE_KEY !== 'driftborn.save.v1' && !localStorage.getItem(SAVE_KEY)) localStorage.setItem(SAVE_KEY, live);
  } catch {
    // Storage is off: there's nothing to copy.
  }
}

async function start(): Promise<void> {
  audio.init();
  borrowSave();
  // Letters over the world are drawn from this font too (ink.ts): it has to be there first.
  await Promise.race([Promise.all([400, 600, 700].map((w) => document.fonts.load(`${w} 13px Oxanium`))), new Promise((r) => setTimeout(r, 2500))]);
  const game = new Live($('game') as HTMLCanvasElement);
  dress(game);
  zooming(game);
  audio.watch(game);
  const link = (window.link = new Link(game));
  Object.assign(window, { game, audio, show, balance: BALANCE, modules: MODULES, spawnShip, sitesNear }); // for the console, and tools/godot/
  link.onready = () => {
    load.style.opacity = '0';
    load.style.pointerEvents = 'none';
    audio.ready();
    setTimeout(() => load.remove(), 600);
  };
  const engine = (await (await fetch('engine.json', { cache: 'no-cache' })).json()) as { script: string; config: object };
  await new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = engine.script;
    s.onload = ok;
    s.onerror = () => fail(new Error('a file is missing'));
    document.head.append(s);
  });
  const missing = window.Engine.getMissingFeatures({ threads: false });
  if (missing.length) {
    note.textContent = `This browser can't run the game. It needs: ${missing.join(', ')}`;
    return;
  }
  await new window.Engine(engine.config).startGame({
    canvas: $('canvas'),
    onProgress: (now: number, all: number) => {
      if (all) bar.style.width = `${(now / all) * 100}%`;
    },
  });
}

start().catch((e: unknown) => {
  note.textContent = `The game didn't start: ${e instanceof Error ? e.message : String(e)}`;
  console.error(e);
});
