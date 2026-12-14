import { audio } from '../audio/audio';
import { CELL, GRID_LIMIT } from '../game/constants';
import type { Game } from '../game/game';
import { MODULES, MODULE_ORDER } from '../game/modules';
import { type ModuleCell, canAttach, computeStats, isConnected } from '../game/ship';
import { ALL_RESOURCES, Cost, ModuleType, RESOURCE_INFO, Resource, costText } from '../game/types';
import { drawShipArt } from '../render/shipArt';
import { device, hints } from './controls';
import { esc } from './html';

/** Largest on-screen cell size, in CSS pixels. */
const MAX_CELL = 48;

interface View {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Construction mode: a paused, top-down blueprint view of the player's ship. */
export class BuildUI {
  selected: ModuleType = 'hull';
  private hover: { x: number; y: number } | null = null;
  /** Touch: the last tapped cell, and a module waiting for a second tap to be removed. */
  private touchSel: { x: number; y: number } | null = null;
  private pendingRemove: { x: number; y: number } | null = null;
  /** The cropped grid area on small screens. It only grows, so cells don't slide under the finger. */
  private crop: View | null = null;
  private game: Game;

  constructor(game: Game) {
    this.game = game;
  }

  enter(): void {
    this.touchSel = this.pendingRemove = this.crop = null;
    if (!this.game.unlocked.has(this.selected)) this.selected = 'hull';
    this.game.ui.show('build');
  }

  exit(): void {
    this.game.ui.show(this.game.dockedAt ? 'station' : 'none');
  }

  select(type: ModuleType): void {
    if (this.game.unlocked.has(type)) this.selected = type;
    this.game.ui.renderPanel();
  }

  /**
   * Where the grid sits on screen. The free area is the canvas minus the sidebar. If the whole
   * 11x11 grid would make cells too small to tap, only the ship plus a margin is shown: two cells
   * at first, growing when a module is fitted at the edge so there's always a free ring to build on.
   */
  private origin(): { cx: number; cy: number; cs: number; v: View; full: boolean } {
    const { w, h } = this.game.camera;
    let ax1 = w;
    let ay1 = h;
    const panel = document.querySelector<HTMLElement>('.build-panel');
    if (panel) {
      const r = panel.getBoundingClientRect();
      if (r.width < w * 0.8) ax1 = r.left;
      else ay1 = r.top;
    }
    const n = GRID_LIMIT * 2 + 1;
    const fullCs = Math.min((ax1 - 160) / n, (ay1 - 50) / n);
    let v: View = { x0: -GRID_LIMIT, x1: GRID_LIMIT, y0: -GRID_LIMIT, y1: GRID_LIMIT };
    const full = fullCs >= 38;
    if (!full) {
      const cells = this.game.player.design;
      const minX = Math.min(...cells.map((c) => c.x));
      const maxX = Math.max(...cells.map((c) => c.x));
      const minY = Math.min(...cells.map((c) => c.y));
      const maxY = Math.max(...cells.map((c) => c.y));
      const c = this.crop ?? { x0: minX - 2, x1: maxX + 2, y0: minY - 2, y1: maxY + 2 };
      if (minX - 1 < c.x0) c.x0 = minX - 2;
      if (maxX + 1 > c.x1) c.x1 = maxX + 2;
      if (minY - 1 < c.y0) c.y0 = minY - 2;
      if (maxY + 1 > c.y1) c.y1 = maxY + 2;
      this.crop = c;
      v = {
        x0: Math.max(-GRID_LIMIT, c.x0),
        x1: Math.min(GRID_LIMIT, c.x1),
        y0: Math.max(-GRID_LIMIT, c.y0),
        y1: Math.min(GRID_LIMIT, c.y1),
      };
    }
    const cols = v.x1 - v.x0 + 1;
    const rows = v.y1 - v.y0 + 1;
    const cs = Math.floor(Math.max(16, Math.min(MAX_CELL, (ax1 - (full ? 160 : 24)) / cols, (ay1 - (full ? 50 : 64)) / rows)));
    const cx = Math.round(ax1 / 2 - ((v.x0 + v.x1) / 2) * cs);
    const cy = Math.round(ay1 / 2 + (full ? 0 : 10) - ((v.y0 + v.y1) / 2) * cs);
    return { cx, cy, cs, v, full };
  }

