import type { Rgb } from './colors';

/**
 * What's drawn over the world: names, bars, arrows, sticks. Every shape and every letter is one quad in a single batch
 * (ink.gdshader), so all of it together is one draw. Letters are drawn once, by the browser, into a small atlas at the
 * exact size they're shown at, which keeps them as sharp as the page's own text.
 */

export const SOLID = 0, ROUND = 1, ARC = 2, ARROW = 3, DART = 4, GEM = 5, PLATE = 6, CORNERS = 7, CROSS = 8, PLUS = 9, MINUS = 10, FADE = 11, GLYPH = 12;

/** Room around a shape for its line and soft edge, in pixels of the page. The shader counts on it. */
const PAD = 3;
export const MOST = 640;
const STRIDE = 16;
export const ATLAS_W = 1024, ATLAS_H = 512;
const FAMILY = 'Oxanium, "Segoe UI", system-ui, -apple-system, sans-serif';

interface Glyph {
  /** Its place in the atlas, and its size there, in screen pixels. */
  u: number;
  v: number;
  w: number;
  h: number;
  /** From the pen to its top left corner. */
  dx: number;
  dy: number;
  /** How far the pen moves on. */
  step: number;
}

export type Align = 'left' | 'center' | 'right';

export class Ink {
  readonly data = new Float32Array(MOST * STRIDE);
  count = 0;
  /** Screen pixels in one of the page's. */
  u = 1;
  /** Two bytes a pixel: the letter, and the soft shadow under it. */
  readonly atlas = new Uint8Array(ATLAS_W * ATLAS_H * 2);
  /** The atlas changed since Godot last had it. */
  dirty = true;
  private glyphs = new Map<string, Glyph>();
  private penX = 1;
  private penY = 1;
  private rowH = 0;
  private pencil: CanvasRenderingContext2D | null = null;

  begin(u: number): void {
    if (Math.abs(u - this.u) > 0.001) this.wipe();
    this.u = u;
    this.count = 0;
  }

  private wipe(): void {
    this.glyphs.clear();
    this.atlas.fill(0);
    this.penX = this.penY = 1;
    this.rowH = 0;
    this.dirty = true;
  }

  private quad(x: number, y: number, hx: number, hy: number, turn: number, kind: number, line: number, a: number, b: number, c: number, d: number, color: Rgb, alpha: number): void {
    if (this.count >= MOST || alpha <= 0.004) return;
    const o = this.count++ * STRIDE, t = this.data, cs = turn ? Math.cos(turn) : 1, sn = turn ? Math.sin(turn) : 0;
    t[o] = cs * hx;
    t[o + 1] = -sn * hy;
    t[o + 2] = kind;
    t[o + 3] = x;
    t[o + 4] = sn * hx;
    t[o + 5] = cs * hy;
    t[o + 6] = line;
    t[o + 7] = y;
    t[o + 8] = color[0];
    t[o + 9] = color[1];
    t[o + 10] = color[2];
    t[o + 11] = Math.min(1, alpha);
    t[o + 12] = a;
    t[o + 13] = b;
    t[o + 14] = c;
    t[o + 15] = d;
  }

  /** A shape round a point, in the page's pixels: filled, or drawn as a line `line` pixels wide. */
  mark(kind: number, x: number, y: number, hx: number, hy: number, color: Rgb, alpha = 1, line = 0, turn = 0): void {
    const u = this.u, pad = kind === SOLID || kind === FADE ? 0 : PAD;
    this.quad(x * u, y * u, (hx + pad) * u, (hy + pad) * u, turn, kind, line * 0.5 * u, u, 0, 0, 0, color, alpha);
  }

  box(x: number, y: number, w: number, h: number, color: Rgb, alpha = 1): void {
    this.mark(SOLID, x + w / 2, y + h / 2, w / 2, h / 2, color, alpha);
  }

