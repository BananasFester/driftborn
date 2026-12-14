import { ART_SCALE, freeCanvas } from '../core/platform';
import type { Station } from '../game/entities';
import type { ModuleCell } from '../game/ship';
import type { ModuleType } from '../game/types';
import { drawGlow } from './glow';
import { hashStr, hex, makeCanvas, prng, rgb, shade, type RGB } from './noise';
import { renderStone } from './rockArt';
import { freeShipSprite, shipSpriteOnce } from './shipArt';

/** Station sprite pixels per world unit. */
const SPX = 2.2 * ART_SCALE;

type Ctx = CanvasRenderingContext2D;

interface Layer {
  base: HTMLCanvasElement;
  glow: HTMLCanvasElement;
  half: number; // half-size in world units
}

interface StationArt {
  layers: { layer: Layer; spin: number }[];
  lights: { x: number; y: number; color: string; phase: number; layer: number }[];
}

const cache = new Map<string, StationArt>();

function layer(half: number): [Layer, Ctx, Ctx] {
  const S = half * 2 * SPX;
  const [base, g] = makeCanvas(S, S);
  const [glow, e] = makeCanvas(S, S);
  for (const c of [g, e]) {
    c.setTransform(SPX, 0, 0, SPX, S / 2, S / 2);
    c.lineJoin = 'round';
  }
  return [{ base, glow, half }, g, e];
}

function metal(g: Ctx, x0: number, y0: number, x1: number, y1: number, c: RGB): CanvasGradient {
  const lg = g.createLinearGradient(x0, y0, x1, y1);
  lg.addColorStop(0, rgb(shade(c, 0.25)));
  lg.addColorStop(0.5, rgb(c));
  lg.addColorStop(1, rgb(shade(c, -0.4)));
  return lg;
}

function truss(g: Ctx, len: number, wid: number, c: RGB): void {
  // Drawn along +x from 0 to len.
  g.fillStyle = 'rgba(0,0,0,0.4)';
  g.fillRect(0.8, -wid / 2 + 0.8, len, wid);
  g.strokeStyle = rgb(shade(c, -0.55));
  g.lineWidth = 1.4;
  g.beginPath();
  g.moveTo(0, -wid / 2);
  g.lineTo(len, -wid / 2);
  g.moveTo(0, wid / 2);
  g.lineTo(len, wid / 2);
  g.stroke();
  g.strokeStyle = rgb(c);
  g.lineWidth = 0.8;
  g.stroke();
  g.strokeStyle = rgb(shade(c, -0.2));
  g.lineWidth = 0.5;
  g.beginPath();
  const step = wid * 1.1;
  for (let x = 0, up = true; x < len; x += step, up = !up) {
    g.moveTo(x, up ? -wid / 2 : wid / 2);
    g.lineTo(Math.min(len, x + step), up ? wid / 2 : -wid / 2);
  }
  g.stroke();
}

