import type { Vec } from '../../core/vec';
import { roman } from '../../game/explore';
import { FACTIONS } from '../../game/factions';
import { SENSOR_RANGE } from '../../game/constants';
import { BIOMES, CHUNK, DRIFT_EDGE, SITE_INFO, chunkCenter, nearestRegions, regionById, tierAt, type Biome, type SiteKind } from '../../game/universe';
import { prng } from '../../render/noise';
import { StarMap as Live } from '../../ui/starmap';
import { ratio } from '../page';

/** Stands in for ui/starmap.ts: the same map, handled the same way, drawn as a chart of coloured clouds. */

const TAU = Math.PI * 2;
const FONT = 'Oxanium, "Segoe UI", system-ui, sans-serif';
/** Stars behind the chart: place (0 to 1), size, brightness. */
const STARS = (() => {
  const r = prng(404);
  return Array.from({ length: 260 }, () => [r(), r(), 0.4 + r() ** 3 * 1.3, 0.15 + r() * 0.5]);
})();
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** A soft round cloud in a region's colour, drawn once. */
const clouds = new Map<Biome, HTMLCanvasElement>();
function cloud(biome: Biome): HTMLCanvasElement {
  let cv = clouds.get(biome);
  if (!cv) {
    cv = document.createElement('canvas');
    cv.width = cv.height = 96;
    const g = cv.getContext('2d')!, a = g.createRadialGradient(48, 48, 0, 48, 48, 48), c = BIOMES[biome].color;
    for (const [at, alpha] of [[0, 'c0'], [0.35, '9a'], [0.65, '44'], [0.85, '14'], [1, '00']] as const) a.addColorStop(at, c + alpha);
    g.fillStyle = a;
    g.fillRect(0, 0, 96, 96);
    clouds.set(biome, cv);
  }
  return cv;
}

