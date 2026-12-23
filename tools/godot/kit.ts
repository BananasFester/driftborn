/**
 * Parts for stations and beacons, in world units, drawn with the ship art's helpers and baked like its modules
 * (bake.ts, part `kit`). src/godot/stations.ts puts them together. Light comes from the baked shape, so nothing here
 * paints highlights or shadows. `e` is what glows by itself: palette colours, or a colour of the part's own.
 */
import type { Recorder } from './sculpt';
import type { RGB } from '../../src/render/noise';
import { hex, rgb, shade } from '../../src/render/noise';

interface Pal { base: RGB; paint: RGB; paint2: RGB; trim: string; window: string; engine: string; lit: boolean }
export interface Helpers {
  raisedPlate(g: Recorder, x: number, y: number, w: number, h: number, k: number, c: RGB): void;
  windows(e: Recorder, g: Recorder, pal: Pal, pts: [number, number][], w?: number, h?: number): void;
  pipe(g: Recorder, x0: number, y0: number, x1: number, y1: number, w: number, c: RGB): void;
  rivet(g: Recorder, x: number, y: number, r: number): void;
  metalGrad(g: Recorder, x0: number, y0: number, x1: number, y1: number, c: RGB): never;
  cylGrad(g: Recorder, x0: number, y0: number, x1: number, y1: number, c: RGB): never;
}
type Part = (g: Recorder, e: Recorder, pal: Pal, h: Helpers) => void;

const TAU = Math.PI * 2;
const DARK = '#0a0b0e', STEEL = hex('#8d9096'), GUNMETAL = hex('#3b3e46');

/** The Haven's ring: its middle radius, and how much of it one piece covers. */
export const RING = { inner: 86, outer: 106, pieces: 18 };

function disc(g: Recorder, x: number, y: number, r: number): void {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.closePath();
}
function slot(g: Recorder, x: number, y: number, w: number, h: number): void {
  g.fillStyle = DARK;
  g.fillRect(x, y, w, h);
}
/** A light of the part's own colour. */
function lamp(g: Recorder, e: Recorder, x: number, y: number, r: number): void {
  g.fillStyle = '#15161a';
  disc(g, x, y, r + 0.55);
  g.fill();
  e.fillStyle = '#ffffff';
  disc(e, x, y, r);
  e.fill();
}
function hazard(g: Recorder, x: number, y: number, w: number, h: number, pal: Pal, step = 2.4): void {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = rgb(pal.paint);
  g.fillRect(x, y, w, h);
  g.fillStyle = rgb(pal.paint2);
  for (let a = x - h; a < x + w + h; a += step) {
    g.beginPath();
    g.moveTo(a, y + h);
    g.lineTo(a + h, y);
    g.lineTo(a + h + step / 2, y);
    g.lineTo(a + step / 2, y + h);
    g.closePath();
    g.fill();
  }
  g.restore();
}

