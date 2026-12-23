/**
 * Turns the game's flat 2D module art into material layers for a lit renderer.
 *
 * `Recorder` stands in for a canvas context and writes down what the art code draws. The art runs once per basis
 * palette (all black, base white, paint white...), which gives each operation's colour as
 * `neutral + wb*base + wp*paint + w2*paint2`, so one texture serves every faction and livery. `sculpt` replays the
 * operations as if they were pieces of metal: gradients become bevelled plates and cylinders, dark slots become
 * recesses, dark lines become grooves, and the highlights and shadows that were painted on are left out.
 */
type Seg = (string | number | boolean)[];
interface Paint { kind: 'flat' | 'metal' | 'cyl' | 'linear' | 'radial'; css: string[]; at: number[] }
interface Op {
  type: 'fill' | 'stroke' | 'plate' | 'pipe' | 'rivet' | 'window' | 'panel';
  path: Seg[];
  clips: Seg[][];
  paint: Paint;
  alpha: number;
  width: number;
  args: number[];
  relief: Relief;
}
/** A shape's height set by hand: a bevel this wide, or a dome (hollow if negative) with this gloss. */
type Relief = ['raise', height: number, bevel: number, gloss?: number] | ['dome', height: number, gloss: number] | null;
type Style = string | { kind: Paint['kind']; css: string[]; at: number[]; addColorStop(o: number, c: string): void };

export class Recorder {
  ops: Op[] = [];
  fillStyle: Style = '#000000';
  strokeStyle: Style = '#000000';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'round';
  globalAlpha = 1;
  /** For the next fills: overrides what `sculpt` would make of them. */
  relief: Relief = null;
  shadowColor = '';
  shadowBlur = 0;
  private m = [1, 0, 0, 1, 0, 0];
  private path: Seg[] = [];
  private clips: Seg[][] = [];
  private stack: unknown[][] = [];

