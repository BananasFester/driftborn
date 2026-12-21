import { Vec, clamp, dist } from '../core/vec';
import { roman } from '../game/explore';
import { FACTIONS } from '../game/factions';
import type { Game } from '../game/game';
import { BIOMES, CHUNK, DRIFT_EDGE, SITE_INFO, chunkCenter, nearestRegions, regionById, tierAt } from '../game/universe';
import { device } from './controls';

/**
 * The star map (M, or tap the radar): everything charted so far. Space the player has flown through is tinted by
 * its region; the rest is dark. Known sites are labelled, signals are question marks. Drag to pan, wheel or
 * pinch (or the buttons) to zoom.
 */
export class StarMap {
  private game: Game;
  /** Centre of the view (world) and pixels per world unit. */
  private centre: Vec = { x: 0, y: 0 };
  private scale = 1 / 120;
  private canvas: HTMLCanvasElement | null = null;
  private pointers = new Map<number, Vec>();
  private pinch = 0;

  constructor(game: Game) {
    this.game = game;
  }

  html(): string {
    const e = this.game.explore;
    const read = e.logs.length;
    const known = e.marked().filter((m) => m.state === 'known').length;
    const close = device.touch ? 'Close' : 'Close <kbd>M</kbd>';
    return `
      <div class="screen starmap-screen">
        <div class="starmap-head">
          <h2>Star map</h2>
          <span class="dim small">${e.regions.size} regions · ${known} sites found · ${read}/${e.logsTotal} logs · survey data ${Math.floor(e.survey)} cr</span>
          <span class="starmap-legend small"><span style="color:#8fe3ff">?</span> signal · ${(['derelict', 'outpost', 'well', 'storm', 'beacon', 'lode'] as const)
            .map((k) => `<span style="color:${SITE_INFO[k].color}">${SITE_INFO[k].icon}</span> ${SITE_INFO[k].label.toLowerCase()}`)
            .join(' · ')}</span>
        </div>
        <canvas class="starmap"></canvas>
        <div class="starmap-buttons">
          <button class="btn small" data-action="map-zoom" data-arg="out" aria-label="Zoom out">−</button>
          <button class="btn small" data-action="map-zoom" data-arg="in" aria-label="Zoom in">+</button>
          <button class="btn small" data-action="map-centre">Ship</button>
          <button class="btn small" data-action="map-home">Haven</button>
          <button class="btn primary small" data-action="close-map">${close}</button>
        </div>
      </div>`;
  }

