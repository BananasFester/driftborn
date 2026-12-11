import { CELL, GRID_LIMIT } from '../game/constants';
import type { Game } from '../game/game';
import { MODULES, MODULE_ORDER } from '../game/modules';
import { canAttach, computeStats, isConnected } from '../game/ship';
import { ALL_RESOURCES, Cost, ModuleType, RESOURCE_INFO, Resource, costText } from '../game/types';
import { drawShipArt } from '../render/shipArt';
import { esc } from './html';

const SCALE = 2.4;
const SIDEBAR = 340;

/** Construction mode: a paused, top-down blueprint view of the player's ship. */
export class BuildUI {
  selected: ModuleType = 'hull';
  private hover: { x: number; y: number } | null = null;
  private game: Game;

  constructor(game: Game) {
    this.game = game;
  }

  enter(): void {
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

  private origin() {
    const { w, h } = this.game.camera;
    return { cx: Math.round((w - SIDEBAR) / 2), cy: Math.round(h / 2), cs: CELL * SCALE };
  }

  update(): void {
    const { input } = this.game;
    const { cx, cy, cs } = this.origin();
    const x = Math.round((input.mouse.x - cx) / cs);
    const y = Math.round((input.mouse.y - cy) / cs);
    this.hover = Math.abs(x) <= GRID_LIMIT && Math.abs(y) <= GRID_LIMIT && input.mouse.x < this.game.camera.w - SIDEBAR ? { x, y } : null;
    if (!this.hover) return;
    if (input.mouseClicked[0]) this.place(this.hover.x, this.hover.y);
    else if (input.mouseClicked[2]) this.remove(this.hover.x, this.hover.y);
  }

  private placeCheck(x: number, y: number): string | null {
    const g = this.game;
    const p = g.player;
    const def = MODULES[this.selected];
    if (p.moduleAt(x, y)) return null; // hovering an existing module: removal, not placement
    if (!canAttach(p.cells, x, y)) return 'Must attach to the frame';
    if (!g.canAfford(def.cost)) return `Need ${costText(def.cost)}`;
    if (def.power > 0 && p.stats.powerUse + def.power > p.stats.powerGen) return `Not enough power (needs ${def.power})`;
    return '';
  }

  private place(x: number, y: number): void {
    const g = this.game;
    const reason = this.placeCheck(x, y);
    if (reason === null) return;
    if (reason) {
      g.msg(reason, '#ff9a5e');
      return;
    }
    const def = MODULES[this.selected];
    g.pay(def.cost);
    g.player.setModules([...g.player.cells, { x, y, type: this.selected }]);
    g.bus.emit({ type: 'built', module: this.selected });
    g.ui.renderPanel();
  }

  private refund(cost: Cost): Cost {
    const out: Cost = {};
    for (const [r, n] of Object.entries(cost)) out[r as Resource] = Math.floor((n ?? 0) / 2);
    return out;
  }

  private removeCheck(x: number, y: number): string {
    const g = this.game;
    const p = g.player;
    const m = p.moduleAt(x, y);
    if (!m) return 'Nothing there';
    if (m.type === 'core') return 'The core stays';
    const rest = p.cells.filter((c) => !(c.x === x && c.y === y));
    if (!isConnected(rest)) return 'Would cut off other modules';
    const after = computeStats(rest);
    if (after.powerUse > after.powerGen) return 'Other modules need this power';
    if (after.cargo < p.stats.cargo && after.cargo < g.cargoUsed()) return 'Cargo would not fit';
    return '';
  }

  private remove(x: number, y: number): void {
    const g = this.game;
    const reason = this.removeCheck(x, y);
    if (reason) {
      g.msg(reason, '#ff9a5e');
      return;
    }
    const m = g.player.moduleAt(x, y)!;
    const back = this.refund(MODULES[m.type].cost);
    for (const [r, n] of Object.entries(back)) g.cargo[r as Resource] += n ?? 0;
    g.player.setModules(g.player.cells.filter((c) => !(c.x === x && c.y === y)));
    g.bus.emit({ type: 'removed', module: m.type });
    g.ui.renderPanel();
  }

  render(ctx: CanvasRenderingContext2D): void {
    const g = this.game;
    const { cx, cy, cs } = this.origin();
    ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    ctx.fillStyle = 'rgba(4,8,14,0.82)';
    ctx.fillRect(0, 0, g.camera.w, g.camera.h);

    const cells = g.player.cells;
    // Grid
    for (let gx = -GRID_LIMIT; gx <= GRID_LIMIT; gx++) {
      for (let gy = -GRID_LIMIT; gy <= GRID_LIMIT; gy++) {
        const sx = cx + gx * cs - cs / 2;
        const sy = cy + gy * cs - cs / 2;
        const attach = canAttach(cells, gx, gy);
        ctx.fillStyle = attach ? 'rgba(94,224,255,0.07)' : 'rgba(255,255,255,0.015)';
        ctx.fillRect(sx + 1, sy + 1, cs - 2, cs - 2);
        ctx.strokeStyle = attach ? 'rgba(94,224,255,0.25)' : 'rgba(255,255,255,0.06)';
        ctx.strokeRect(sx + 0.5, sy + 0.5, cs - 1, cs - 1);
      }
    }

    // Bow marker
    ctx.fillStyle = 'rgba(94,224,255,0.6)';
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('BOW ▶', cx + (GRID_LIMIT + 0.7) * cs, cy + 4);
    ctx.textAlign = 'right';
    ctx.fillText('◀ STERN', cx - (GRID_LIMIT + 0.7) * cs, cy + 4);
    ctx.textAlign = 'center';

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(SCALE, SCALE);
    drawShipArt(ctx, g.player.modules, 'player', { time: performance.now() / 1000, modules: g.player.modules, thrust: 0.3 });
    ctx.restore();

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
        const label = reason || `Right-click: remove ${MODULES[existing.type].name} (refund ${costText(this.refund(MODULES[existing.type].cost))})`;
        this.tooltip(ctx, label, sx + cs / 2, sy - 10, reason ? '#ff9a5e' : '#ffd8a0');
      } else {
        reason = this.placeCheck(x, y) ?? '';
        if (!reason) {
          ctx.save();
          ctx.globalAlpha = 0.6;
          ctx.translate(cx, cy);
          ctx.scale(SCALE, SCALE);
          drawShipArt(ctx, [{ x, y, type: this.selected }], 'player', { time: performance.now() / 1000 });
          ctx.restore();
        }
        ctx.strokeStyle = reason ? 'rgba(255,77,94,0.8)' : '#9be37a';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx + 1, sy + 1, cs - 2, cs - 2);
        this.tooltip(ctx, reason || `${MODULES[this.selected].name}: ${costText(MODULES[this.selected].cost)}`, sx + cs / 2, sy - 10, reason ? '#ff9a5e' : '#c8f5b0');
      }
    }
  }

  private tooltip(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string): void {
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText(text).width + 16;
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
        <div class="dim small">Left-click: place · Right-click: remove (50% refund) · <kbd>B</kbd> done</div>
        <div class="mod-list">${items}</div>
        <div class="mod-desc">${esc(sel.desc)}</div>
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