function tank(g: Ctx, x: number, y: number, r: number, c: RGB, band: RGB): void {
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.beginPath();
  g.arc(x + 1.2, y + 1.5, r, 0, Math.PI * 2);
  g.fill();
  const rg = g.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  rg.addColorStop(0, rgb(shade(c, 0.5)));
  rg.addColorStop(0.5, rgb(c));
  rg.addColorStop(1, rgb(shade(c, -0.6)));
  g.fillStyle = rg;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = rgb(band, 0.9);
  g.lineWidth = r * 0.16;
  g.beginPath();
  g.arc(x, y, r * 0.72, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = 'rgba(8,8,10,0.85)';
  g.lineWidth = 0.6;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = rgb(shade(c, -0.3));
  g.beginPath();
  g.arc(x, y, r * 0.25, 0, Math.PI * 2);
  g.fill();
}

function plate(g: Ctx, x: number, y: number, w: number, h: number, c: RGB): void {
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(x + 1, y + 1.2, w, h);
  g.fillStyle = metal(g, x, y, x + w, y + h, c);
  g.fillRect(x, y, w, h);
  g.strokeStyle = 'rgba(6,8,10,0.85)';
  g.lineWidth = 0.5;
  g.strokeRect(x, y, w, h);
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 0.4;
  g.beginPath();
  g.moveTo(x + 0.5, y + h - 0.5);
  g.lineTo(x + 0.5, y + 0.5);
  g.lineTo(x + w - 0.5, y + 0.5);
  g.stroke();
}

function lamp(e: Ctx, x: number, y: number, color: string, r = 0.8): void {
  e.fillStyle = color;
  e.shadowColor = color;
  e.shadowBlur = 10 * ART_SCALE;
  e.beginPath();
  e.arc(x, y, r, 0, Math.PI * 2);
  e.fill();
  e.shadowBlur = 0;
}

function stoneShape(seed: number, n: number, lo: number, hi: number): number[] {
  const r = prng(seed);
  return Array.from({ length: n }, () => lo + r() * (hi - lo));
}

// ---------------------------------------------------------------------------------------------

function haven(st: Station): StationArt {
  const R = st.radius;
  const steel = hex('#7d7a72');
  const paint = hex('#e3a72f');
  const rnd = prng(4242);
  const lights: StationArt['lights'] = [];

  // Outer layer: hab ring, spokes and solar arrays (rotates).
  const [ring, g, e] = layer(R * 1.5);
  for (let i = 0; i < 4; i++) {
    g.save();
    g.rotate((i / 4) * Math.PI * 2 + Math.PI / 4);
    truss(g, R * 0.84, 5, steel);
    if (i % 2 === 0) {
      // Solar mast beyond the ring.
      g.save();
      g.translate(R * 0.95, 0);
      truss(g, R * 0.48, 3, steel);
      for (let k = 0; k < 4; k++) {
        const x = 6 + k * (R * 0.105);
        for (const side of [-1, 1]) {
          const px = x;
          const py = side > 0 ? 3 : -3 - R * 0.2;
          const w = R * 0.095;
          const h = R * 0.2;
          g.fillStyle = 'rgba(0,0,0,0.5)';
          g.fillRect(px + 1, py + 1, w, h);
          const sg = g.createLinearGradient(px, py, px + w, py + h);
          sg.addColorStop(0, '#2b4f86');
          sg.addColorStop(0.45, '#14284a');
          sg.addColorStop(0.55, '#3a64a0');
          sg.addColorStop(1, '#0e1c36');
          g.fillStyle = sg;
          g.fillRect(px, py, w, h);
          g.strokeStyle = 'rgba(160,190,230,0.35)';
          g.lineWidth = 0.25;
          for (let gx = 1; gx < 3; gx++) {
            g.beginPath();
            g.moveTo(px + (w * gx) / 3, py);
            g.lineTo(px + (w * gx) / 3, py + h);
            g.stroke();
          }
          for (let gy = 1; gy < 6; gy++) {
            g.beginPath();
            g.moveTo(px, py + (h * gy) / 6);
            g.lineTo(px + w, py + (h * gy) / 6);
            g.stroke();
          }
          g.strokeStyle = '#8a8f96';
          g.lineWidth = 0.6;
          g.strokeRect(px, py, w, h);
        }
      }
      lamp(e, R * 0.48, 0, '#ff4a3a', 1.1);
      g.restore();
    }
    g.restore();
  }
  // Hab ring.
  const r0 = R * 0.78;
  const r1 = R * 0.96;
  const segs = 18;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2 + 0.025;
    const a1 = ((i + 1) / segs) * Math.PI * 2 - 0.025;
    g.beginPath();
    g.arc(0, 0, r1, a0, a1);
    g.arc(0, 0, r0, a1, a0, true);
    g.closePath();
    const am = (a0 + a1) / 2;
    const lg = g.createLinearGradient(Math.cos(am) * r0, Math.sin(am) * r0, Math.cos(am) * r1, Math.sin(am) * r1);
    const c = i % 3 === 0 ? shade(steel, 0.08) : shade(steel, -0.05 + rnd() * 0.08);
    lg.addColorStop(0, rgb(shade(c, -0.35)));
    lg.addColorStop(0.35, rgb(shade(c, 0.25)));
    lg.addColorStop(1, rgb(shade(c, -0.45)));
    g.fillStyle = lg;
    g.fill();
    g.strokeStyle = 'rgba(6,8,10,0.9)';
    g.lineWidth = 0.7;
    g.stroke();
    if (i % 4 === 0) {
      g.strokeStyle = rgb(paint, 0.95);
      g.lineWidth = 2.2;
      g.beginPath();
      g.arc(0, 0, r1 - 2, a0 + 0.04, a1 - 0.04);
      g.stroke();
    }
    // Window rows.
    for (let k = 0; k < 6; k++) {
      const a = a0 + ((k + 0.5) / 6) * (a1 - a0);
      const rr = (r0 + r1) / 2;
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr;
      g.fillStyle = '#05070a';
      g.fillRect(x - 1, y - 1, 2, 2);
      if (rnd() < 0.78) {
        e.fillStyle = rnd() < 0.85 ? '#ffe3a0' : '#9fe0ff';
        e.globalAlpha = 0.9;
        e.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
        e.globalAlpha = 0.25;
        e.fillRect(x - 1.6, y - 1.6, 3.2, 3.2);
        e.globalAlpha = 1;
      }
    }
  }
  // Docking clamps on the outside of the ring.
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    g.save();
    g.rotate(a);
    plate(g, r1 - 1, -5, 9, 10, shade(steel, -0.1));
    g.fillStyle = '#0b0d10';
    g.fillRect(r1 + 4, -3, 4, 6);
    lamp(e, r1 + 8.6, -4.2, '#ffb347');
    lamp(e, r1 + 8.6, 4.2, '#ffb347');
    g.restore();
    lights.push({ x: Math.cos(a) * (r1 + 9), y: Math.sin(a) * (r1 + 9), color: '#ffb347', phase: i * 0.25, layer: 0 });
  }

  // Inner layer: the hollowed rock with the refinery bolted on (rotates slower).
  const [core, cg, ce] = layer(R * 0.75);
  const rock = renderStone(R * 0.5, stoneShape(77, 10, 0.82, 1.08), 9001, 'ore', SPX);
  cg.drawImage(rock.cv, -rock.size / 2, -rock.size / 2, rock.size, rock.size);
  freeCanvas(rock.cv);
  freeCanvas(rock.glow);
  // Guild modules bolted around the rock.
  const pods: [number, number, number, ModuleCell[]][] = [
    [-R * 0.36, -R * 0.2, 2.6, [{ x: 0, y: 0, type: 'cargo' }, { x: 1, y: 0, type: 'cargo' }, { x: 0, y: 1, type: 'hull' }]],
    [R * 0.34, R * 0.22, -0.6, [{ x: 0, y: 0, type: 'hull' }, { x: 1, y: 0, type: 'miner' }, { x: -1, y: 0, type: 'reactor' }]],
    [-R * 0.28, R * 0.32, 1.9, [{ x: 0, y: 0, type: 'hull' }, { x: 0, y: 1, type: 'shield' }, { x: 1, y: 0, type: 'cargo' }]],
    [R * 0.3, -R * 0.32, -2.2, [{ x: 0, y: 0, type: 'hull' }, { x: 1, y: 0, type: 'hull' }, { x: 0, y: -1, type: 'cargo' }]],
  ];
  pods.forEach(([x, y, rot, cells], i) => {
    const sp = shipSpriteOnce(cells, 'guild', 700 + i);
    const k = 0.75;
    for (const [ctx, img] of [[cg, sp.base], [ce, sp.emissive]] as [Ctx, HTMLCanvasElement][]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.drawImage(img, sp.ox * k, sp.oy * k, sp.w * k, sp.h * k);
      ctx.restore();
    }
    freeShipSprite(sp);
  });
  // Refinery deck.
  cg.save();
  cg.rotate(0.2);
  const deck: [number, number][] = [];
  for (let i = 0; i < 8; i++) deck.push([Math.cos((i / 8) * Math.PI * 2 + Math.PI / 8) * R * 0.3, Math.sin((i / 8) * Math.PI * 2 + Math.PI / 8) * R * 0.3]);
  cg.beginPath();
  deck.forEach(([x, y], i) => (i ? cg.lineTo(x + 1.5, y + 2) : cg.moveTo(x + 1.5, y + 2)));
  cg.fillStyle = 'rgba(0,0,0,0.5)';
  cg.fill();
  cg.beginPath();
  deck.forEach(([x, y], i) => (i ? cg.lineTo(x, y) : cg.moveTo(x, y)));
  cg.closePath();
  cg.fillStyle = metal(cg, -R * 0.3, -R * 0.3, R * 0.3, R * 0.3, shade(steel, 0.05));
  cg.fill();
  cg.strokeStyle = '#08090b';
  cg.lineWidth = 0.8;
  cg.stroke();
  // Deck plating grid.
  cg.save();
  cg.clip();
  cg.strokeStyle = 'rgba(0,0,0,0.35)';
  cg.lineWidth = 0.4;
  for (let x = -R * 0.3; x < R * 0.3; x += 6) {
    cg.beginPath();
    cg.moveTo(x, -R * 0.3);
    cg.lineTo(x, R * 0.3);
    cg.stroke();
  }
  for (let y = -R * 0.3; y < R * 0.3; y += 6) {
    cg.beginPath();
    cg.moveTo(-R * 0.3, y);
    cg.lineTo(R * 0.3, y);
    cg.stroke();
  }
  cg.restore();
  // Ore tanks + pipes.
  const tanks: [number, number, number][] = [[-R * 0.14, -R * 0.12, R * 0.09], [R * 0.02, -R * 0.17, R * 0.07], [-R * 0.16, R * 0.1, R * 0.075]];
  cg.lineCap = 'round';
  for (const [x, y] of tanks) {
    cg.strokeStyle = '#2a2c30';
    cg.lineWidth = 2.6;
    cg.beginPath();
    cg.moveTo(x, y);
    cg.lineTo(R * 0.12, R * 0.05);
    cg.stroke();
    cg.strokeStyle = '#8a8478';
    cg.lineWidth = 1.6;
    cg.stroke();
  }
  for (const [x, y, r] of tanks) tank(cg, x, y, r, hex('#b8b0a0'), paint);
  // Smelter block with heat vents.
  plate(cg, R * 0.05, -R * 0.02, R * 0.2, R * 0.16, shade(steel, -0.15));
  for (let i = 0; i < 4; i++) {
    cg.fillStyle = '#0a0a0c';
    cg.fillRect(R * 0.07 + i * R * 0.045, R * 0.01, R * 0.025, R * 0.1);
    ce.fillStyle = '#ff7a2a';
    ce.globalAlpha = 0.75;
    ce.fillRect(R * 0.075 + i * R * 0.045, R * 0.02, R * 0.015, R * 0.08);
    ce.globalAlpha = 1;
  }
  // Landing pad.
  const px = R * 0.02, py = R * 0.2;
  cg.fillStyle = '#26282c';
  cg.beginPath();
  cg.arc(px, py, R * 0.085, 0, Math.PI * 2);
  cg.fill();
  cg.strokeStyle = rgb(paint);
  cg.lineWidth = 0.9;
  cg.beginPath();
  cg.arc(px, py, R * 0.065, 0, Math.PI * 2);
  cg.stroke();
  cg.setLineDash([2, 2]);
  cg.beginPath();
  cg.arc(px, py, R * 0.04, 0, Math.PI * 2);
  cg.stroke();
  cg.setLineDash([]);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    lamp(ce, px + Math.cos(a) * R * 0.078, py + Math.sin(a) * R * 0.078, '#9be37a', 0.6);
  }
  // Comms dish.
  cg.fillStyle = metal(cg, R * 0.18, -R * 0.2, R * 0.26, -R * 0.12, hex('#c8c8c8'));
  cg.beginPath();
  cg.arc(R * 0.22, -R * 0.16, R * 0.05, 0, Math.PI * 2);
  cg.fill();
  cg.strokeStyle = '#111';
  cg.lineWidth = 0.6;
  cg.stroke();
  cg.restore();
  lights.push({ x: R * 0.2, y: -R * 0.12, color: '#ff4a3a', phase: 0.5, layer: 1 });

  return { layers: [{ layer: ring, spin: 1 }, { layer: core, spin: -0.35 }], lights };
}