  private cellAt(px: number, py: number): { x: number; y: number } | null {
    const { cx, cy, cs, v } = this.origin();
    const x = Math.round((px - cx) / cs);
    const y = Math.round((py - cy) / cs);
    return x >= v.x0 && x <= v.x1 && y >= v.y0 && y <= v.y1 ? { x, y } : null;
  }

  update(): void {
    const { input } = this.game;
    if (device.touch) {
      this.hover = this.touchSel;
      return;
    }
    this.hover = this.cellAt(input.mouse.x, input.mouse.y);
    if (!this.hover) return;
    if (input.mouseClicked[0]) this.place(this.hover.x, this.hover.y);
    else if (input.mouseClicked[2]) this.remove(this.hover.x, this.hover.y);
  }

  /** Touch: tap a free cell to fit the selected module; tap a module twice to remove it. */
  tap(px: number, py: number): void {
    const cell = this.cellAt(px, py);
    if (!cell) {
      this.touchSel = this.pendingRemove = null;
      return;
    }
    const { x, y } = cell;
    this.touchSel = cell;
    if (this.game.player.moduleAt(x, y)) {
      if (this.pendingRemove?.x === x && this.pendingRemove.y === y) {
        this.remove(x, y);
        this.pendingRemove = this.touchSel = null;
      } else {
        this.pendingRemove = cell;
      }
      return;
    }
    this.pendingRemove = null;
    // Clear the selection on success so the new module doesn't immediately offer to be removed.
    if (this.place(x, y)) this.touchSel = null;
  }

  /** What a click on a free cell fits: the selected module, or the one shot off from there. */
  private placing(x: number, y: number): { type: ModuleType; rebuild: boolean } {
    const ghost = this.game.player.designAt(x, y);
    return ghost ? { type: ghost.type, rebuild: true } : { type: this.selected, rebuild: false };
  }

  private placeCheck(x: number, y: number): string | null {
    const g = this.game;
    const p = g.player;
    if (p.moduleAt(x, y)) return null; // hovering an existing module: removal, not placement
    const { type, rebuild } = this.placing(x, y);
    const def = MODULES[type];
    if (!canAttach(p.cells, x, y)) return rebuild ? 'Rebuild what it was attached to first' : 'Must attach to the frame';
    if (!g.canAfford(def.cost)) return `Need ${costText(def.cost)}`;
    if (def.power > 0 && p.stats.powerUse + def.power > p.stats.powerGen) return `Not enough power (needs ${def.power})`;
    return '';
  }

  private place(x: number, y: number): boolean {
    const g = this.game;
    const reason = this.placeCheck(x, y);
    if (reason === null) return false;
    if (reason) {
      audio.sfx('error');
      g.msg(reason, '#ff9a5e');
      return false;
    }
    const { type } = this.placing(x, y);
    audio.sfx('build_place');
    g.pay(MODULES[type].cost);
    g.player.fit({ x, y, type });
    g.bus.emit({ type: 'built', module: type });
    g.ui.renderPanel();
    return true;
  }

  private refund(cost: Cost): Cost {
    const out: Cost = {};
    for (const [r, n] of Object.entries(cost)) out[r as Resource] = Math.floor((n ?? 0) / 2);
    return out;
  }

  private removeCheck(x: number, y: number): string {
    const g = this.game;
    const p = g.player;
    const m = p.designAt(x, y);
    if (!m) return 'Nothing there';
    if (m.type === 'core') return 'The core stays';
    const off = (c: ModuleCell) => !(c.x === x && c.y === y);
    if (!isConnected(p.design.filter(off)) || !isConnected(p.cells.filter(off))) return 'Would cut off other modules';
    const rest = p.cells.filter(off);
    const after = computeStats(rest);
    if (after.powerUse > after.powerGen) return 'Other modules need this power';
    if (after.cargo < p.stats.cargo && after.cargo < g.cargoUsed()) return 'Cargo would not fit';
    return '';
  }