  private pt(x: number, y: number): [number, number] {
    const m = this.m;
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }
  save(): void {
    this.stack.push([[...this.m], [...this.clips], this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha]);
  }
  restore(): void {
    const s = this.stack.pop() as [number[], Seg[][], Style, Style, number, number] | undefined;
    if (s) [this.m, this.clips, this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha] = s;
  }
  setTransform(): void {
    this.m = [1, 0, 0, 1, 0, 0];
  }
  translate(x: number, y: number): void {
    [this.m[4], this.m[5]] = this.pt(x, y);
  }
  rotate(a: number): void {
    const [p, q, r, s] = this.m;
    const c = Math.cos(a), n = Math.sin(a);
    this.m = [p * c + r * n, q * c + s * n, r * c - p * n, s * c - q * n, this.m[4], this.m[5]];
  }
  scale(x: number, y: number): void {
    this.m = [this.m[0] * x, this.m[1] * x, this.m[2] * y, this.m[3] * y, this.m[4], this.m[5]];
  }
  beginPath(): void {
    this.path = [];
  }
  moveTo(x: number, y: number): void {
    this.path.push(['M', ...this.pt(x, y)]);
  }
  lineTo(x: number, y: number): void {
    this.path.push(['L', ...this.pt(x, y)]);
  }
  quadraticCurveTo(a: number, b: number, x: number, y: number): void {
    this.path.push(['Q', ...this.pt(a, b), ...this.pt(x, y)]);
  }
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw = false): void {
    const rot = Math.atan2(this.m[1], this.m[0]);
    this.path.push(['A', ...this.pt(x, y), r * Math.hypot(this.m[0], this.m[1]), a0 + rot, a1 + rot, ccw]);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }
  closePath(): void {
    this.path.push(['Z']);
  }
  clip(): void {
    this.clips = [...this.clips, this.path];
  }
  createLinearGradient(...at: number[]): Style {
    return gradient('linear', at);
  }
  createRadialGradient(...at: number[]): Style {
    return gradient('radial', at);
  }
  /** The baker's versions of metalGrad and cylGrad: the plain colour, and what kind of surface it is. */
  tagged(kind: 'metal' | 'cyl', at: number[], css: string): Style {
    const g = gradient(kind, at);
    (g as { css: string[] }).css.push(css);
    return g;
  }
  private push(type: Op['type'], path: Seg[], style: Style, args: number[] = []): void {
    const p: Paint = typeof style === 'string' ? { kind: 'flat', css: [style], at: [] } : { kind: style.kind, css: [...style.css], at: [...style.at] };
    if (p.kind === 'radial') [p.at[0], p.at[1], p.at[3], p.at[4]] = [...this.pt(p.at[0], p.at[1]), ...this.pt(p.at[3], p.at[4])];
    else if (p.at.length) p.at = [...this.pt(p.at[0], p.at[1]), ...this.pt(p.at[2], p.at[3])];
    this.ops.push({ type, path, clips: this.clips, paint: p, alpha: this.globalAlpha, width: this.lineWidth, args, relief: type === 'fill' ? this.relief : null });
  }
  fill(): void {
    this.push('fill', [...this.path], this.fillStyle);
  }
  stroke(): void {
    this.push('stroke', [...this.path], this.strokeStyle);
  }
  private box(x: number, y: number, w: number, h: number): Seg[] {
    const keep = this.path;
    this.path = [];
    this.rect(x, y, w, h);
    const p = this.path;
    this.path = keep;
    return p;
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.push('fill', this.box(x, y, w, h), this.fillStyle);
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    this.push('stroke', this.box(x, y, w, h), this.strokeStyle);
  }
  /** Whole parts the art draws through helpers (see SWAPS in bake.mjs). */
  part(type: 'plate' | 'pipe' | 'rivet' | 'window' | 'panel', args: number[], css = '#000000'): void {
    if (type === 'plate') {
      const [x, y, w, h, k] = args;
      const p: Seg[] = [[x + k, y], [x + w - k, y], [x + w, y + k], [x + w, y + h - k], [x + w - k, y + h], [x + k, y + h], [x, y + h - k], [x, y + k]]
        .map(([a, b], i) => [i ? 'L' : 'M', ...this.pt(a, b)]);
      this.push('plate', [...p, ['Z']], css);
    } else if (type === 'panel') this.push('panel', this.box(args[0], args[1], args[2], args[3]), css);
    else if (type === 'window') this.push('window', this.box(args[0] - args[2] / 2, args[1] - args[3] / 2, args[2], args[3]), css);
    else if (type === 'pipe') this.push('pipe', [['M', ...this.pt(args[0], args[1])], ['L', ...this.pt(args[2], args[3])]], css, [args[4]]);
    else this.push('rivet', [['A', ...this.pt(args[0], args[1]), args[2] * 1.25 + 0.08, 0, 7, false]], css);
  }
}

function gradient(kind: Paint['kind'], at: number[]): Style {
  const css: string[] = [];
  return { kind, css, at, addColorStop: (_o: number, c: string) => void css.push(c) };
}