// ---------------------------------------------------------------------------------------------

function gallows(st: Station): StationArt {
  const R = st.radius;
  const rnd = prng(666);
  const lights: StationArt['lights'] = [];
  const [L, g, e] = layer(R * 1.45);
  const steel = hex('#55565e');

  // Gibbet arms: trusses with chained cages and hanging wrecks.
  const arms = 6;
  const armEnds: [number, number, number][] = [];
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
    const len = R * (1.05 + rnd() * 0.3);
    g.save();
    g.rotate(a);
    truss(g, len, 4, steel);
    // Crossbar at the end.
    g.fillStyle = '#2a2b30';
    g.fillRect(len - 2, -7, 3, 14);
    g.restore();
    armEnds.push([Math.cos(a) * len, Math.sin(a) * len, a]);
    lights.push({ x: Math.cos(a) * (len + 1), y: Math.sin(a) * (len + 1), color: '#ff3a3a', phase: i / arms, layer: 0 });
  }
  for (const [x, y, a] of armEnds) {
    // Chain to whatever hangs there.
    const hx = x + Math.cos(a + 0.4) * 14;
    const hy = y + Math.sin(a + 0.4) * 14;
    g.strokeStyle = '#6a6a70';
    g.lineWidth = 0.6;
    g.setLineDash([1.2, 0.8]);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(hx, hy);
    g.stroke();
    g.setLineDash([]);
    if (rnd() < 0.5) {
      // Cage.
      g.save();
      g.translate(hx, hy);
      g.rotate(a);
      g.fillStyle = 'rgba(0,0,0,0.55)';
      g.fillRect(-4, -4, 8, 8);
      g.strokeStyle = '#7a7a80';
      g.lineWidth = 0.6;
      g.strokeRect(-4, -4, 8, 8);
      for (let k = -2; k <= 2; k += 2) {
        g.beginPath();
        g.moveTo(k, -4);
        g.lineTo(k, 4);
        g.stroke();
      }
      g.restore();
    } else {
      const cells: ModuleCell[] = [{ x: 0, y: 0, type: 'hull' }];
      const types: ModuleType[] = ['hull', 'thruster', 'blaster', 'cargo'];
      for (let k = 0; k < 2; k++) cells.push({ x: k % 2 ? 0 : 1, y: k % 2 ? 1 : 0, type: types[Math.floor(rnd() * types.length)] });
      const sp = shipSpriteOnce(cells, 'derelict', Math.floor(hx));
      g.save();
      g.translate(hx, hy);
      g.rotate(a + 1.2);
      g.globalAlpha = 0.95;
      g.drawImage(sp.base, sp.ox * 0.7, sp.oy * 0.7, sp.w * 0.7, sp.h * 0.7);
      g.restore();
      freeShipSprite(sp);
    }
  }

  // Jagged spikes around the moonlet.
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + rnd() * 0.1;
    const r0 = R * 0.66;
    const l = R * (0.1 + rnd() * 0.16);
    g.save();
    g.rotate(a);
    g.beginPath();
    g.moveTo(r0, -2.4);
    g.lineTo(r0 + l, 0);
    g.lineTo(r0, 2.4);
    g.closePath();
    g.fillStyle = metal(g, r0, -2, r0, 2, hex('#3c3d44'));
    g.fill();
    g.strokeStyle = '#0a0a0c';
    g.lineWidth = 0.5;
    g.stroke();
    g.restore();
  }

  // The dead moonlet.
  const moon = renderStone(R * 0.72, stoneShape(31, 12, 0.88, 1.05), 1313, 'moon', SPX);
  g.drawImage(moon.cv, -moon.size / 2, -moon.size / 2, moon.size, moon.size);
  freeCanvas(moon.cv);
  freeCanvas(moon.glow);

  // Welded-on hull sections.
  const chunks: [number, number, number, ModuleCell[]][] = [
    [R * 0.22, -R * 0.28, 0.4, [{ x: 0, y: 0, type: 'hull' }, { x: 1, y: 0, type: 'armor' }, { x: 0, y: 1, type: 'reactor' }, { x: -1, y: 0, type: 'hull' }, { x: 1, y: 1, type: 'hull' }]],
    [-R * 0.3, R * 0.18, -0.9, [{ x: 0, y: 0, type: 'cargo' }, { x: 1, y: 0, type: 'hull' }, { x: 0, y: 1, type: 'hull' }, { x: 2, y: 0, type: 'blaster' }]],
    [R * 0.12, R * 0.34, 2.1, [{ x: 0, y: 0, type: 'hull' }, { x: 1, y: 0, type: 'shield' }, { x: -1, y: 0, type: 'armor' }]],
  ];
  chunks.forEach(([x, y, rot, cells], i) => {
    const sp = shipSpriteOnce(cells, 'reavers', 500 + i);
    g.save();
    g.translate(x, y);
    g.rotate(rot);
    g.drawImage(sp.base, sp.ox, sp.oy, sp.w, sp.h);
    e.save();
    e.translate(x, y);
    e.rotate(rot);
    e.drawImage(sp.emissive, sp.ox, sp.oy, sp.w, sp.h);
    e.restore();
    g.restore();
    freeShipSprite(sp);
  });

  // Hangar mouths carved into the rock.
  for (const a of [0.3, 2.4, 4.3]) {
    g.save();
    g.rotate(a);
    const x = R * 0.48;
    g.fillStyle = '#050506';
    g.beginPath();
    g.moveTo(x, -9);
    g.lineTo(x + 18, -11);
    g.lineTo(x + 18, 11);
    g.lineTo(x, 9);
    g.closePath();
    g.fill();
    g.strokeStyle = '#2b2c31';
    g.lineWidth = 2;
    g.stroke();
    const hg = e.createLinearGradient(x, 0, x + 18, 0);
    hg.addColorStop(0, 'rgba(255,60,60,0.55)');
    hg.addColorStop(1, 'rgba(255,60,60,0)');
    e.save();
    e.rotate(a);
    e.fillStyle = hg;
    e.fillRect(x, -8, 16, 16);
    for (let k = 0; k < 4; k++) lamp(e, x + 3 + k * 4, -9.5, '#ff5a3a', 0.5);
    for (let k = 0; k < 4; k++) lamp(e, x + 3 + k * 4, 9.5, '#ff5a3a', 0.5);
    e.restore();
    g.restore();
  }
  // Scattered habitation windows in the rock.
  for (let i = 0; i < 40; i++) {
    const a = rnd() * Math.PI * 2;
    const r = R * (0.15 + rnd() * 0.45);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    g.fillStyle = '#040405';
    g.fillRect(x - 1, y - 0.7, 2, 1.4);
    if (rnd() < 0.7) {
      e.fillStyle = rnd() < 0.7 ? '#ff9a6b' : '#ffd28a';
      e.globalAlpha = 0.85;
      e.fillRect(x - 0.7, y - 0.45, 1.4, 0.9);
      e.globalAlpha = 1;
    }
  }
  return { layers: [{ layer: L, spin: 1 }], lights };
}

