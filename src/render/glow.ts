import { hex, makeCanvas, mix, rgb, type RGB } from './noise';

const cache = new Map<string, HTMLCanvasElement>();

/** A soft radial glow sprite (white-hot centre fading through `color`). Draw with 'lighter'. */
export function glowSprite(color: string, hot = 0.5): HTMLCanvasElement {
  const key = `${color}|${hot}`;
  let c = cache.get(key);
  if (c) return c;
  const S = 128;
  const [cv, g] = makeCanvas(S, S);
  const col: RGB = color.startsWith('#') ? hex(color) : [255, 255, 255];
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, rgb(mix(col, [255, 255, 255], hot), 1));
  grad.addColorStop(0.12, rgb(mix(col, [255, 255, 255], hot * 0.5), 0.85));
  grad.addColorStop(0.35, rgb(col, 0.35));
  grad.addColorStop(0.7, rgb(col, 0.08));
  grad.addColorStop(1, rgb(col, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  cache.set(key, cv);
  c = cv;
  return c;
}

/** Draw a glow centred at x,y with the given radius. Caller sets globalCompositeOperation. */
export function drawGlow(ctx: CanvasRenderingContext2D, color: string, x: number, y: number, r: number, alpha = 1, hot = 0.5): void {
  if (alpha <= 0.002 || r <= 0) return;
  const a = ctx.globalAlpha;
  ctx.globalAlpha = a * Math.min(1, alpha);
  ctx.drawImage(glowSprite(color, hot), x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = a;
}

const dust = new Map<string, HTMLCanvasElement>();

/** A soft puff of dust in a given colour (rock dust off a mining cut), for normal blending. */
export function dustSprite(color: string): HTMLCanvasElement {
  let cv = dust.get(color);
  if (cv) return cv;
  const S = 48;
  const [c, g] = makeCanvas(S, S);
  const col = hex(color);
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, rgb(col, 0.6));
  grad.addColorStop(0.5, rgb(col, 0.28));
  grad.addColorStop(1, rgb(col, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  dust.set(color, c);
  cv = c;
  return cv;
}

/** Soft smoke puff sprite (grey, normal blending). */
let smoke: HTMLCanvasElement | null = null;
export function smokeSprite(): HTMLCanvasElement {
  if (smoke) return smoke;
  const S = 64;
  const [cv, g] = makeCanvas(S, S);
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(70,72,80,0.55)');
  grad.addColorStop(0.5, 'rgba(50,52,60,0.3)');
  grad.addColorStop(1, 'rgba(40,42,50,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  smoke = cv;
  return cv;
}
