import { audio } from '../audio/audio';
import { CELL } from '../game/constants';
import type { Game } from '../game/game';
import type { PlayerBase } from '../game/base';
import { HULLS, MAX_HULL } from '../game/hulls';
import {
  CATEGORY_LABEL,
  MAX_MK,
  MODULES,
  MODULE_ORDER,
  RARITY,
  STATION_ORDER,
  type Category,
  type ModuleDef,
  type Mk,
  defOf,
  fittedCost,
  moduleDef,
  refitCost,
  weaponDps,
} from '../game/modules';
import { type ModuleCell, type Ship, canAttach, computeStats, isConnected } from '../game/ship';
import { ALL_RESOURCES, Cost, ModuleType, RESOURCE_INFO, Resource, costText } from '../game/types';
import { GLOWS, HULL_PAINTS, STRIPES, type Stripe } from '../render/livery';
import { drawShipArt } from '../render/shipArt';
import { device, hints } from './controls';
import { esc } from './html';

/** Largest on-screen cell size, in CSS pixels. */
const MAX_CELL = 48;
const MK_LABEL = ['', 'Mk I', 'Mk II', 'Mk III'];

interface View {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The shipyard's tabs: fit and remove modules, refit them to Mk II and III, or paint and name the ship. */
export type BuildTab = 'build' | 'refit' | 'paint';

/**
 * What build mode is working on: the player's own ship, a ship of their fleet, or one of their stations (whose
 * menu offers station modules). Fleet ships and stations are only edited docked at a station of the player's.
 */
export type BuildTarget = { kind: 'player' } | { kind: 'fleet'; ship: Ship } | { kind: 'station'; base: PlayerBase };

/** One line of what a module does, for the sidebar. */
export function moduleSummary(d: ModuleDef): string {
  const parts = [`${Math.round(d.hp)} hp`];
  const w = d.weapon;
  if (w) {
    const dmg = Math.round(w.damage * 10) / 10;
    const kind = w.kind ?? 'bolt';
    parts.push(
      kind === 'flak' ? `${w.pellets}×${dmg} dmg shrapnel` : kind === 'missile' ? `${w.volley}×${dmg} dmg homing` : kind === 'beam' ? `${dmg} dmg beam${w.chain ? `, jumps to ${w.chain}` : ''}` : kind === 'rail' ? `${dmg} dmg, pierces ${w.pierce}` : `${dmg} dmg`,
      `range ${w.range}`,
      `${weaponDps(w).toFixed(0)} dps`,
    );
  }
  if (d.thrust && d.type !== 'core') parts.push(`${Math.round(d.thrust)} thrust`);
  if (d.shield) parts.push(`${Math.round(d.shield)} shield, +${Math.round(d.shieldRegen ?? 0)}/s`);
  if (d.cargo && d.type !== 'core') parts.push(`+${d.cargo} cargo`);
  if (d.mining) parts.push(`${d.mining.rate.toFixed(1)}/s mining`);
  if (d.pointDefense) parts.push(`stops missiles within ${d.pointDefense.range}`);
  if (d.power < 0) parts.push(`+${-d.power} power`);
  else if (d.power > 0) parts.push(`${d.power} power`);
  return parts.join(' · ');
}

/** Construction mode: a paused, top-down blueprint view of the player's ship. */
export class BuildUI {
  selected: ModuleType = 'hull';
  tab: BuildTab = 'build';
  private hover: { x: number; y: number } | null = null;
  /** Touch: the last tapped cell, and a module waiting for a second tap to be removed. */
  private touchSel: { x: number; y: number } | null = null;
  private pendingRemove: { x: number; y: number } | null = null;
  /** Refit tab: the module picked for a refit. */
  private refitSel: { x: number; y: number } | null = null;
  /** The cropped grid area on small screens. It only grows, so cells don't slide under the finger. */
  private crop: View | null = null;
  private game: Game;
  target: BuildTarget = { kind: 'player' };

  constructor(game: Game) {
    this.game = game;
  }

