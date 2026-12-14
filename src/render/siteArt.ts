import type { Bolt, SiteState } from '../game/explore';
import { SITE_INFO, type Site } from '../game/universe';
import { drawGlow } from './glow';

/**
 * Sites out in the Deep that aren't rocks or stations: gravity wells, ion storms and the Cartographers' beacons.
 * Drawn live each frame from a few gradients and strokes (they're few, and most of their look is motion), in
 * world space. Light still comes from the upper left where there's a surface to light.
 */

type Ctx = CanvasRenderingContext2D;

export function drawSite(ctx: Ctx, site: Site, state: SiteState | undefined, time: number): void {
  switch (site.kind) {
    case 'well':
      drawWell(ctx, site, time);
      break;
    case 'storm':
      drawStorm(ctx, site, time);
      break;
    case 'beacon':
      drawBeacon(ctx, site, state === 'known', time);
      break;
    default:
      break;
  }
}

/** A collapsed something: a black throat ringed by a slow violet accretion swirl. */
function drawWell(ctx: Ctx, site: Site, time: number): void {
  const { x, y } = site.pos;
  const R = site.radius;
  ctx.save();
  ctx.translate(x, y);
  // Faint pull zone.
  const zone = ctx.createRadialGradient(0, 0, R * 0.1, 0, 0, R);
  zone.addColorStop(0, 'rgba(120,60,200,0.22)');
  zone.addColorStop(0.5, 'rgba(70,30,130,0.08)');
  zone.addColorStop(1, 'rgba(40,20,80,0)');
  ctx.fillStyle = zone;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();
  // Accretion arcs, faster towards the middle.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 7; i++) {
    const r = 110 + i * 55;
    const spin = time * (1.2 / (1 + i * 0.6)) + i * 1.7;
    ctx.strokeStyle = `rgba(${170 + i * 8},${110 + i * 10},255,${0.32 - i * 0.035})`;
    ctx.lineWidth = 7 - i * 0.6;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      ctx.arc(0, 0, r, spin + k * Math.PI, spin + k * Math.PI + 1.3 - i * 0.08);
      ctx.stroke();
    }
  }
  drawGlow(ctx, '#c48bff', 0, 0, 260, 0.55 + 0.1 * Math.sin(time * 2.3), 0.2);
  ctx.globalCompositeOperation = 'source-over';
  // The throat.
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, 110);
  core.addColorStop(0, 'rgba(0,0,0,1)');
  core.addColorStop(0.6, 'rgba(2,0,6,0.98)');
  core.addColorStop(0.85, 'rgba(60,20,110,0.6)');
  core.addColorStop(1, 'rgba(60,20,110,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, 110, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(230,200,255,0.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 64 + Math.sin(time * 3) * 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** A churning region of charged gas: a tinted cloud with a crackling rim. */
function drawStorm(ctx: Ctx, site: Site, time: number): void {
  const { x, y } = site.pos;
  const R = site.radius;
  ctx.save();
  ctx.translate(x, y);
  const g = ctx.createRadialGradient(0, 0, R * 0.2, 0, 0, R);
  const pulse = 0.04 * Math.sin(time * 0.8);
  g.addColorStop(0, `rgba(224,192,96,${0.14 + pulse})`);
  g.addColorStop(0.7, `rgba(90,160,170,${0.08 + pulse})`);
  g.addColorStop(1, 'rgba(60,120,140,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();
  // Slow bands of charge.
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 5; i++) {
    const r = R * (0.3 + i * 0.15);
    const a = time * 0.07 * (i % 2 ? 1 : -1) + i;
    ctx.strokeStyle = `rgba(240,220,140,${0.06 + 0.03 * Math.sin(time * 1.3 + i)})`;
    ctx.lineWidth = 30;
    ctx.beginPath();
    ctx.arc(0, 0, r, a, a + 1.6);
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
}

/** One of the Cartographers' beacons: a dark obelisk ringed by turning glyphs, pulsing as it sings. */
function drawBeacon(ctx: Ctx, site: Site, known: boolean, time: number): void {
  const { x, y } = site.pos;
  const color = SITE_INFO.beacon.color;
  ctx.save();
  ctx.translate(x, y);
  const beat = (time * 0.6) % 1;
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(ctx, color, 0, 0, 140, 0.35 + 0.25 * Math.sin(time * 2), 0.3);
  // The song, as rings going out.
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.globalAlpha = (1 - beat) * 0.5;
  ctx.beginPath();
  ctx.arc(0, 0, 60 + beat * 360, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  // Glyph ring.
  ctx.save();
  ctx.rotate(time * 0.15);
  ctx.strokeStyle = known ? 'rgba(143,227,255,0.55)' : 'rgba(143,227,255,0.3)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const cx = Math.cos(a) * 70;
    const cy = Math.sin(a) * 70;
    ctx.beginPath();
    if (i % 3 === 0) ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    else {
      ctx.moveTo(cx - 4, cy - 3);
      ctx.lineTo(cx + 4, cy + (i % 2 ? 3 : -3));
    }
    ctx.stroke();
  }
  ctx.restore();
  // Obelisk: lit facet upper left, dark facet lower right.
  const h = 46;
  const w = 13;
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.beginPath();
  ctx.moveTo(3, -h + 4);
  ctx.lineTo(w + 3, 4);
  ctx.lineTo(3, h + 4);
  ctx.lineTo(-w + 3, 4);
  ctx.fill();
  ctx.fillStyle = '#3a4250';
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(-w, 0);
  ctx.lineTo(0, h);
  ctx.fill();
  ctx.fillStyle = '#161a22';
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(w, 0);
  ctx.lineTo(0, h);
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,190,220,0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -h);
  ctx.lineTo(0, h);
  ctx.stroke();
  // Its eye.
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(ctx, color, 0, -8, 16, 0.8 + 0.2 * Math.sin(time * 5), 0.8);
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
}

/** Ion-storm lightning: a jagged bright line that fades fast. */
export function drawBolt(ctx: Ctx, b: Bolt): void {
  const steps = 7;
  const a = Math.min(1, b.life / 0.35);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const [width, alpha] of [[7, 0.25], [2.2, 0.95]] as const) {
    ctx.strokeStyle = `rgba(255,245,190,${alpha * a})`;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(b.from.x, b.from.y);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      // Same jag for both passes: seeded from the bolt's endpoints.
      const j = Math.sin((b.to.x + b.to.y) * 0.01 + i * 12.9898) * 40;
      ctx.lineTo(b.from.x + (b.to.x - b.from.x) * t + j, b.from.y + (b.to.y - b.from.y) * t - j * 0.6);
    }
    ctx.lineTo(b.to.x, b.to.y);
    ctx.stroke();
  }
  drawGlow(ctx, '#fff3b0', b.to.x, b.to.y, 60, a, 0.8);
  ctx.restore();
}