  /** After the panel's HTML is in place: hook up the canvas and draw. */
  attach(root: HTMLElement, recentre: boolean): void {
    const cv = root.querySelector<HTMLCanvasElement>('canvas.starmap');
    this.canvas = cv;
    if (!cv) return;
    if (recentre) this.centre = { ...this.game.player.pos };
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.pinch = this.spread();
    });
    cv.addEventListener('pointermove', (e) => {
      const last = this.pointers.get(e.pointerId);
      if (!last) return;
      const now = { x: e.clientX, y: e.clientY };
      this.pointers.set(e.pointerId, now);
      if (this.pointers.size >= 2) {
        const s = this.spread();
        if (this.pinch > 0 && s > 0) this.zoom(s / this.pinch);
        this.pinch = s;
      } else {
        this.centre.x -= (now.x - last.x) / this.scale;
        this.centre.y -= (now.y - last.y) / this.scale;
      }
      this.draw();
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      this.pinch = this.spread();
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(e.deltaY > 0 ? 0.85 : 1 / 0.85);
      this.draw();
    }, { passive: false });
    this.draw();
  }

  private spread(): number {
    const ps = [...this.pointers.values()];
    return ps.length >= 2 ? dist(ps[0], ps[1]) : 0;
  }

  zoom(f: number): void {
    this.scale = clamp(this.scale * f, 1 / 1500, 1 / 12);
  }

  centreOn(p: Vec): void {
    this.centre = { ...p };
  }

  draw(): void {
    const cv = this.canvas;
    if (!cv || !cv.isConnected) return;
    const g = this.game;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = this.scale;
    const S = (p: Vec) => [w / 2 + (p.x - this.centre.x) * k, h / 2 + (p.y - this.centre.y) * k] as const;
    const visible = (p: Vec, pad: number) => {
      const [x, y] = S(p);
      return x > -pad && x < w + pad && y > -pad && y < h + pad;
    };

    ctx.fillStyle = '#04060c';
    ctx.fillRect(0, 0, w, h);

    // Charted space, tinted by region.
    const cs = CHUNK * k;
    for (const key of g.explore.charted) {
      const [cx, cy] = key.split(',').map(Number);
      const c = chunkCenter(cx, cy);
      if (!visible(c, cs)) continue;
      const region = nearestRegions(c)[0].region;
      const [x, y] = S({ x: cx * CHUNK, y: cy * CHUNK });
      ctx.fillStyle = BIOMES[region.biome].color;
      ctx.globalAlpha = 0.1 + 0.03 * tierAt(c);
      ctx.fillRect(x, y, cs + 0.5, cs + 0.5);
    }
    ctx.globalAlpha = 1;

    // The Drift: home.
    const [ox, oy] = S({ x: 0, y: 0 });
    ctx.fillStyle = 'rgba(94,224,255,0.07)';
    ctx.strokeStyle = 'rgba(94,224,255,0.4)';
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(ox, oy, DRIFT_EDGE * k, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(143,227,255,0.7)';
    ctx.fillText('THE DRIFT', ox, oy - DRIFT_EDGE * k - 10);

    // Region names.
    ctx.font = `600 ${clamp(Math.round(16000 * k), 10, 16)}px "Segoe UI", system-ui, sans-serif`;
    for (const id of g.explore.regions) {
      const r = regionById(id);
      if (!r) continue;
      // A region reaching into the Drift gets its name just outside the edge, clear of the home stations.
      const c = Math.hypot(r.center.x, r.center.y);
      const at = c < DRIFT_EDGE + 1500 ? { x: (r.center.x / (c || 1)) * (DRIFT_EDGE + 1500), y: (r.center.y / (c || 1)) * (DRIFT_EDGE + 1500) } : r.center;
      if (!visible(at, 200)) continue;
      const [x, y] = S(at);
      ctx.fillStyle = BIOMES[r.biome].color;
      ctx.globalAlpha = 0.75;
      ctx.fillText(`${r.name.toUpperCase()}`, x, y);
      ctx.font = `${clamp(Math.round(11000 * k), 9, 12)}px "Segoe UI", system-ui, sans-serif`;
      ctx.globalAlpha = 0.55;
      ctx.fillText(`${BIOMES[r.biome].label} · Danger ${roman(r.tier)}`, x, y + 15);
      ctx.font = `600 ${clamp(Math.round(16000 * k), 10, 16)}px "Segoe UI", system-ui, sans-serif`;
      ctx.globalAlpha = 1;
    }

    // Drift landmarks.
    ctx.font = '11px "Segoe UI", system-ui, sans-serif';
    for (const poi of g.pois) {
      if (!poi.known || !visible(poi.pos, 50)) continue;
      const [x, y] = S(poi.pos);
      ctx.strokeStyle = poi.color;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3, poi.radius * k), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    for (const st of [g.station('haven'), g.station('gallows'), ...g.bases.map((b) => b.dock)]) {
      if (!st) continue;
      const [x, y] = S(st.pos);
      ctx.fillStyle = FACTIONS[st.faction].color;
      if (st.hulk) {
        // Your own: a diamond.
        ctx.beginPath();
        ctx.moveTo(x, y - 6);
        ctx.lineTo(x + 6, y);
        ctx.lineTo(x, y + 6);
        ctx.lineTo(x - 6, y);
        ctx.closePath();
        ctx.fill();
      } else ctx.fillRect(x - 4, y - 4, 8, 8);
      if (k > 1 / 400 || st.hulk) ctx.fillText(st.name, x, y + 14);
    }

    // Sites.
    const labels = k > 1 / 260;
    for (const { site, state } of g.explore.marked()) {
      if (!visible(site.pos, 80)) continue;
      const [x, y] = S(site.pos);
      if (state === 'signal') {
        ctx.font = 'bold 15px "Segoe UI", system-ui, sans-serif';
        ctx.fillStyle = '#8fe3ff';
        ctx.fillText('?', x, y);
        continue;
      }
      const info = SITE_INFO[site.kind];
      ctx.font = '14px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = info.color;
      ctx.fillText(info.icon, x, y);
      if (labels) {
        ctx.font = '11px "Segoe UI", system-ui, sans-serif';
        ctx.globalAlpha = 0.8;
        ctx.fillText(site.name, x, y + 14);
        ctx.globalAlpha = 1;
      }
    }

    // Quest waypoint and the ship.
    const wp = g.quests.waypoint();
    if (wp) {
      const [x, y] = S(wp);
      ctx.strokeStyle = '#ffd65a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x - 6, y);
      ctx.closePath();
      ctx.stroke();
    }
    const [px, py] = S(g.player.pos);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(g.player.angle);
    ctx.fillStyle = '#5ee0ff';
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5, -5);
    ctx.lineTo(-5, 5);
    ctx.fill();
    ctx.restore();

    // Scale bar.
    const unit = [1000, 5000, 10000, 25000, 50000, 100000].find((u) => u * k > 60) ?? 100000;
    ctx.strokeStyle = 'rgba(195,204,214,0.6)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(12, h - 14);
    ctx.lineTo(12 + unit * k, h - 14);
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(195,204,214,0.7)';
    ctx.font = '10px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(`${unit >= 1000 ? `${unit / 1000}k` : unit}`, 14, h - 24);
  }
}