/**
 * A Wayfarer outpost: a small rock with whatever its keepers could salvage welded on, habitat cans on struts and
 * lamps hung out on long arms (they keep a lamp lit for anyone lost). Rolled from the station's id, so each one
 * looks different and always the same.
 */
function outpost(st: Station): StationArt {
  const R = st.radius;
  const rnd = prng(hashStr(st.id));
  const lights: StationArt['lights'] = [];
  const [L, g, e] = layer(R * 1.5);
  const steel = hex('#6e6a78');
  const lampCol = '#ffe3a8';

  // Lamp arms.
  const arms = 3 + Math.floor(rnd() * 3);
  for (let i = 0; i < arms; i++) {
    const a = (i / arms) * Math.PI * 2 + (rnd() - 0.5) * 0.6;
    const len = R * (0.95 + rnd() * 0.4);
    g.save();
    g.rotate(a);
    truss(g, len, 3, steel);
    g.restore();
    const x = Math.cos(a) * (len + 2);
    const y = Math.sin(a) * (len + 2);
    lamp(e, x, y, lampCol, 1.4);
    lights.push({ x, y, color: lampCol, phase: rnd(), layer: 0 });
  }
  // Habitat cans on short struts.
  for (let i = 0; i < 2 + Math.floor(rnd() * 3); i++) {
    const a = rnd() * Math.PI * 2;
    const r = R * (0.55 + rnd() * 0.15);
    g.save();
    g.rotate(a);
    truss(g, r, 3, steel);
    g.restore();
    tank(g, Math.cos(a) * r, Math.sin(a) * r, R * (0.1 + rnd() * 0.06), hex('#8a8494'), hex('#5b4a8c'));
  }
  // The rock.
  const rock = renderStone(R * 0.48, stoneShape(hashStr(st.id) % 1000, 10, 0.8, 1.1), hashStr(st.id) % 99991, rnd() < 0.5 ? 'ore' : 'moon', SPX);
  g.drawImage(rock.cv, -rock.size / 2, -rock.size / 2, rock.size, rock.size);
  freeCanvas(rock.cv);
  freeCanvas(rock.glow);
  // Salvage welded on: bits of old ships in Wayfarer paint.
  const types: ModuleType[] = ['hull', 'cargo', 'reactor', 'shield', 'hull', 'thruster', 'armor'];
  for (let i = 0; i < 2 + Math.floor(rnd() * 2); i++) {
    const cells: ModuleCell[] = [{ x: 0, y: 0, type: 'hull' }];
    for (let k = 0; k < 2 + Math.floor(rnd() * 2); k++) {
      const last = cells[cells.length - 1];
      const dir = Math.floor(rnd() * 3);
      cells.push({ x: last.x + (dir === 0 ? 1 : 0), y: last.y + (dir === 1 ? 1 : dir === 2 ? -1 : 0), type: types[Math.floor(rnd() * types.length)] });
    }
    // Duplicate cells would overdraw: drop them.
    const unique = cells.filter((c, j) => cells.findIndex((o) => o.x === c.x && o.y === c.y) === j);
    const sp = shipSpriteOnce(unique, 'wayfarers', Math.floor(rnd() * 1e6));
    const a = rnd() * Math.PI * 2;
    const r = R * (0.15 + rnd() * 0.2);
    const k = 0.7;
    for (const [ctx, img] of [[g, sp.base], [e, sp.emissive]] as [Ctx, HTMLCanvasElement][]) {
      ctx.save();
      ctx.translate(Math.cos(a) * r, Math.sin(a) * r);
      ctx.rotate(a + rnd() * 2);
      ctx.drawImage(img, sp.ox * k, sp.oy * k, sp.w * k, sp.h * k);
      ctx.restore();
    }
    freeShipSprite(sp);
  }
  // Lit windows in the rock.
  for (let i = 0; i < 18; i++) {
    const a = rnd() * Math.PI * 2;
    const r = R * (0.1 + rnd() * 0.3);
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    g.fillStyle = '#040405';
    g.fillRect(x - 0.9, y - 0.6, 1.8, 1.2);
    if (rnd() < 0.75) {
      e.fillStyle = rnd() < 0.6 ? '#ffe3a8' : '#c9b8ff';
      e.globalAlpha = 0.85;
      e.fillRect(x - 0.6, y - 0.4, 1.2, 0.8);
      e.globalAlpha = 1;
    }
  }
  return { layers: [{ layer: L, spin: 0.4 }], lights };
}