export class StarMap extends Live {
  override draw(): void {
    const cv = this['canvas'];
    if (!cv?.isConnected) return;
    const game = this['game'], ex = game.explore, k = this['scale'], mid = this['centre'], u = ratio(), w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * u) || cv.height !== Math.round(h * u)) {
      cv.width = Math.round(w * u);
      cv.height = Math.round(h * u);
    }
    const g = cv.getContext('2d')!;
    const X = (p: Vec): number => w / 2 + (p.x - mid.x) * k, Y = (p: Vec): number => h / 2 + (p.y - mid.y) * k;
    const seen = (p: Vec, pad: number): boolean => X(p) > -pad && X(p) < w + pad && Y(p) > -pad && Y(p) < h + pad;
    const text = (s: string, x: number, y: number, size: number, color: string, alpha = 1, weight = 600, spacing = 0): void => {
      g.font = `${weight} ${size}px ${FONT}`;
      if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
      g.globalAlpha = alpha;
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(3,6,12,0.75)';
      g.strokeText(s, x + spacing / 2, y);
      g.fillStyle = color;
      g.fillText(s, x + spacing / 2, y);
      g.globalAlpha = 1;
    };
    const ring = (x: number, y: number, r: number, color: string, alpha: number, line = 1): void => {
      g.globalAlpha = alpha;
      g.strokeStyle = color;
      g.lineWidth = line;
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.stroke();
      g.globalAlpha = 1;
    };
    g.setTransform(u, 0, 0, u, 0, 0);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';

    const deep = g.createRadialGradient(w * 0.4, h * 0.35, 0, w / 2, h / 2, Math.hypot(w, h) * 0.6);
    deep.addColorStop(0, '#0b1424');
    deep.addColorStop(1, '#03060c');
    g.fillStyle = deep;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#cfe2ff';
    for (const [sx, sy, size, bright] of STARS) {
      // They lag behind the chart as it's dragged, which gives it depth.
      const x = (((sx * w - mid.x * k * 0.18 * size) % w) + w) % w, y = (((sy * h - mid.y * k * 0.18 * size) % h) + h) % h;
      g.globalAlpha = bright;
      g.fillRect(x, y, size, size);
    }
    g.globalAlpha = 1;

    // Sectors.
    const step = [5000, 10000, 25000, 50000].find((s) => s * k > 70) ?? 100000;
    g.strokeStyle = 'rgba(110,170,215,0.09)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = Math.ceil((mid.x - w / 2 / k) / step) * step; x < mid.x + w / 2 / k; x += step) {
      g.moveTo(X({ x, y: 0 }), 0);
      g.lineTo(X({ x, y: 0 }), h);
    }
    for (let y = Math.ceil((mid.y - h / 2 / k) / step) * step; y < mid.y + h / 2 / k; y += step) {
      g.moveTo(0, Y({ x: 0, y }));
      g.lineTo(w, Y({ x: 0, y }));
    }
    g.stroke();

    // Charted space: a cloud for each stretch flown through, in its region's colour, denser where it's dangerous.
    const cs = CHUNK * k;
    g.globalCompositeOperation = 'lighter';
    for (const key of ex.charted) {
      const [cx, cy] = key.split(',').map(Number), c = chunkCenter(cx, cy);
      if (!seen(c, cs * 1.2)) continue;
      const size = cs * 2.1;
      g.globalAlpha = 0.17 + 0.03 * tierAt(c);
      g.drawImage(cloud(nearestRegions(c)[0].region.biome), X(c) - size / 2, Y(c) - size / 2, size, size);
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;

    // The Drift: home.
    const ox = X({ x: 0, y: 0 }), oy = Y({ x: 0, y: 0 }), R = DRIFT_EDGE * k;
    const home = g.createRadialGradient(ox, oy, R * 0.2, ox, oy, R);
    home.addColorStop(0, 'rgba(94,224,255,0.03)');
    home.addColorStop(1, 'rgba(94,224,255,0.13)');
    g.fillStyle = home;
    g.beginPath();
    g.arc(ox, oy, R, 0, TAU);
    g.fill();
    g.setLineDash([7, 6]);
    ring(ox, oy, R, '#7fe6ff', 0.55, 1.25);
    g.setLineDash([]);
    text('THE DRIFT', ox, oy - R - 13, 13, '#8fe3ff', 0.9, 700, 2);
    for (const p of game.pois) if (p.known && seen(p.pos, 60)) ring(X(p.pos), Y(p.pos), Math.max(3, p.radius * k), p.color, 0.6);

    // Region names. One that reaches into the Drift gets its name just outside the edge, clear of the home stations.
    for (const id of ex.regions) {
      const r = regionById(id);
      if (!r) continue;
      const c = Math.hypot(r.center.x, r.center.y), out = DRIFT_EDGE + 1500;
      const at = c < out ? { x: (r.center.x / (c || 1)) * out, y: (r.center.y / (c || 1)) * out } : r.center;
      if (!seen(at, 200)) continue;
      const size = clamp(Math.round(17000 * k), 11, 19);
      text(r.name.toUpperCase(), X(at), Y(at), size, BIOMES[r.biome].color, 0.9, 700, size * 0.14);
      text(`${BIOMES[r.biome].label} · Danger ${roman(r.tier)}`, X(at), Y(at) + size, clamp(size - 4, 10, 13), r.tier >= 3 ? '#ff8a94' : '#b6c4d2', 0.75, 500);
    }

    const labels = k > 1 / 260;
    for (const { site, state } of ex.marked()) {
      if (!seen(site.pos, 80)) continue;
      const x = X(site.pos), y = Y(site.pos);
      if (state === 'signal') {
        ring(x, y, 9, '#8fe3ff', 0.5);
        text('?', x, y + 0.5, 13, '#8fe3ff', 1, 700);
        continue;
      }
      this.place(g, site.kind, x, y, site.radius * k);
      if (labels) text(site.name, x, y + 17, 11, '#d5dfe9', 0.85, 500);
    }
    for (const st of [game.station('haven'), game.station('gallows'), ...game.bases.map((b) => b.dock)]) {
      if (!st) continue;
      const x = X(st.pos), y = Y(st.pos), color = FACTIONS[st.faction].color, r = st.hulk ? 7 : 6;
      const shine = g.createRadialGradient(x, y, 0, x, y, 22);
      shine.addColorStop(0, `${color}66`);
      shine.addColorStop(1, `${color}00`);
      g.fillStyle = shine;
      g.fillRect(x - 22, y - 22, 44, 44);
      g.fillStyle = color;
      g.beginPath();
      for (let i = 0, n = st.hulk ? 4 : 6; i < n; i++) g.lineTo(x + Math.cos((i / n) * TAU) * r, y + Math.sin((i / n) * TAU) * r);
      g.fill();
      if (k > 1 / 400 || st.hulk) text(st.name, x, y + 19, 12, color, 1, 600);
    }

    const goal = game.quests.waypoint();
    if (goal) {
      const x = X(goal), y = Y(goal);
      g.strokeStyle = '#ffd65a';
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 0; i < 4; i++) g.lineTo(x + Math.cos((i / 4) * TAU) * 12, y + Math.sin((i / 4) * TAU) * 12);
      g.closePath();
      g.stroke();
    }

    const px = X(game.player.pos), py = Y(game.player.pos);
    g.fillStyle = 'rgba(94,224,255,0.08)';
    g.beginPath();
    g.arc(px, py, SENSOR_RANGE * k, 0, TAU);
    g.fill();
    ring(px, py, SENSOR_RANGE * k, '#5ee0ff', 0.3);
    g.save();
    g.translate(px, py);
    g.rotate(game.player.angle);
    g.shadowColor = '#5ee0ff';
    g.shadowBlur = 10 * u;
    g.fillStyle = '#c9f5ff';
    g.beginPath();
    g.moveTo(10, 0);
    g.lineTo(-7, -6.4);
    g.lineTo(-3.4, 0);
    g.lineTo(-7, 6.4);
    g.fill();
    g.restore();

    // How far is far.
    const unit = [1000, 5000, 10000, 25000, 50000, 100000].find((n) => n * k > 60) ?? 100000;
    g.strokeStyle = 'rgba(195,220,240,0.7)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(14, h - 18);
    g.lineTo(14, h - 13);
    g.lineTo(14 + unit * k, h - 13);
    g.lineTo(14 + unit * k, h - 18);
    g.stroke();
    text(`${unit / 1000} km`, 14 + (unit * k) / 2, h - 25, 11, '#c3d3e0', 0.9, 500);
  }

  /** A sign for each kind of place. */
  private place(g: CanvasRenderingContext2D, kind: SiteKind, x: number, y: number, reach: number): void {
    const color = SITE_INFO[kind].color;
    g.strokeStyle = g.fillStyle = color;
    g.lineWidth = 1.5;
    const shape = (points: [number, number][], fill = true): void => {
      g.beginPath();
      for (const [a, b] of points) g.lineTo(x + a, y + b);
      g.closePath();
      if (fill) g.fill();
      else g.stroke();
    };
    if (kind === 'well' || kind === 'storm') {
      g.globalAlpha = 0.16;
      g.beginPath();
      g.arc(x, y, Math.max(6, reach), 0, TAU);
      g.fill();
      g.globalAlpha = 1;
    }
    if (kind === 'derelict') shape([[-7, -2], [-1, -6], [1, -2], [7, -3], [4, 3], [0, 2], [-3, 6]]);
    else if (kind === 'outpost') {
      shape([[-5, -5], [5, -5], [5, 5], [-5, 5]], false);
      shape([[-2, -2], [2, -2], [2, 2], [-2, 2]]);
    } else if (kind === 'well') {
      for (const r of [2, 5, 8]) {
        g.beginPath();
        g.arc(x, y, r, 0, TAU);
        if (r === 2) g.fill();
        else g.stroke();
      }
    } else if (kind === 'storm') shape([[2, -8], [-5, 1], [-1, 1], [-3, 8], [5, -2], [1, -2]]);
    else if (kind === 'beacon') shape([[0, -8], [1.8, -1.8], [8, 0], [1.8, 1.8], [0, 8], [-1.8, 1.8], [-8, 0], [-1.8, -1.8]]);
    else for (const [a, b] of [[0, -5], [-4.5, 3], [4.5, 3]]) shape([[a, b - 4], [a + 3.4, b], [a, b + 4], [a - 3.4, b]]);
  }
}