function parse(css: string): [number, number, number, number] {
  if (css[0] === '#') {
    const n = parseInt(css.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const v = css.slice(css.indexOf('(') + 1, -1).split(',').map(Number);
  return [v[0], v[1], v[2], v[3] ?? 1];
}

/** Runs of the same art under the basis palettes; `glow` holds the emissive context's runs. */
export interface Runs { hull: Op[][]; glow: Op[][] }

export interface Sprite {
  /** Sprite-space position (world units) of the top-left corner, and the size in pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** RGBA8 layers: neutral colour + coverage; normal xy, height, occlusion; base/paint/paint2 weights, gloss; glow. */
  layers: Uint8Array[];
}

const SS = 4;
const MARGIN = 3;
/** Height stored as 1.0, in world units. */
export const HEIGHT_MAX = 8;

export function sculpt(runs: Runs, ppu: number): Sprite {
  const [n0, nb, np, nq, ng] = runs.hull;
  const S = ppu * SS;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const bounds = (op: Op) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    const add = (x: number, y: number, r = 0) => { a = Math.min(a, x - r); b = Math.min(b, y - r); c = Math.max(c, x + r); d = Math.max(d, y + r); };
    for (const s of op.path) {
      if (s[0] === 'A') {
        // Only the part of the circle that's drawn: points along it, with room for the bulge between them.
        const [, x, y, r, a0, a1] = s as number[], back = s[6] as boolean, turn = back ? a0 - a1 : a1 - a0, TAU = Math.PI * 2;
        const sweep = turn >= TAU ? TAU : ((turn % TAU) + TAU) % TAU;
        for (let i = 0; i <= 16; i++) {
          const t = a0 + ((back ? -sweep : sweep) * i) / 16;
          add(x + Math.cos(t) * r, y + Math.sin(t) * r, r * (1 - Math.cos(sweep / 32)));
        }
      }
      else for (let i = 1; i + 1 < s.length; i += 2) add(s[i] as number, s[i + 1] as number);
    }
    const r = op.type === 'stroke' ? op.width / 2 : op.type === 'pipe' ? op.args[0] / 2 : 0;
    return [a - r, b - r, c + r, d + r];
  };
  for (const op of [...n0, ...runs.glow[0]]) {
    if (op.clips.length) continue;
    const [a, b, c, d] = bounds(op);
    x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d);
  }
  x0 = Math.floor(x0 - MARGIN); y0 = Math.floor(y0 - MARGIN);
  const w = Math.ceil((x1 + MARGIN - x0) * ppu), h = Math.ceil((y1 + MARGIN - y0) * ppu);
  const W = w * SS, Hh = h * SS, n = W * Hh;
  const H = new Float32Array(n), A = new Float32Array(n), G = new Float32Array(n).fill(0.4);
  const C = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(n)); // neutral rgb, base, paint, paint2
  const E = [0, 1, 2, 3].map(() => new Float32Array(n)); // trim, window, engine, the module's own light
  const cv = new OffscreenCanvas(W, Hh);
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;

  const trace = (path: Seg[]) => {
    ctx.beginPath();
    for (const s of path) {
      const v = s.slice(1) as number[];
      if (s[0] === 'M') ctx.moveTo(v[0], v[1]);
      else if (s[0] === 'L') ctx.lineTo(v[0], v[1]);
      else if (s[0] === 'Q') ctx.quadraticCurveTo(v[0], v[1], v[2], v[3]);
      else if (s[0] === 'A') ctx.arc(v[0], v[1], v[2], v[3], v[4], s[6] as boolean);
      else ctx.closePath();
    }
  };
  /** Coverage of one operation: the pixels it touches, and a function to visit them. */
  const cover = (op: Op) => {
    const b = bounds(op);
    const bx = Math.max(0, Math.floor((b[0] - x0) * S) - 2), by = Math.max(0, Math.floor((b[1] - y0) * S) - 2);
    const bw = Math.min(W, Math.ceil((b[2] - x0) * S) + 2) - bx, bh = Math.min(Hh, Math.ceil((b[3] - y0) * S) + 2) - by;
    if (bw <= 0 || bh <= 0) return null;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(bx, by, bw, bh);
    ctx.save();
    ctx.setTransform(S, 0, 0, S, -x0 * S, -y0 * S);
    for (const c of op.clips) {
      trace(c);
      ctx.clip();
    }
    trace(op.path);
    ctx.fillStyle = ctx.strokeStyle = '#fff';
    ctx.lineJoin = 'round';
    ctx.lineCap = op.type === 'pipe' ? 'round' : 'butt';
    if (op.type === 'stroke' || op.type === 'pipe') {
      ctx.lineWidth = op.type === 'pipe' ? op.args[0] : op.width;
      ctx.stroke();
    } else ctx.fill();
    ctx.restore();
    const px = ctx.getImageData(bx, by, bw, bh).data;
    const m = new Float32Array(bw * bh);
    for (let i = 0; i < m.length; i++) m[i] = px[i * 4 + 3] / 255;
    return { m, bx, by, bw, bh };
  };

  n0.forEach((op, i) => {
    const cov = cover(op);
    if (!cov) return;
    const { m, bx, by, bw, bh } = cov;
    const at = (k: number) => (by + ((k / bw) | 0)) * W + bx + (k % bw);
    const pick = (o: Op) => parse(o.paint.css[o.paint.kind === 'radial' || o.paint.kind === 'linear' ? Math.floor(o.paint.css.length / 2) : 0]);
    const col = pick(op);
    const diff = (other: Op[]) => { const c = pick(other[i]); return (c[0] + c[1] + c[2] - col[0] - col[1] - col[2]) / 765; };
    const [wb, wp, wq, glass] = [diff(nb), diff(np), diff(nq), diff(ng)];
    const literal = wb + wp + wq < 0.004;
    const hi = Math.max(col[0], col[1], col[2]), lo = Math.min(col[0], col[1], col[2]);
    let alpha = col[3] * op.alpha;

    // The surface already under this shape: most of what it covers.
    const under: number[] = [];
    const stride = Math.max(1, Math.floor(m.length / 4000));
    for (let k = 0; k < m.length; k += stride) if (m[k] > 0.5) under.push(H[at(k)]);
    under.sort((a, b) => a - b);
    const level = under.length ? under[Math.floor(under.length * 0.75)] : 0;

    let shape: ((k: number) => number) | null = null; // absolute height
    let groove = 0;
    let gloss = 0.45;
    const px2u = (k: number): [number, number] => [(bx + (k % bw) + 0.5) / S + x0, (by + ((k / bw) | 0) + 0.5) / S + y0];
    const inside = () => distanceInside(m, bw, bh);
    const raise = (dh: number, bevel: number) => {
      const d = inside();
      shape = (k) => level + dh * Math.min(1, d[k] / S / bevel);
    };
    const dome = (dh: number, base: number) => {
      const d = inside();
      let r = 0;
      for (const v of d) r = Math.max(r, v);
      shape = (k) => { const t = 1 - Math.min(1, d[k] / r); return base + dh * Math.sqrt(1 - t * t); };
    };

    if (op.relief?.[0] === 'raise') { raise(op.relief[1], op.relief[2]); gloss = op.relief[3] ?? 0.45; }
    else if (op.relief) { dome(op.relief[1], level); gloss = op.relief[2]; }
    else if (op.type === 'panel') { shape = () => level + 0.12; gloss = 0.93; }
    else if (op.type === 'plate') raise(0.9, 0.55);
    else if (op.type === 'rivet') { dome(0.24, level); alpha = 0; gloss = 0.6; }
    else if (op.type === 'window') { shape = () => level - 0.25; gloss = 0.92; alpha = 1; }
    else if (op.type === 'pipe') {
      const [, ax, ay] = op.path[0] as number[], [, cx, cy] = op.path[1] as number[];
      const l2 = (cx - ax) ** 2 + (cy - ay) ** 2, r = op.args[0] / 2;
      shape = (k) => {
        const [x, y] = px2u(k);
        const t = Math.max(0, Math.min(1, ((x - ax) * (cx - ax) + (y - ay) * (cy - ay)) / l2));
        return level + 0.15 + Math.sqrt(Math.max(0, r * r - (x - ax - t * (cx - ax)) ** 2 - (y - ay - t * (cy - ay)) ** 2)) * 1.1;
      };
      gloss = 0.55;
    } else if (op.type === 'stroke') {
      if (literal && hi <= 30) { groove = 0.28 * Math.min(1, alpha * 1.2); alpha *= 0.45; gloss = 0.2; }
      else if (literal && col[3] < 1) return; // painted highlight
      else { dome(Math.min(0.35, op.width * 0.45), level); gloss = 0.55; }
    } else if (literal && col[3] < 1 && hi <= 24) {
      const [ba, bb, bc, bd] = bounds(op);
      if (alpha <= 0.55 && Math.min(bc - ba, bd - bb) > 0.5) return; // painted shadow
      const d = inside();
      shape = (k) => level - 0.75 * Math.min(1, d[k] / S / 0.2);
      gloss = 0.12;
    } else if (literal && col[3] < 1 && lo >= 190) return; // painted highlight
    else if (literal && col[3] < 1) { dome(0.62, level); alpha = Math.min(1, alpha * 1.4); } // slats
    else if (op.paint.kind === 'cyl') {
      const [ax, ay, cx, cy] = op.paint.at;
      const l2 = (cx - ax) ** 2 + (cy - ay) ** 2, r = Math.sqrt(l2) / 2, amp = r < 1.5 ? r : 1.5 + (r - 1.5) * 0.4;
      shape = (k) => {
        const [x, y] = px2u(k);
        const t = (((x - ax) * (cx - ax) + (y - ay) * (cy - ay)) / l2) * 2 - 1;
        return level + amp * Math.sqrt(Math.max(0, 1 - t * t));
      };
      gloss = 0.55;
    } else if (glass > 0.05 || op.paint.kind === 'linear') { dome(1.5, level + (glass > 0.05 ? 1 : 0.4)); gloss = glass > 0.05 ? 1 : 0.9; }
    else if (op.paint.kind === 'radial') { dome(1, level + 0.2); gloss = 0.7; }
    else if (op.paint.kind === 'metal') raise(op.path.length === 1 ? 1.1 : 1, 0.6);
    else if (op.clips.length) gloss = 0.5; // stripes painted inside a clip
    else if (literal && hi <= 17) { shape = () => level - 1; gloss = 0.15; }
    else if (wp + wq > wb) gloss = 0.5; // a coat of paint
    else raise(0.45, 0.35);

    for (let k = 0; k < m.length; k++) {
      const c = m[k];
      if (c <= 0) continue;
      const j = at(k);
      if (shape) H[j] += ((shape as (k: number) => number)(k) - H[j]) * c;
      if (groove) H[j] -= groove * c;
      A[j] = Math.max(A[j], op.type === 'rivet' ? A[j] : c);
      const t = c * alpha;
      const to = [col[0] / 255, col[1] / 255, col[2] / 255, wb, wp, wq];
      for (let q = 0; q < 6; q++) C[q][j] += (to[q] - C[q][j]) * t;
      G[j] += (gloss - G[j]) * (op.type === 'rivet' ? c : t);
    }
    if (op.type === 'window') glow(cov, 1, 0.95);
  });

  function glow(cov: NonNullable<ReturnType<typeof cover>>, layer: number, v: number): void {
    for (let k = 0; k < cov.m.length; k++) {
      const j = (cov.by + ((k / cov.bw) | 0)) * W + cov.bx + (k % cov.bw);
      E[layer][j] = Math.max(E[layer][j], cov.m[k] * v);
    }
  }
  runs.glow[0].forEach((op, i) => {
    const c0 = parse(op.paint.css[0]);
    const cov = cover(op);
    if (!cov) return;
    const v = op.alpha * c0[3];
    const w3 = [1, 2, 3].map((r) => { const c = parse(runs.glow[r][i].paint.css[0]); return Math.max(c[0] - c0[0], c[1] - c0[1], c[2] - c0[2]) / 255; });
    if (Math.max(...w3) < 0.01) glow(cov, 3, v);
    else w3.forEach((q, l) => { if (q > 0.01) glow(cov, l, v * q); });
  });

  // Shape to normals and occlusion, at full resolution, then averaged down.
  const Hs = blur(H, W, Hh, S * 0.07);
  const near = blur(H, W, Hh, S * 0.7), far = blur(H, W, Hh, S * 1.9);
  const out = [0, 1, 2, 3].map(() => new Uint8Array(w * h * 4));
  const b8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx = 0, ny = 0, nz = 0, hs = 0, a = 0, ao = 0, gl = 0;
      const c = [0, 0, 0, 0, 0, 0], e = [0, 0, 0, 0];
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const X = x * SS + sx, Y = y * SS + sy, j = Y * W + X;
          const dx = ((Hs[Y * W + Math.min(W - 1, X + 1)] - Hs[Y * W + Math.max(0, X - 1)]) * S) / 2;
          const dy = ((Hs[Math.min(Hh - 1, Y + 1) * W + X] - Hs[Math.max(0, Y - 1) * W + X]) * S) / 2;
          const l = Math.hypot(dx, dy, 1);
          nx -= dx / l; ny -= dy / l; nz += 1 / l;
          hs += H[j];
          a += A[j];
          ao += Math.min(0.85, Math.max(0, near[j] - H[j]) * 0.6 + Math.max(0, far[j] - H[j]) * 0.4);
          gl += G[j] * A[j];
          for (let q = 0; q < 6; q++) c[q] += C[q][j] * A[j];
          for (let q = 0; q < 4; q++) e[q] += E[q][j];
        }
      }
      const N = SS * SS, l = Math.hypot(nx, ny, nz) || 1, o = (y * w + x) * 4, aa = Math.max(a, 1e-4);
      out[0].set([b8(c[0] / aa), b8(c[1] / aa), b8(c[2] / aa), b8(a / N)], o);
      out[1].set([b8((nx / l) * 0.5 + 0.5), b8((ny / l) * 0.5 + 0.5), b8(hs / N / HEIGHT_MAX), b8(1 - ao / N)], o);
      out[2].set([b8(c[3] / aa), b8(c[4] / aa), b8(c[5] / aa), b8(gl / aa)], o);
      out[3].set([b8(e[0] / N), b8(e[1] / N), b8(e[2] / N), b8(e[3] / N)], o);
    }
  }
  return { x: x0, y: y0, w, h, layers: out };
}