function ringPiece(kind: 0 | 1 | 2): Part {
  return (g, e, pal, h) => {
    const { inner, outer, pieces } = RING, mid = (inner + outer) / 2, half = Math.PI / pieces;
    const sector = (r0: number, r1: number, a0: number, a1: number): void => {
      g.beginPath();
      g.arc(0, 0, r1, a0, a1);
      g.arc(0, 0, r0, a1, a0, true);
      g.closePath();
    };
    g.save();
    g.translate(-mid, 0);
    const c = shade(pal.base, kind === 1 ? 0.06 : -0.04);
    sector(inner, outer, -half - 0.004, half + 0.004);
    g.fillStyle = h.metalGrad(g, inner, 0, outer, 0, shade(c, -0.18));
    g.fill();
    // The deck in the middle stands proud, with ribs across the joints.
    sector(inner + 3.4, outer - 3.6, -half + 0.022, half - 0.022);
    g.fillStyle = h.metalGrad(g, inner, 0, outer, 0, c);
    g.fill();
    for (const a of [-half + 0.008, half - 0.008]) {
      sector(inner - 0.6, outer + 0.6, a - 0.0105, a + 0.0105);
      g.fillStyle = h.metalGrad(g, inner, 0, outer, 0, shade(c, 0.08));
      g.fill();
    }
    const across = (a: number, draw: () => void): void => {
      g.save();
      e.save();
      g.rotate(a);
      e.translate(-mid, 0);
      e.rotate(a);
      draw();
      g.restore();
      e.restore();
    };
    // Two storeys of windows, some of them dark.
    const n = 7;
    for (let i = 0; i < n; i++) {
      across(-half + 0.052 + ((i + 0.5) / n) * (half * 2 - 0.104), () => {
        if (kind !== 2 || i < 2 || i > 4) {
          if ((i * 5 + kind * 3) % 7 !== 0) h.windows(e, g, pal, [[mid - 2.6, 0]], 1.7, 1.5);
          else slot(g, mid - 3.4, -0.75, 1.7, 1.5);
          if ((i * 3 + kind) % 5 !== 0) h.windows(e, g, pal, [[mid + 1.4, 0]], 1.7, 1.5);
          else slot(g, mid + 0.6, -0.75, 1.7, 1.5);
        }
      });
    }
    if (kind === 1) {
      // The Guild's stripe round the rim.
      for (let i = 0; i < 8; i++) {
        const a0 = -half + 0.03 + (i / 8) * (half * 2 - 0.06), a1 = a0 + (half * 2 - 0.06) / 8;
        sector(outer - 3, outer - 0.7, a0, a1);
        g.fillStyle = rgb(i % 2 ? pal.paint2 : pal.paint);
        g.fill();
      }
    } else {
      g.strokeStyle = rgb(shade(pal.base, -0.3));
      g.lineWidth = 1.1;
      g.beginPath();
      g.arc(0, 0, outer - 1.9, -half, half);
      g.stroke();
    }
    if (kind === 2) {
      // An airlock amidships.
      across(0, () => {
        h.raisedPlate(g, mid - 5, -4.4, 10, 8.8, 1.4, shade(pal.base, 0.12));
        slot(g, mid - 2.8, -2.6, 5.6, 5.2);
        h.raisedPlate(g, mid - 2.2, -2.1, 4.4, 4.2, 0.5, pal.paint);
        for (const y of [-3.6, 3.6]) for (const x of [-4.2, 4.2]) h.rivet(g, mid + x, y, 0.35);
      });
    }
    g.strokeStyle = rgb(shade(STEEL, -0.2));
    g.lineWidth = 1.4;
    g.beginPath();
    g.arc(0, 0, inner + 1.5, -half, half);
    g.stroke();
    g.restore();
  };
}

function truss(len: number, wide: number, bay: number): Part {
  return (g, _e, pal, h) => {
    const y = wide / 2 - 0.6, c = shade(pal.base, 0.02), n = Math.round(len / bay);
    h.pipe(g, 0, 0, len, 0, wide * 0.11, pal.paint);
    for (let i = 0; i < n; i++) h.pipe(g, i * bay, i % 2 ? -y : y, (i + 1) * bay, i % 2 ? y : -y, wide * 0.13, shade(c, -0.25));
    for (const s of [-1, 1]) h.pipe(g, 0, s * y, len, s * y, wide * 0.2, c);
    for (let i = 0; i <= n; i++) h.raisedPlate(g, i * bay - 0.55, -wide / 2, 1.1, wide, 0.3, shade(c, -0.08));
  };
}