  /** A plate with two cut corners, like the hull panels. */
  plate(x: number, y: number, w: number, h: number, fill: Rgb, alpha: number, line: Rgb, lineAlpha: number): void {
    this.mark(PLATE, x + w / 2, y + h / 2, w / 2, h / 2, fill, alpha);
    this.mark(PLATE, x + w / 2, y + h / 2, w / 2, h / 2, line, lineAlpha, 1);
  }

  /** Text with its baseline at y. Returns its width. */
  text(x: number, y: number, text: string, size: number, color: Rgb, alpha = 1, align: Align = 'left', weight = 600, spacing = 0): number {
    const px = Math.max(1, Math.round(size * this.u)), gap = spacing * this.u, w = this.width(text, size, weight, spacing) * this.u;
    let pen = Math.round(x * this.u - (align === 'center' ? w / 2 : align === 'right' ? w : 0));
    const base = Math.round(y * this.u);
    for (const ch of text) {
      const g = this.glyph(ch, px, weight);
      if (g.w) this.quad(Math.round(pen) + g.dx + g.w / 2, base + g.dy + g.h / 2, g.w / 2, g.h / 2, 0, GLYPH, 0, g.u, g.v, g.w, g.h, color, alpha);
      pen += g.step + gap;
    }
    return w / this.u;
  }

  /** How wide a line of text would be. */
  width(text: string, size: number, weight = 600, spacing = 0): number {
    const px = Math.max(1, Math.round(size * this.u));
    let w = -spacing * this.u;
    for (const ch of text) w += this.glyph(ch, px, weight).step + spacing * this.u;
    return w / this.u;
  }

  private glyph(ch: string, px: number, weight: number): Glyph {
    const key = `${weight} ${px} ${ch}`;
    return this.glyphs.get(key) ?? this.cut(key, ch, px, weight);
  }

  /** Draws a letter and copies it into the atlas. */
  private cut(key: string, ch: string, px: number, weight: number): Glyph {
    const S = 128;
    if (!this.pencil) {
      const cv = document.createElement('canvas');
      cv.width = cv.height = S;
      this.pencil = cv.getContext('2d', { willReadFrequently: true })!;
    }
    const g = this.pencil;
    g.font = `${weight} ${px}px ${FAMILY}`;
    const m = g.measureText(ch), soft = Math.ceil(px * 0.22);
    const left = Math.ceil(Math.max(0, m.actualBoundingBoxLeft)) + soft + 1, top = Math.ceil(m.actualBoundingBoxAscent) + soft + 1;
    const w = Math.min(S, left + Math.ceil(m.actualBoundingBoxRight) + soft + 1), h = Math.min(S, top + Math.ceil(Math.max(0, m.actualBoundingBoxDescent)) + soft * 2 + 1);
    const made: Glyph = { u: 0, v: 0, w: 0, h: 0, dx: -left, dy: -top, step: m.width };
    if (ch.trim()) {
      if (this.penX + w + 1 > ATLAS_W) {
        this.penX = 1;
        this.penY += this.rowH + 1;
        this.rowH = 0;
      }
      // Full: start again. (What this frame has drawn so far shows the wrong letters, for that one frame.)
      if (this.penY + h + 1 > ATLAS_H) this.wipe();
      made.u = this.penX;
      made.v = this.penY;
      made.w = w;
      made.h = h;
      this.penX += w + 1;
      this.rowH = Math.max(this.rowH, h);
      g.fillStyle = '#000';
      const plane = (channel: number): void => {
        const from = g.getImageData(0, 0, w, h).data;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) this.atlas[((made.v + y) * ATLAS_W + made.u + x) * 2 + channel] = from[(y * w + x) * 4 + 3];
        g.clearRect(0, 0, S, S);
      };
      g.clearRect(0, 0, S, S);
      g.fillText(ch, left, top);
      plane(0);
      g.shadowColor = '#000';
      g.shadowBlur = soft;
      g.shadowOffsetY = Math.max(1, Math.round(px * 0.06));
      g.fillText(ch, left, top);
      g.fillText(ch, left, top);
      g.shadowColor = 'transparent';
      plane(1);
      this.dirty = true;
    }
    this.glyphs.set(key, made);
    return made;
  }
}