/** Distance in pixels from each covered pixel to the shape's edge (exact, two passes of 1D parabolas). */
export function distanceInside(m: ArrayLike<number>, w: number, h: number): Float32Array {
  const INF = 1e12, W = w + 2, Hh = h + 2;
  const f = new Float64Array(W * Hh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) f[(y + 1) * W + x + 1] = m[y * w + x] >= 0.5 ? INF : 0;
  const line = (n: number, get: (i: number) => number, set: (i: number, v: number) => void) => {
    const v = new Int32Array(n), z = new Float64Array(n + 1), g = new Float64Array(n);
    for (let i = 0; i < n; i++) g[i] = get(i);
    let k = 0;
    z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (g[q] + q * q - g[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (g[q] + q * q - g[v[k]] - v[k] * v[k]) / (2 * q - 2 * v[k]); }
      v[++k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; set(q, (q - v[k]) ** 2 + g[v[k]]); }
  };
  for (let x = 0; x < W; x++) line(Hh, (i) => f[i * W + x], (i, v) => { f[i * W + x] = v; });
  for (let y = 0; y < Hh; y++) line(W, (i) => f[y * W + i], (i, v) => { f[y * W + i] = v; });
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = Math.sqrt(f[(y + 1) * W + x + 1]);
  return out;
}

/** Gaussian blur; `wrap` for textures that tile. */
export function blur(src: Float32Array, w: number, h: number, sigma: number, wrap = false): Float32Array {
  if (sigma < 0.2) return src.slice();
  const r = Math.ceil(sigma * 2.6), k = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  const fix = (i: number, n: number) => (wrap ? ((i % n) + n) % n : i < 0 ? 0 : i >= n ? n - 1 : i);
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += src[y * w + fix(x + i, w)] * k[i + r];
    tmp[y * w + x] = s / sum;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[fix(y + i, h) * w + x] * k[i + r];
    out[y * w + x] = s / sum;
  }
  return out;
}