export const KIT: Record<string, Part> = {
  ring0: ringPiece(0),
  ring1: ringPiece(1),
  ring2: ringPiece(2),
  truss: truss(40, 6.4, 5),
  strut: truss(28, 3.8, 3.5),

  /** A wing of solar cells, hinged at y = 0. */
  solar(g, _e, pal, h) {
    h.raisedPlate(g, -6, 1.6, 12, 25, 0.7, shade(STEEL, -0.35));
    for (let y = 0; y < 6; y++) for (let x = 0; x < 3; x++) g.part('panel', [-5.35 + x * 3.65, 2.3 + y * 4, 3.4, 3.7], (x + y * 2) % 5 ? '#122a5c' : '#17346e');
    for (const x of [-1.83, 1.82]) h.pipe(g, x, 1, x, 26.4, 0.4, STEEL);
    h.pipe(g, 0, -1, 0, 27, 0.9, shade(STEEL, -0.1));
    h.raisedPlate(g, -3, -0.6, 6, 2.8, 0.6, pal.base);
  },

  /** Holds a ship by the nose. Points along +x. */
  clamp(g, e, pal, h) {
    h.raisedPlate(g, -4, -6, 7, 12, 1.2, pal.base);
    slot(g, 1.4, -3.4, 5.6, 6.8);
    for (const s of [-1, 1]) {
      h.raisedPlate(g, 1.6, s > 0 ? 3 : -6, 7.6, 3, 0.8, shade(pal.base, 0.1));
      h.pipe(g, -2, s * 2, 5, s * 2, 1.1, STEEL);
      lamp(g, e, 8, s * 4.5, 0.7);
    }
    hazard(g, -3.2, -5.2, 1.9, 10.4, pal);
  },

  /** The refinery's floor. */
  deck(g, e, pal, h) {
    const R = 33, oct = (r: number): void => {
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = ((i + 0.5) / 8) * TAU;
        if (i) g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        else g.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
    };
    oct(R);
    g.fillStyle = h.metalGrad(g, -R, -R, R, R, shade(pal.base, -0.22));
    g.fill();
    oct(R - 2.4);
    g.fillStyle = h.metalGrad(g, -R, -R, R, R, shade(pal.base, -0.05));
    g.fill();
    // Floor plates.
    for (const [x, y, w, d, k] of [[-15.5, -25, 15, 11, 0.03], [0.5, -25, 15, 11, -0.08], [-26.5, -13, 13.5, 12.5, -0.06], [-12, -13, 24, 12, 0.06], [13, -13, 13.5, 15, 0.02], [-26.5, 0.5, 13.5, 12.5, 0.05], [-12, 0, 12, 14, -0.1], [1, 0, 11, 14, 0], [13, 3, 13.5, 10, -0.05], [-15.5, 15, 15, 10, -0.02], [0.5, 15, 15, 10, 0.07]]) h.raisedPlate(g, x, y, w, d, 1, shade(pal.base, k));
    hazard(g, -10, 22.6, 20, 2, pal);
    hazard(g, -10, -24.6, 20, 2, pal);
    for (const [x, y] of [[-24, -10], [-24, 11], [22, -10], [22, 11]]) for (let i = 0; i < 4; i++) slot(g, x - 2 + i * 1.3, y - 2.4, 0.7, 4.8);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      h.windows(e, g, pal, [[Math.cos(a) * (R - 5), Math.sin(a) * (R - 5)]], 1.5, 1.5);
      h.rivet(g, Math.cos(a + 0.3) * (R - 4.6), Math.sin(a + 0.3) * (R - 4.6), 0.5);
      h.rivet(g, Math.cos(a - 0.3) * (R - 4.6), Math.sin(a - 0.3) * (R - 4.6), 0.5);
    }
    h.pipe(g, -15, -13, 13, 5.5, 2, STEEL);
    h.pipe(g, 2, -19, 13, 5.5, 1.7, STEEL);
    h.pipe(g, -17, 11, 13, 5.5, 1.7, shade(STEEL, -0.2));
  },

  /** A pressure tank from above, 10 across the middle to the edge. */
  tank(g, _e, pal, h) {
    disc(g, 0, 0, 10);
    g.fillStyle = h.metalGrad(g, -9, -9, 9, 9, shade(pal.base, -0.3));
    g.fill();
    g.relief = ['dome', 5.4, 0.6];
    g.fillStyle = rgb(shade(STEEL, 0.22));
    disc(g, 0, 0, 8.9);
    g.fill();
    g.relief = null;
    g.strokeStyle = rgb(pal.paint);
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(0, 0, 6.6, 0, TAU);
    g.stroke();
    h.raisedPlate(g, -1.9, -1.9, 3.8, 3.8, 1, shade(STEEL, -0.25));
    for (let i = 0; i < 12; i++) h.rivet(g, Math.cos((i / 12) * TAU) * 9.4, Math.sin((i / 12) * TAU) * 9.4, 0.35);
  },

  /** A living quarters can, lying on its side along x. */
  can(g, e, pal, h) {
    for (const x of [-11, 8]) h.raisedPlate(g, x, -5, 3, 10, 1, shade(pal.base, -0.15));
    g.fillStyle = h.cylGrad(g, 0, -6.4, 0, 6.4, shade(pal.base, 0.12));
    g.fillRect(-9, -6.4, 18, 12.8);
    g.fillStyle = rgb(pal.paint);
    g.save();
    g.beginPath();
    g.rect(-6.6, -6.4, 2.2, 12.8);
    g.clip();
    g.fillRect(-6.6, -6.4, 2.2, 12.8);
    g.restore();
    for (const x of [-3.4, 0.6, 4.6]) h.windows(e, g, pal, [[x, -2.4], [x, 1.8]], 1.9, 1.5);
    g.strokeStyle = 'rgba(8,10,14,0.8)';
    g.lineWidth = 0.5;
    for (const x of [-7.4, 7.2]) {
      g.beginPath();
      g.moveTo(x, -6.4);
      g.lineTo(x, 6.4);
      g.stroke();
    }
    h.pipe(g, -8.6, -5, 8.6, -5, 0.8, STEEL);
  },

  /** Where ore becomes metal: four vents over the melt. */
  smelter(g, e, pal, h) {
    h.raisedPlate(g, -12, -9.5, 24, 19, 1.8, shade(pal.base, -0.18));
    h.raisedPlate(g, -10.6, -8.2, 21.2, 16.4, 1.2, shade(GUNMETAL, 0.05));
    for (let i = 0; i < 4; i++) {
      const x = -8.8 + i * 4.75;
      slot(g, x, -6.4, 3.4, 12.8);
      e.fillStyle = '#ffffff';
      e.globalAlpha = 0.85;
      e.fillRect(x + 0.8, -5.7, 1.8, 11.4);
      e.globalAlpha = 0.28;
      e.fillRect(x, -6.4, 3.4, 12.8);
      e.globalAlpha = 1;
      for (let y = 0; y < 3; y++) h.pipe(g, x - 0.2, -3.4 + y * 3.4, x + 3.6, -3.4 + y * 3.4, 0.6, shade(GUNMETAL, -0.1));
    }
    for (const x of [-11, 11]) for (const y of [-8.4, 8.4]) h.rivet(g, x, y, 0.45);
  },

  /** A landing pad. */
  pad(g, e, pal, h) {
    disc(g, 0, 0, 10);
    g.fillStyle = h.metalGrad(g, -9, -9, 9, 9, shade(GUNMETAL, 0.1));
    g.fill();
    g.relief = ['raise', 0.2, 0.3];
    g.fillStyle = rgb(shade(GUNMETAL, -0.25));
    disc(g, 0, 0, 8.2);
    g.fill();
    g.relief = null;
    g.strokeStyle = rgb(pal.paint);
    g.lineWidth = 0.9;
    g.beginPath();
    g.arc(0, 0, 6.8, 0, TAU);
    g.stroke();
    g.lineWidth = 1.1;
    for (const [a, b, c, d] of [[-2.2, -3.4, -2.2, 3.4], [2.2, -3.4, 2.2, 3.4], [-2.2, 0, 2.2, 0]]) {
      g.beginPath();
      g.moveTo(a, b);
      g.lineTo(c, d);
      g.stroke();
    }
    for (let i = 0; i < 6; i++) lamp(g, e, Math.cos((i / 6) * TAU) * 9.1, Math.sin((i / 6) * TAU) * 9.1, 0.45);
  },

  /** An ear on the sky. */
  dish(g, _e, pal, h) {
    h.raisedPlate(g, -3, -3, 6, 6, 1, shade(pal.base, -0.2));
    g.relief = ['dome', 2.6, 0.7];
    g.fillStyle = rgb(shade(STEEL, 0.4));
    disc(g, 0, 0, 7);
    g.fill();
    g.relief = ['dome', -2.4, 0.7];
    g.fillStyle = rgb(shade(STEEL, 0.3));
    disc(g, 0, 0, 6.1);
    g.fill();
    g.relief = null;
    for (let i = 0; i < 3; i++) h.pipe(g, Math.cos((i / 3) * TAU + 0.5) * 5.6, Math.sin((i / 3) * TAU + 0.5) * 5.6, 0, 0, 0.5, GUNMETAL);
    h.raisedPlate(g, -1.2, -1.2, 2.4, 2.4, 0.6, pal.paint);
  },

  /** Three boxes and their lashings. */
  crates(g, _e, pal, h) {
    h.raisedPlate(g, -9, -6.4, 11, 6.2, 0.5, pal.paint);
    h.raisedPlate(g, -7, 0.4, 11, 6.2, 0.5, shade(pal.base, 0.05));
    h.raisedPlate(g, 3, -5, 6.2, 11, 0.5, shade(pal.paint, -0.35));
    g.strokeStyle = 'rgba(8,10,14,0.8)';
    g.lineWidth = 0.45;
    for (let i = 1; i < 5; i++) {
      g.beginPath();
      g.moveTo(-9 + i * 2.2, -6);
      g.lineTo(-9 + i * 2.2, -0.6);
      g.moveTo(-7 + i * 2.2, 0.8);
      g.lineTo(-7 + i * 2.2, 6.2);
      g.moveTo(3.4, -5 + i * 2.2);
      g.lineTo(8.8, -5 + i * 2.2);
      g.stroke();
    }
  },

  /** The end of a gibbet's arm. Points along +x. */
  gibbet(g, e, pal, h) {
    h.raisedPlate(g, -3, -8.5, 4, 17, 0.8, shade(pal.base, -0.1));
    h.pipe(g, -8, -3, -1, -7.4, 1.3, pal.base);
    h.pipe(g, -8, 3, -1, 7.4, 1.3, pal.base);
    for (const s of [-1, 1]) h.pipe(g, -1, s * 6.6, 3.4, s * 6.6, 1, STEEL);
    lamp(g, e, 1.6, 0, 1);
  },

  chain(g, _e, _pal, h) {
    for (let i = 0; i < 6; i++) {
      const x = i * 2.6;
      if (i % 2) h.pipe(g, x, 0, x + 2.2, 0, 0.7, shade(STEEL, -0.2));
      else {
        g.strokeStyle = rgb(shade(STEEL, -0.05));
        g.lineWidth = 0.6;
        for (const s of [-1, 1]) {
          g.beginPath();
          g.moveTo(x - 0.4, s * 0.8);
          g.lineTo(x + 2.6, s * 0.8);
          g.stroke();
        }
      }
    }
  },

  cage(g, _e, pal, h) {
    g.relief = ['raise', -0.6, 0.4];
    g.fillStyle = '#101115';
    g.fillRect(-5.4, -5.4, 10.8, 10.8);
    g.relief = null;
    // Somebody was left in it.
    h.pipe(g, -2.4, 1.6, 1.2, -1.4, 1, hex('#b8ae98'));
    h.pipe(g, -1.6, -0.6, 0.6, 1.8, 0.7, hex('#a59b86'));
    g.relief = ['dome', 1.2, 0.4];
    g.fillStyle = '#c4baa2';
    disc(g, 2.5, -2.4, 1.5);
    g.fill();
    g.relief = null;
    for (let k = -3.6; k <= 3.7; k += 1.8) h.pipe(g, k, -5.4, k, 5.4, 0.55, shade(STEEL, -0.25));
    for (const s of [-1, 1]) {
      h.pipe(g, -5.6, s * 5.6, 5.6, s * 5.6, 1.2, shade(pal.base, 0.1));
      h.pipe(g, s * 5.6, -5.6, s * 5.6, 5.6, 1.2, shade(pal.base, 0.1));
    }
    h.raisedPlate(g, -7.4, -1.4, 2.8, 2.8, 0.6, STEEL);
  },

  /** Keeps visitors from landing where they aren't wanted. Points along +x. */
  spike(g, _e, pal, h) {
    h.raisedPlate(g, -2, -3.4, 4, 6.8, 0.7, shade(pal.base, -0.3));
    g.relief = ['raise', 2.6, 2.4];
    g.beginPath();
    g.moveTo(0, -2.4);
    g.lineTo(24, 0);
    g.lineTo(0, 2.4);
    g.closePath();
    g.fillStyle = rgb(shade(GUNMETAL, 0.12));
    g.fill();
    g.relief = null;
  },

  /** A bay cut into rock, open towards +x. */
  hangar(g, e, pal, h) {
    g.relief = ['raise', -2.6, 1.2];
    g.fillStyle = '#060608';
    g.beginPath();
    g.moveTo(-9, -8);
    g.lineTo(10, -10.6);
    g.lineTo(10, 10.6);
    g.lineTo(-9, 8);
    g.closePath();
    g.fill();
    g.relief = null;
    // Somebody's working in there: light from the far end.
    for (let i = 0; i < 24; i++) {
      const t = i / 24, x = -9 + t * 19;
      e.fillStyle = '#ffffff';
      e.globalAlpha = 0.34 * (1 - t) ** 2;
      e.fillRect(x, -7.8 - t * 2.4, 0.9, 15.6 + t * 4.8);
    }
    e.globalAlpha = 1;
    for (const s of [-1, 1]) {
      h.pipe(g, -9.6, s * 9, 10.6, s * 11.6, 2.4, shade(pal.base, -0.1));
      for (let k = 0; k < 4; k++) lamp(g, e, -6 + k * 4.6, s * (9.4 + k * 0.62), 0.45);
    }
    h.raisedPlate(g, -12.4, -10, 4, 20, 1, shade(pal.base, -0.05));
    hazard(g, -11.6, -8.6, 1.6, 17.2, pal, 3);
  },

  /** A few rooms with a view, set into rock. */
  rooms(g, e, pal, h) {
    h.raisedPlate(g, -6.2, -3, 12.4, 6, 1.4, shade(pal.base, -0.24));
    h.windows(e, g, pal, [[-3.6, 0], [0, 0], [3.6, 0]], 2.1, 2.3);
    for (const x of [-5.4, 5.4]) h.rivet(g, x, 0, 0.35);
  },
  porthole(g, e, pal, h) {
    disc(g, 0, 0, 2.6);
    g.fillStyle = h.metalGrad(g, -2, -2, 2, 2, shade(pal.base, -0.1));
    g.fill();
    h.windows(e, g, pal, [[0, 0]], 2.2, 2.2);
  },

  /** A lamp kept lit for anyone lost. */
  lantern(g, e, pal, h) {
    h.raisedPlate(g, -4.6, -2, 3.4, 4, 0.8, pal.base);
    disc(g, 1.4, 0, 3.5);
    g.fillStyle = h.metalGrad(g, -2, -3, 4, 3, shade(pal.base, -0.1));
    g.fill();
    g.relief = ['dome', 1.8, 0.95];
    g.fillStyle = '#c9b37c';
    disc(g, 1.4, 0, 2.5);
    g.fill();
    g.relief = null;
    e.fillStyle = '#ffffff';
    disc(e, 1.4, 0, 2.4);
    e.fill();
    for (const s of [-1, 1]) h.pipe(g, 1.4, 0, 1.4 + 2.4 * Math.cos(s * 1.05), 2.4 * Math.sin(s * 1.05), 0.4, GUNMETAL);
    h.pipe(g, 1.4, 0, -1, 0, 0.4, GUNMETAL);
  },

  /** Bolts a strut to rock. */
  foot(g, _e, pal, h) {
    h.raisedPlate(g, -5, -5, 10, 10, 2.2, shade(pal.base, -0.12));
    h.raisedPlate(g, -2.6, -2.6, 5.2, 5.2, 1.2, shade(pal.base, 0.1));
    for (const x of [-3.6, 3.6]) for (const y of [-3.6, 3.6]) h.rivet(g, x, y, 0.6);
  },

  mast(g, e, _pal, h) {
    h.pipe(g, 0, 0, 26, 0, 0.8, shade(STEEL, -0.1));
    for (const [x, l] of [[9, 4], [15, 3], [20, 2]]) h.pipe(g, x, -l, x, l, 0.45, shade(STEEL, 0.05));
    h.raisedPlate(g, -2, -2, 4, 4, 0.8, GUNMETAL);
    lamp(g, e, 26.4, 0, 0.6);
  },

  /** What the Cartographers left: black stone with a seam of light, standing in nothing. */
  obelisk(g, e, pal, h) {
    const H = 48, W = 13, shape = (k: number): void => {
      g.beginPath();
      g.moveTo(0, -H * k);
      g.lineTo(W * k, -H * 0.12);
      g.lineTo(W * k * 0.86, H * 0.3);
      g.lineTo(0, H * k);
      g.lineTo(-W * k * 0.86, H * 0.3);
      g.lineTo(-W * k, -H * 0.12);
      g.closePath();
    };
    g.relief = ['raise', 7, 10, 0.8];
    g.fillStyle = rgb(shade(pal.base, 0.05));
    shape(1);
    g.fill();
    g.relief = null;
    // Lines cut into the faces, lit from inside.
    const lines: [number, number][][] = [
      [[-2.4, -30], [-4.4, -20], [-4.4, -13]], [[2.4, -30], [4.4, -20], [4.4, -13]],
      [[-6.4, -4], [-6.4, 6], [-2.6, 13], [-2.6, 26]], [[6.4, -4], [6.4, 6], [2.6, 13], [2.6, 26]],
      [[-9, 0], [-9, 8], [-6, 14]], [[9, 0], [9, 8], [6, 14]], [[0, 30], [0, 39]],
    ];
    for (const l of lines) {
      for (const [ctx, w, c] of [[g, 0.9, DARK], [e, 0.5, pal.trim]] as [Recorder, number, string][]) {
        ctx.strokeStyle = c;
        ctx.lineWidth = w;
        ctx.beginPath();
        l.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
    }
    // Its eye.
    g.relief = ['dome', -1.4, 0.95];
    g.fillStyle = '#081018';
    disc(g, 0, -8, 4.4);
    g.fill();
    g.relief = null;
    e.fillStyle = '#ffffff';
    e.globalAlpha = 0.3;
    disc(e, 0, -8, 3.8);
    e.fill();
    e.globalAlpha = 1;
    disc(e, 0, -8, 2);
    e.fill();
    void h;
  },
  /** One of the signs that circle it. */
  glyph0(g, e, pal) {
    signs(g, e, pal, [[[-4, -3.4], [4, -3.4], [0, 4]], [[0, -3.4], [0, 1]]]);
  },
  glyph1(g, e, pal) {
    signs(g, e, pal, [[[-4, 3], [-4, -3], [4, 3], [4, -3]], [[-1.6, 3.2], [1.6, 3.2]]]);
  },
  glyph2(g, e, pal) {
    signs(g, e, pal, [[[-3.4, 0], [0, -4], [3.4, 0], [0, 4], [-3.4, 0]], [[-1, 0], [1, 0]]]);
  },
};

function signs(g: Recorder, e: Recorder, pal: Pal, lines: number[][][]): void {
  g.relief = ['raise', 1.6, 1.4, 0.8];
  g.fillStyle = rgb(shade(pal.base, 0.02));
  g.beginPath();
  for (const [i, [x, y]] of [[-6, 0], [-3.4, -6], [3.4, -6], [6, 0], [3.4, 6], [-3.4, 6]].entries()) {
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.closePath();
  g.fill();
  g.relief = null;
  for (const l of lines) {
    e.strokeStyle = pal.trim;
    e.lineWidth = 0.75;
    e.beginPath();
    l.forEach(([x, y], i) => (i ? e.lineTo(x, y) : e.moveTo(x, y)));
    e.stroke();
  }
}