function stationArt(st: Station): StationArt {
  let a = cache.get(st.id);
  if (!a) {
    a = st.faction === 'reavers' ? gallows(st) : st.faction === 'wayfarers' ? outpost(st) : haven(st);
    cache.set(st.id, a);
  }
  return a;
}

/** Let an outpost's sprites go once it's streamed out (it's rebuilt if the player comes back). */
export function freeStationArt(id: string): void {
  const a = cache.get(id);
  if (!a) return;
  for (const { layer } of a.layers) {
    freeCanvas(layer.base);
    freeCanvas(layer.glow);
  }
  cache.delete(id);
}

export function drawStationArt(ctx: Ctx, st: Station, color: string, time: number): void {
  const art = stationArt(st);
  ctx.save();
  ctx.translate(st.pos.x, st.pos.y);

  // Docking zone hint.
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.1;
  ctx.lineWidth = 2;
  ctx.setLineDash([10, 14]);
  ctx.beginPath();
  ctx.arc(0, 0, st.radius + 160, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  art.layers.forEach(({ layer, spin }, i) => {
    ctx.save();
    ctx.rotate(st.angle * spin);
    const s = layer.half * 2;
    ctx.drawImage(layer.base, -layer.half, -layer.half, s, s);
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.9 + 0.1 * Math.sin(time * 2 + i);
    ctx.drawImage(layer.glow, -layer.half, -layer.half, s, s);
    ctx.globalAlpha = 1;
    for (const l of art.lights) {
      if (l.layer !== i) continue;
      const on = (time * 0.8 + l.phase) % 1 < 0.35;
      if (on) drawGlow(ctx, l.color, l.x, l.y, 9, 0.9, 0.7);
    }
    ctx.globalCompositeOperation = prev;
    ctx.restore();
  });
  ctx.restore();
}