  private remove(x: number, y: number): void {
    const g = this.game;
    const reason = this.removeCheck(x, y);
    if (reason) {
      audio.sfx('error');
      g.msg(reason, '#ff9a5e');
      return;
    }
    audio.sfx('build_remove');
    const m = g.player.designAt(x, y)!;
    // A shot-off module is only dropped from the design: there's nothing left of it to salvage.
    if (g.player.moduleAt(x, y)) {
      const back = this.refund(MODULES[m.type].cost);
      for (const [r, n] of Object.entries(back)) g.cargo[r as Resource] += n ?? 0;
    }
    g.player.unfit(x, y);
    g.bus.emit({ type: 'removed', module: m.type });
    g.ui.renderPanel();
  }

  render(ctx: CanvasRenderingContext2D): void {
    const g = this.game;
    const { cx, cy, cs, v, full } = this.origin();
    const k = cs / CELL;
    ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    ctx.fillStyle = 'rgba(4,8,14,0.82)';
    ctx.fillRect(0, 0, g.camera.w, g.camera.h);

    const cells = g.player.cells;
    // Grid
    for (let gx = v.x0; gx <= v.x1; gx++) {
      for (let gy = v.y0; gy <= v.y1; gy++) {
        const sx = cx + gx * cs - cs / 2;
        const sy = cy + gy * cs - cs / 2;
        const attach = canAttach(cells, gx, gy);
        ctx.fillStyle = attach ? 'rgba(94,224,255,0.07)' : 'rgba(255,255,255,0.015)';
        ctx.fillRect(sx + 1, sy + 1, cs - 2, cs - 2);
        ctx.strokeStyle = attach ? 'rgba(94,224,255,0.25)' : 'rgba(255,255,255,0.06)';
        ctx.strokeRect(sx + 0.5, sy + 0.5, cs - 1, cs - 1);
      }
    }

    // Bow / stern markers
    ctx.fillStyle = 'rgba(94,224,255,0.6)';
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    if (full) {
      ctx.textAlign = 'left';
      ctx.fillText('BOW ▶', cx + (v.x1 + 0.7) * cs, cy + 4);
      ctx.textAlign = 'right';
      ctx.fillText('◀ STERN', cx + (v.x0 - 0.7) * cs, cy + 4);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText('◀ STERN   ·   BOW ▶', cx + ((v.x0 + v.x1) / 2) * cs, cy + (v.y0 - 0.5) * cs - 10);
    }
    ctx.textAlign = 'center';

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(k, k);
    drawShipArt(ctx, g.player.modules, 'player', { time: performance.now() / 1000, modules: g.player.modules, thrust: 0.3 });
    ctx.restore();

    // Shot-off modules: ghosts in the design, waiting to be rebuilt.
    for (const c of g.player.missing) {
      ctx.save();
      ctx.globalAlpha = 0.2;
      ctx.translate(cx + c.x * cs, cy + c.y * cs);
      ctx.scale(k, k);
      drawShipArt(ctx, [{ x: 0, y: 0, type: c.type }], 'player', { time: 0 });
      ctx.restore();
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(255,140,90,0.7)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx + c.x * cs - cs / 2 + 2, cy + c.y * cs - cs / 2 + 2, cs - 4, cs - 4);
      ctx.restore();
    }