  /** The ship being built on. */
  get ship(): Ship {
    const t = this.target;
    return t.kind === 'player' ? this.game.player : t.kind === 'fleet' ? t.ship : t.base.hulk;
  }

  private get station(): boolean {
    return this.target.kind === 'station';
  }

  /** The modules the menu offers: station modules and the ship modules that work on a station, or ship modules. */
  private get palette(): ModuleType[] {
    return this.station ? STATION_ORDER : MODULE_ORDER;
  }

  /** Whether a module can be built here: in the palette, and its blueprint known (station modules need none). */
  private available(type: ModuleType): boolean {
    return this.palette.includes(type) && (!!MODULES[type].station || this.game.unlocked.has(type));
  }

  enter(tab: BuildTab = 'build', target: BuildTarget = { kind: 'player' }): void {
    this.touchSel = this.pendingRemove = this.refitSel = this.crop = null;
    this.target = target;
    this.tab = tab;
    if (!this.available(this.selected)) this.selected = this.station ? 'truss' : 'hull';
    this.game.ui.show('build');
  }

  exit(): void {
    this.game.ui.show(this.game.dockedAt ? 'station' : 'none');
  }

  setTab(tab: BuildTab): void {
    if (tab === this.tab) return;
    this.tab = tab;
    this.touchSel = this.pendingRemove = this.refitSel = null;
    this.game.ui.renderPanel();
  }

  select(type: ModuleType): void {
    if (this.available(type)) this.selected = type;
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
    const L = this.ship.gridLimit;
    const n = L * 2 + 1;
    const fullCs = Math.min((ax1 - 160) / n, (ay1 - 50) / n);
    let v: View = { x0: -L, x1: L, y0: -L, y1: L };
    // Big frames don't fit at a comfortable size: show the ship and a margin round it instead.
    const full = fullCs >= (L > 5 ? 26 : 38);
    if (!full) {
      const cells = this.ship.design;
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
        x0: Math.max(-L, c.x0),
        x1: Math.min(L, c.x1),
        y0: Math.max(-L, c.y0),
        y1: Math.min(L, c.y1),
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
      this.hover = this.tab === 'build' ? this.touchSel : null;
      return;
    }
    this.hover = this.tab === 'paint' ? null : this.cellAt(input.mouse.x, input.mouse.y);
    if (!this.hover) return;
    if (this.tab === 'refit') {
      if (input.mouseClicked[0]) this.pickRefit(this.hover.x, this.hover.y);
      return;
    }
    if (input.mouseClicked[0]) this.place(this.hover.x, this.hover.y);
    else if (input.mouseClicked[2]) this.remove(this.hover.x, this.hover.y);
  }

