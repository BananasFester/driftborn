/**
 * Renders the app icon from the game's own art. Not part of the build: tools/make-icons.sh
 * opens this page in headless Chrome (via the dev server) and screenshots it.
 *   icon.html?size=512            regular icon
 *   icon.html?size=512&maskable=1 ship kept inside the central safe zone (Android crops to shapes)
 */
import { Camera } from '../src/core/camera';
import type { ModuleCell } from '../src/game/ship';
import { drawGlow } from '../src/render/glow';
import { drawShipArt } from '../src/render/shipArt';
import { drawSpace, drawVignette } from '../src/render/spaceArt';

const params = new URLSearchParams(location.search);
const size = Number(params.get('size') ?? 512);
const maskable = params.has('maskable');

// Paint at 1024 and scale down, so small icons keep the same composition.
const W = 1024;
const scene = document.createElement('canvas');
scene.width = scene.height = W;
const g = scene.getContext('2d')!;
g.imageSmoothingQuality = 'high';

const cam = new Camera();
cam.w = cam.h = W;
cam.pos = { x: -260, y: 140 };
drawSpace(g, cam, 0.4);

// A built-out ship: guns forward, miner on the bow, three engines aft.
const ship: ModuleCell[] = [
  { x: 0, y: 0, type: 'core' },
  { x: 1, y: 0, type: 'hull' },
  { x: 2, y: 0, type: 'miner' },
  { x: -1, y: 0, type: 'reactor' },
  { x: -2, y: 0, type: 'thruster' },
  { x: 0, y: -1, type: 'hull' },
  { x: 1, y: -1, type: 'blaster' },
  { x: -1, y: -1, type: 'cargo' },
  { x: -2, y: -1, type: 'thruster' },
  { x: 0, y: 1, type: 'hull' },
  { x: 1, y: 1, type: 'blaster' },
  { x: -1, y: 1, type: 'cargo' },
  { x: -2, y: 1, type: 'thruster' },
  { x: 0, y: -2, type: 'shield' },
  { x: 0, y: 2, type: 'armor' },
];

const k = (maskable ? 3.4 : 4.9) * (W / 1024);
g.save();
g.translate(W * 0.51, W * 0.52);
g.rotate(-0.62);
g.scale(k, k);
// Soft light behind the hull so the silhouette reads on a small icon.
g.globalCompositeOperation = 'lighter';
drawGlow(g, '#3d86b0', 0, 0, 95, 0.35, 0.2);
g.globalCompositeOperation = 'source-over';
drawShipArt(g, ship, 'player', { time: 0.7, thrust: 1, aim: { x: 200, y: -30 } });
g.restore();
drawVignette(g, W, W);

const out = document.getElementById('c') as HTMLCanvasElement;
out.width = out.height = size;
const o = out.getContext('2d')!;
o.imageSmoothingQuality = 'high';
o.drawImage(scene, 0, 0, size, size);
document.title = 'ready';