    if (this.hover) {
      const { x, y } = this.hover;
      const sx = cx + x * cs - cs / 2;
      const sy = cy + y * cs - cs / 2;
      const existing = g.player.moduleAt(x, y);
      let reason: string;
      if (existing) {
        reason = this.removeCheck(x, y);
        ctx.strokeStyle = reason ? '#ff4d5e' : '#ffb347';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 1, sy + 1, cs - 2, cs - 2);
        const what = `${MODULES[existing.type].name} (refund ${costText(this.refund(MODULES[existing.type].cost))})`;
        const label = reason || (device.touch ? `Tap again to remove ${what}` : `Right-click: remove ${what}`);
        this.tooltip(ctx, label, sx + cs / 2, sy - 10, reason ? '#ff9a5e' : '#ffd8a0');
      } else {
        const { type, rebuild } = this.placing(x, y);
        reason = this.placeCheck(x, y) ?? '';
        if (!reason) {
          ctx.save();
          ctx.globalAlpha = 0.6;
          // Drawn at the origin and moved into place, so every cell shares one cached sprite.
          ctx.translate(cx + x * cs, cy + y * cs);
          ctx.scale(k, k);
          drawShipArt(ctx, [{ x: 0, y: 0, type }], 'player', { time: performance.now() / 1000 });
          ctx.restore();
        }
        ctx.strokeStyle = reason ? 'rgba(255,77,94,0.8)' : '#9be37a';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 1, sy + 1, cs - 2, cs - 2);
        const offer = `${rebuild ? 'Rebuild ' : ''}${MODULES[type].name}: ${costText(MODULES[type].cost)}`;
        const drop = rebuild && !device.touch && !this.removeCheck(x, y) ? ' · Right-click: drop it from the design' : '';
        this.tooltip(ctx, (reason || offer) + drop, sx + cs / 2, sy - 10, reason ? '#ff9a5e' : '#c8f5b0');
      }
    }
  }

  private tooltip(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): void {
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(text).width + 16;
    // Keep the label on screen (and off the sidebar).
    const panel = document.querySelector<HTMLElement>('.build-panel')?.getBoundingClientRect();
    const right = panel && panel.width < this.game.camera.w * 0.8 ? panel.left : this.game.camera.w;
    x = Math.max(w / 2 + 6, Math.min(right - w / 2 - 6, x));
    y = Math.max(30, y);
    ctx.fillStyle = 'rgba(8,12,20,0.92)';
    ctx.fillRect(x - w / 2, y - 22, w, 24);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y - 5);
  }

  sidebarHtml(): string {
    const g = this.game;
    const s = g.player.stats;
    const items = MODULE_ORDER.map((type) => {
      const d = MODULES[type];
      if (!g.unlocked.has(type)) {
        return `<div class="mod locked"><span class="swatch" style="background:#222"></span><div><b>Unknown module</b><div class="dim">Blueprint required</div></div></div>`;
      }
      const afford = g.canAfford(d.cost);
      const power = d.power === 0 ? '' : d.power < 0 ? ` · <span class="pos">+${-d.power} power</span>` : ` · ${d.power} power`;
      return `<button class="mod ${type === this.selected ? 'sel' : ''} ${afford ? '' : 'poor'}" data-action="select" data-arg="${type}">
        <span class="swatch" style="background:${d.color};border-color:${d.accent}"></span>
        <div><b>${esc(d.name)}</b><div class="dim">${esc(costText(d.cost))}${power}</div></div></button>`;
    }).join('');
    const sel = MODULES[this.selected];
    const res = ALL_RESOURCES.map((r) => `<span style="color:${RESOURCE_INFO[r].color}">${RESOURCE_INFO[r].name} ${g.cargo[r]}</span>`).join(' · ');
    const row = (k: string, v: string) => `<div class="stat"><span>${k}</span><span>${v}</span></div>`;
    return `
      <div class="panel side-panel build-panel">
        <h2>Construction</h2>
        <div class="dim small">${
          device.touch
            ? 'Tap a free cell to fit the selected module. Tap a module twice to remove it (50% refund).'
            : 'Left-click: place · Right-click: remove (50% refund) · <kbd>B</kbd> done'
        }</div>
        <div class="mod-list">${items}</div>
        <div class="mod-desc">${esc(hints(sel.desc))}</div>
        <h3>Ship</h3>
        ${row('Hull', `${Math.ceil(g.player.hull)} / ${s.maxHull}`)}
        ${row('Shield', s.maxShield ? `${s.maxShield} (+${s.shieldRegen.toFixed(0)}/s)` : 'none')}
        ${row('Power', `<span class="${s.powerUse > s.powerGen ? 'neg' : ''}">${s.powerUse} / ${s.powerGen}</span>`)}
        ${row('Mass', `${s.mass}`)}
        ${row('Top speed', `${Math.round(s.topSpeed)} m/s`)}
        ${row('Turn rate', `${((s.turnRate * 180) / Math.PI).toFixed(0)}°/s`)}
        ${row('Firepower', s.dps ? `${s.dps.toFixed(0)} dps` : 'none')}
        ${row('Mining', s.miningRate ? `${s.miningRate}/s` : 'none')}
        ${row('Cargo', `${g.cargoUsed()} / ${s.cargo}`)}
        <div class="res small">${res}</div>
        <button class="btn primary" data-action="build-done">Done</button>
      </div>`;
  }
}