  /** Touch: tap a free cell to fit the selected module; tap a module twice to remove it. Refit: tap to pick. */
  tap(px: number, py: number): void {
    if (this.tab === 'paint') return;
    const cell = this.cellAt(px, py);
    if (this.tab === 'refit') {
      if (cell) this.pickRefit(cell.x, cell.y);
      return;
    }
    if (!cell) {
      this.touchSel = this.pendingRemove = null;
      return;
    }
    const { x, y } = cell;
    this.touchSel = cell;
    if (this.ship.partAt(x, y)) {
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

  // ---------------------------------------------------------------- build

  /** What a click on a free cell fits: the selected module. */
  private placing(x: number, y: number): { cell: ModuleCell; cost: Cost } {
    return { cell: { x, y, type: this.selected }, cost: MODULES[this.selected].cost };
  }

  private placeCheck(x: number, y: number): string | null {
    const g = this.game;
    const p = this.ship;
    if (p.partAt(x, y)) return null; // hovering an existing module: removal, not placement
    const { cell, cost } = this.placing(x, y);
    const def = defOf(cell);
    if (!this.available(cell.type)) return 'Not available here';
    if (!canAttach(p.cells, x, y, p.gridLimit)) {
      const L = p.gridLimit;
      return Math.abs(x) > L || Math.abs(y) > L ? `The ${HULLS[p.hullClass].name.toLowerCase()} frame ends here` : 'Must attach to the frame';
    }
    if (!g.canAfford(cost)) return `Need ${costText(cost)}`;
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
    const { cell, cost } = this.placing(x, y);
    audio.sfx('build_place');
    g.pay(cost);
    this.ship.fit(cell);
    if (this.target.kind === 'player') g.bus.emit({ type: 'built', module: cell.type });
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
    const p = this.ship;
    const m = p.designAt(x, y);
    if (!m) return 'Nothing there';
    if (x === 0 && y === 0) return this.station ? 'The hub stays' : 'The core stays';
    const off = (c: ModuleCell) => !(c.x === x && c.y === y);
    if (!isConnected(p.design.filter(off))) return 'Would cut off other modules';
    const after = computeStats(p.modules.filter(off));
    if (after.powerUse > after.powerGen) return 'Other modules need this power';
    const room = p.stats.cargo - (defOf(m).cargo ?? 0);
    if (this.target.kind === 'player' && room < g.cargoUsed()) return 'Cargo would not fit';
    if (this.target.kind === 'station' && room < this.target.base.stored) return 'Storage would not fit';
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
    const m = this.ship.designAt(x, y)!;
    g.receive(this.refund(fittedCost(m)));
    this.ship.unfit(x, y);
    if (this.target.kind === 'player') g.bus.emit({ type: 'removed', module: m.type });
    g.ui.renderPanel();
  }

  // ---------------------------------------------------------------- refit

  private pickRefit(x: number, y: number): void {
    const p = this.ship;
    if (!p.designAt(x, y)) {
      this.refitSel = null;
    } else {
      this.refitSel = { x, y };
      audio.sfx('click');
    }
    this.game.ui.renderPanel();
  }

  /** Why the picked module can't be refitted now, or '' if it can. */
  private refitCheck(c: ModuleCell): string {
    const g = this.game;
    const mk = c.mk ?? 1;
    if (mk >= MAX_MK) return 'Fully refitted';
    if (!g.dockedAt) return 'Refits need a shipyard: dock at a station';
    const cost = refitCost(c.type, (mk + 1) as Mk);
    if (!g.canAfford(cost)) return `Need ${costText(cost)}`;
    return '';
  }

  /** Refit the picked module to the next level. */
  refit(): void {
    const g = this.game;
    const c = this.refitSel && this.ship.designAt(this.refitSel.x, this.refitSel.y);
    if (!c) return;
    const reason = this.refitCheck(c);
    if (reason) {
      audio.sfx('error');
      g.msg(reason, '#ff9a5e');
      return;
    }
    const mk = ((c.mk ?? 1) + 1) as Mk;
    g.pay(refitCost(c.type, mk));
    this.ship.refit(c.x, c.y, mk);
    audio.sfx('refit');
    g.msg(`${MODULES[c.type].name} refitted to ${MK_LABEL[mk]}.`, '#9be37a');
    g.ui.renderPanel();
  }

  // ---------------------------------------------------------------- paint

  paint(what: string): void {
    const g = this.game;
    const [kind, id] = what.split(':');
    const l = { ...g.livery };
    if (kind === 'hull' && HULL_PAINTS[id]) l.hull = id;
    else if (kind === 'glow' && GLOWS[id]) l.glow = id;
    else if (kind === 'stripe' && id in STRIPES) l.stripe = id as Stripe;
    else return;
    g.setLivery(l);
    g.ui.renderPanel();
  }

  rename(name: string): void {
    const g = this.game;
    const clean = cleanName(name);
    if (!clean) {
      audio.sfx('error');
      return;
    }
    if (this.target.kind === 'station') this.target.base.rename(clean);
    else this.ship.name = clean;
    g.msg(this.station ? `The station is ${clean} now.` : `She's the ${clean} now.`, '#9be37a');
    g.ui.renderPanel();
  }

  /** Refit the hull being built on to the next class (docked at a station of yours with a shipyard). */
  upgradeHull(): void {
    this.game.upgradeHull(this.ship);
    this.crop = null;
    this.game.ui.renderPanel();
  }

  // ---------------------------------------------------------------- drawing

  render(ctx: CanvasRenderingContext2D): void {
    const g = this.game;
    const { cx, cy, cs, v, full } = this.origin();
    const k = cs / CELL;
    ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    ctx.fillStyle = 'rgba(4,8,14,0.82)';
    ctx.fillRect(0, 0, g.camera.w, g.camera.h);

    const cells = this.ship.cells;
    const limit = this.ship.gridLimit;
    // Grid
    for (let gx = v.x0; gx <= v.x1; gx++) {
      for (let gy = v.y0; gy <= v.y1; gy++) {
        const sx = cx + gx * cs - cs / 2;
        const sy = cy + gy * cs - cs / 2;
        const attach = this.tab === 'build' && canAttach(cells, gx, gy, limit);
        ctx.fillStyle = attach ? 'rgba(94,224,255,0.07)' : 'rgba(255,255,255,0.015)';
        ctx.fillRect(sx + 1, sy + 1, cs - 2, cs - 2);
        ctx.strokeStyle = attach ? 'rgba(94,224,255,0.25)' : 'rgba(255,255,255,0.06)';
        ctx.strokeRect(sx + 0.5, sy + 0.5, cs - 1, cs - 1);
      }
    }

    // Bow / stern markers (a station has neither)
    ctx.fillStyle = 'rgba(94,224,255,0.6)';
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    if (this.station) {
      // nothing
    } else if (full) {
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
    drawShipArt(ctx, this.ship.design, 'player', { time: performance.now() / 1000, modules: this.ship.parts, thrust: this.station ? 0 : 0.3 });
    ctx.restore();

    // Knocked-out modules: outlined, so they're easy to find.
    for (const c of this.ship.offline) {
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = 'rgba(255,140,90,0.7)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx + c.x * cs - cs / 2 + 2, cy + c.y * cs - cs / 2 + 2, cs - 4, cs - 4);
      ctx.restore();
    }

    if (this.tab === 'refit') this.renderRefit(ctx, cx, cy, cs);
    else if (this.tab === 'build' && this.hover) this.renderHover(ctx, cx, cy, cs, k);
  }

  private renderRefit(ctx: CanvasRenderingContext2D, cx: number, cy: number, cs: number): void {
    const g = this.game;
    // Every module's level in its corner.
    ctx.font = `700 ${Math.max(9, Math.round(cs * 0.24))}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'right';
    for (const c of this.ship.design) {
      const mk = c.mk ?? 1;
      if (mk < 2) continue;
      const sx = cx + c.x * cs + cs / 2 - 3;
      const sy = cy + c.y * cs - cs / 2 + Math.max(10, cs * 0.28);
      ctx.fillStyle = 'rgba(4,8,14,0.75)';
      ctx.fillText(mk === 2 ? 'II' : 'III', sx + 1, sy + 1);
      ctx.fillStyle = mk === 3 ? '#ffd65a' : '#9be37a';
      ctx.fillText(mk === 2 ? 'II' : 'III', sx, sy);
    }
    ctx.textAlign = 'center';
    const mark = (at: { x: number; y: number }, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(cx + at.x * cs - cs / 2 + 1, cy + at.y * cs - cs / 2 + 1, cs - 2, cs - 2);
    };
    if (this.hover && this.ship.designAt(this.hover.x, this.hover.y)) {
      const c = this.ship.designAt(this.hover.x, this.hover.y)!;
      mark(this.hover, 'rgba(255,255,255,0.5)');
      const mk = c.mk ?? 1;
      const label = mk >= MAX_MK ? `${MODULES[c.type].name}: Mk III` : `${MODULES[c.type].name}: ${MK_LABEL[mk]} → ${MK_LABEL[mk + 1]} (${costText(refitCost(c.type, (mk + 1) as Mk))})`;
      this.tooltip(ctx, label, cx + this.hover.x * cs, cy + this.hover.y * cs - cs / 2 - 10, '#d8f0ff');
    }
    if (this.refitSel) mark(this.refitSel, '#ffd65a');
  }

  private renderHover(ctx: CanvasRenderingContext2D, cx: number, cy: number, cs: number, k: number): void {
    const g = this.game;
    const { x, y } = this.hover!;
    const sx = cx + x * cs - cs / 2;
    const sy = cy + y * cs - cs / 2;
    const existing = this.ship.partAt(x, y);
    let reason: string;
    if (existing) {
      reason = this.removeCheck(x, y);
      ctx.strokeStyle = reason ? '#ff4d5e' : '#ffb347';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + 1, sy + 1, cs - 2, cs - 2);
      const what = `${defOf(existing).name}${existing.down ? ' (offline)' : ''} (refund ${costText(this.refund(fittedCost(existing)))})`;
      const label = reason || (device.touch ? `Tap again to remove ${what}` : `Right-click: remove ${what}`);
      this.tooltip(ctx, label, sx + cs / 2, sy - 10, reason ? '#ff9a5e' : '#ffd8a0');
    } else {
      const { cell, cost } = this.placing(x, y);
      reason = this.placeCheck(x, y) ?? '';
      if (!reason) {
        ctx.save();
        ctx.globalAlpha = 0.6;
        // Drawn at the origin and moved into place, so every cell shares one cached sprite.
        ctx.translate(cx + x * cs, cy + y * cs);
        ctx.scale(k, k);
        drawShipArt(ctx, [{ x: 0, y: 0, type: cell.type }], 'player', { time: performance.now() / 1000 });
        ctx.restore();
      }
      ctx.strokeStyle = reason ? 'rgba(255,77,94,0.8)' : '#9be37a';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + 1, sy + 1, cs - 2, cs - 2);
      const offer = `${defOf(cell).name}: ${costText(cost)}`;
      this.tooltip(ctx, reason || offer, sx + cs / 2, sy - 10, reason ? '#ff9a5e' : '#c8f5b0');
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

  // ---------------------------------------------------------------- sidebar

  sidebarHtml(): string {
    const g = this.game;
    const ship = this.ship;
    const s = ship.stats;
    const t = this.target;
    const tab = (id: BuildTab, label: string) =>
      `<button class="tab ${this.tab === id ? 'sel' : ''}" data-action="build-tab" data-arg="${id}">${label}</button>`;
    const body = this.tab === 'refit' ? this.refitHtml() : this.tab === 'paint' ? this.paintHtml() : this.buildHtml();
    // Docked at a station of yours, its storage counts towards what you can spend.
    const res = ALL_RESOURCES.map((r) => `<span style="color:${RESOURCE_INFO[r].color}">${RESOURCE_INFO[r].name} ${g.funds(r)}</span>`).join(' · ');
    const pooled = g.ownBase() ? '<div class="dim small">Counting the station\'s storage.</div>' : '';
    const row = (k: string, v: string) => `<div class="stat"><span>${k}</span><span>${v}</span></div>`;
    const title = t.kind === 'station' ? 'Construction' : t.kind === 'fleet' ? 'Fleet yard' : 'Shipyard';
    const offline = ship.offline.length ? row('Offline', `<span class="neg">${ship.offline.length} module${ship.offline.length > 1 ? 's' : ''}</span>`) : '';
    const stats =
      t.kind === 'station'
        ? `<h3>Station</h3>
        ${row('Hull', `${Math.ceil(ship.hull)} / ${s.maxHull}`)}${offline}
        ${row('Shield', s.maxShield ? `${Math.round(s.maxShield)} (+${s.shieldRegen.toFixed(0)}/s)` : 'none')}
        ${row('Power', `<span class="${s.powerUse > s.powerGen ? 'neg' : ''}">${s.powerUse} / ${s.powerGen}</span>`)}
        ${row('Firepower', s.dps ? `${s.dps.toFixed(0)} dps` : 'none')}
        ${row('Storage', `${t.base.stored} / ${s.cargo}`)}`
        : `<h3>Ship</h3>
        ${this.hullHtml()}
        ${row('Hull', `${Math.ceil(ship.hull)} / ${s.maxHull}`)}${offline}
        ${row('Shield', s.maxShield ? `${Math.round(s.maxShield)} (+${s.shieldRegen.toFixed(0)}/s)` : 'none')}
        ${row('Power', `<span class="${s.powerUse > s.powerGen ? 'neg' : ''}">${s.powerUse} / ${s.powerGen}</span>`)}
        ${row('Mass', `${s.mass}`)}
        ${row('Top speed', `${Math.round(s.topSpeed)} m/s`)}
        ${row('Turn rate', `${((s.turnRate * 180) / Math.PI).toFixed(0)}°/s`)}
        ${row('Firepower', s.dps ? `${s.dps.toFixed(0)} dps` : 'none')}
        ${t.kind === 'player' ? row('Mining', s.miningRate ? `${s.miningRate.toFixed(1)}/s` : 'none') : ''}
        ${t.kind === 'player' ? row('Cargo', `${g.cargoUsed()} / ${s.cargo}`) : ''}`;
    return `
      <div class="panel side-panel build-panel">
        <h2>${title} <span class="ship-name">${esc(ship.name)}</span></h2>
        <div class="tabs">${tab('build', 'Build')}${t.kind === 'station' ? '' : tab('refit', 'Refit')}${tab('paint', t.kind === 'player' ? 'Paint' : 'Name')}</div>
        ${body}
        ${stats}
        <div class="res small">${res}</div>${pooled}
        <button class="btn primary" data-action="build-done">Done</button>
      </div>`;
  }

  /** The hull class, and a refit to the next one if a shipyard of yours is at hand. */
  private hullHtml(): string {
    const g = this.game;
    const ship = this.ship;
    const h = HULLS[ship.hullClass];
    const size = `${h.limit * 2 + 1}×${h.limit * 2 + 1}`;
    let up = '';
    if (ship.hullClass < MAX_HULL) {
      const next = HULLS[(ship.hullClass + 1) as 1 | 2];
      const yard = !!g.ownBase()?.count('yard');
      const ok = yard && g.canAfford(next.cost);
      up = yard
        ? `<button class="btn small" data-action="hull-up" ${ok ? '' : 'disabled'} title="${esc(next.blurb)}">Refit to ${next.name} · ${esc(costText(next.cost))}</button>`
        : `<div class="dim small">A shipyard of your own can refit this hull to a ${next.name.toLowerCase()}.</div>`;
    }
    return `<div class="stat"><span>Class</span><span>${h.name} (${size})</span></div>${up}`;
  }

  private buildHtml(): string {
    const g = this.game;
    const groups = new Map<Category, ModuleType[]>();
    for (const type of this.palette) {
      const c = MODULES[type].category;
      groups.set(c, [...(groups.get(c) ?? []), type]);
    }
    const lists = [...groups].map(([cat, types]) => {
      const known = types.filter((t) => this.available(t));
      const unknown = types.length - known.length;
      const rows = known.map((type) => {
        const d = MODULES[type];
        const afford = g.canAfford(d.cost);
        const power = d.power === 0 ? '' : d.power < 0 ? ` · <span class="pos">+${-d.power} power</span>` : ` · ${d.power} power`;
        const tint = d.rarity === 'common' ? '' : ` style="color:${RARITY[d.rarity].color}"`;
        return `<button class="mod ${type === this.selected ? 'sel' : ''} ${afford ? '' : 'poor'}" data-action="select" data-arg="${type}">
          <span class="swatch" style="background:${d.color};border-color:${d.accent}"></span>
          <div><b${tint}>${esc(d.name)}</b><div class="dim">${esc(costText(d.cost))}${power}</div></div></button>`;
      });
      const more = unknown ? `<div class="mod-more dim">${unknown} more to find: blueprints</div>` : '';
      return `<div class="mod-cat">${CATEGORY_LABEL[cat]}</div>${rows.join('')}${more}`;
    });
    const sel = MODULES[this.selected];
    const rarity = sel.rarity === 'common' ? '' : `<span style="color:${RARITY[sel.rarity].color}">${RARITY[sel.rarity].label}.</span> `;
    return `
      <div class="dim small">${
        device.touch
          ? 'Tap a free cell to fit the selected module. Tap a module twice to remove it (50% refund).'
          : 'Left-click: place · Right-click: remove (50% refund) · <kbd>B</kbd> done'
      }</div>
      <div class="mod-list">${lists.join('')}</div>
      <div class="mod-desc">${rarity}${esc(hints(sel.desc))}<div class="mod-stats">${esc(moduleSummary(sel))}</div></div>`;
  }

  private refitHtml(): string {
    const g = this.game;
    const intro = `<div class="dim small">${device.touch ? 'Tap' : 'Click'} a module to refit it. A refit adds hit points and makes the module stronger at what it does, for the same power. Paid in crystal and void glass, at a station.</div>`;
    const docked = g.dockedAt ? '' : '<div class="neg small" style="margin-top:6px">Refits need a shipyard: dock at a station first.</div>';
    const c = this.refitSel && this.ship.designAt(this.refitSel.x, this.refitSel.y);
    if (!c) return `${intro}${docked}<div class="refit-box dim">No module picked.</div>`;
    const mk = c.mk ?? 1;
    const now = moduleDef(c.type, mk as Mk);
    const head = `<div class="refit-head"><b>${esc(MODULES[c.type].name)}</b> <span class="mk mk${mk}">${MK_LABEL[mk]}</span></div>`;
    if (mk >= MAX_MK) return `${intro}<div class="refit-box">${head}<div class="dim small">${esc(moduleSummary(now))}</div><div class="pos small">Fully refitted.</div></div>`;
    const next = moduleDef(c.type, (mk + 1) as Mk);
    const reason = this.refitCheck(c);
    const cost = refitCost(c.type, (mk + 1) as Mk);
    return `${intro}${docked}
      <div class="refit-box">${head}
        <div class="small">${esc(moduleSummary(now))}</div>
        <div class="small pos">→ ${MK_LABEL[mk + 1]}: ${esc(moduleSummary(next))}</div>
        <button class="btn" data-action="refit" ${reason ? 'disabled' : ''}>Refit to ${MK_LABEL[mk + 1]} · ${esc(costText(cost))}</button>
        ${reason ? `<div class="neg small">${esc(reason)}</div>` : ''}
      </div>`;
  }

  private paintHtml(): string {
    const g = this.game;
    const l = g.livery;
    const nameRow = `<div class="name-row"><input id="ship-name" type="text" maxlength="20" value="${esc(this.ship.name)}" aria-label="Name" enterkeyhint="done" autocomplete="off" spellcheck="false">
        <button class="btn small" data-action="rename">Rename</button></div>`;
    if (this.target.kind !== 'player') return `<div class="small dim">Your fleet and stations wear your ship's paint.</div>${nameRow}`;
    const swatch = (kind: string, id: string, color: string, name: string, on: boolean) =>
      `<button class="paint ${on ? 'sel' : ''}" data-action="paint" data-arg="${kind}:${id}" title="${esc(name)}" aria-label="${esc(name)}"><span style="background:${color}"></span></button>`;
    const hulls = Object.entries(HULL_PAINTS).map(([id, p]) => swatch('hull', id, p.paint, p.name, l.hull === id)).join('');
    const glows = Object.entries(GLOWS).map(([id, p]) => swatch('glow', id, p.trim, p.name, l.glow === id)).join('');
    const stripes = (Object.keys(STRIPES) as Stripe[])
      .map((id) => `<button class="btn small ${l.stripe === id ? 'sel' : ''}" data-action="paint" data-arg="stripe:${id}">${STRIPES[id]}</button>`)
      .join('');
    return `
      <div class="small dim">Name and livery are free, here or out in space.</div>
      ${nameRow}
      <h3>Hull paint</h3><div class="swatches">${hulls}</div>
      <h3>Lights</h3><div class="swatches">${glows}</div>
      <h3>Stripe</h3><div class="stripes">${stripes}</div>`;
  }
}

/** A name as typed, cleaned up: letters, digits, spaces and a little punctuation, at most 20 characters. */
export function cleanName(name: string): string {
  return name.replace(/[^\p{L}\p{N} '\-.]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}
