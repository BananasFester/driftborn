import type { Game } from '../game/game';
import { FACTIONS } from '../game/factions';
import { canFullscreen, device, toggleFullscreen } from './controls';
import { esc } from './html';

/**
 * Touch controls: two floating thumbsticks (left steers, right aims and fires) plus on-screen
 * buttons for mining, docking, building, the journal, pausing and zoom. Sticks are read by
 * Game.controlPlayer and drawn on the canvas; buttons are DOM so they get crisp hit-testing.
 */

export interface Stick {
  id: number | null;
  /** Base (where the thumb landed) and knob, in CSS pixels. */
  bx: number;
  by: number;
  kx: number;
  ky: number;
  /** Normalised deflection, length 0..1. */
  x: number;
  y: number;
  mag: number;
}

const R = 58;
const DEAD = 0.12;

const ICONS = {
  pause: '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  journal: '<svg viewBox="0 0 24 24"><path d="M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 8h7M8 12h7" stroke="currentColor" stroke-width="2"/></svg>',
  build: '<svg viewBox="0 0 24 24"><path d="M14.5 3.5a5 5 0 0 0-6.3 6.3L3 15l3 3 0 0 3 3 5.2-5.2a5 5 0 0 0 6.3-6.3l-3 3-3-1-1-3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  fleet: '<svg viewBox="0 0 24 24"><path d="M12 3l4 6h-8zM6 11l3 5H3zM18 11l3 5h-6zM12 15l3 5H9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  zoomOut: '<svg viewBox="0 0 24 24"><path d="M5 12h14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
  zoomIn: '<svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

export class TouchControls {
  move: Stick = blank();
  aim: Stick = blank();
  mineHeld = false;
  /** Ship the aim assist is locked onto (drawn with brackets). */
  lock: { pos: { x: number; y: number }; radius: number } | null = null;

  private game: Game;
  private root: HTMLElement;
  private top: HTMLElement;
  private mineBtn: HTMLButtonElement;
  private dockBtn: HTMLButtonElement;
  private rotate: HTMLElement;
  private fsBtn: HTMLButtonElement;
  private shown = new Map<HTMLElement, boolean>();
  private dockLabel = '';
  /** Where idle sticks sit (inside the safe area), recomputed when the screen size changes. */
  private rest = { key: '', l: { x: 0, y: 0 }, r: { x: 0, y: 0 } };

  constructor(game: Game, canvas: HTMLCanvasElement) {
    this.game = game;
    this.root = document.createElement('div');
    this.root.id = 'touch';
    this.root.innerHTML = `
      <div class="t-top">
        <button class="t-btn" data-t="pause" aria-label="Pause">${ICONS.pause}</button>
        <button class="t-btn" data-t="journal" aria-label="Journal">${ICONS.journal}</button>
        <button class="t-btn t-build" data-t="build" aria-label="Build">${ICONS.build}<span>BUILD</span></button>
        <button class="t-btn t-build" data-t="fleet" aria-label="Fleet and stations">${ICONS.fleet}<span>FLEET</span></button>
        <button class="t-btn" data-t="zoomOut" aria-label="Zoom out">${ICONS.zoomOut}</button>
        <button class="t-btn" data-t="zoomIn" aria-label="Zoom in">${ICONS.zoomIn}</button>
        <button class="t-btn" data-t="fullscreen" aria-label="Fullscreen">${ICONS.fullscreen}</button>
      </div>
      <button class="t-mine" aria-label="Mine">MINE</button>
      <button class="t-dock"></button>
      <div class="t-rotate"><div><div class="t-rotate-icon">⟳</div><div>Turn your device sideways to fly.</div></div></div>`;
    document.getElementById('ui')!.appendChild(this.root);
    this.top = this.root.querySelector('.t-top')!;
    this.mineBtn = this.root.querySelector('.t-mine')!;
    this.dockBtn = this.root.querySelector('.t-dock')!;
    this.rotate = this.root.querySelector('.t-rotate')!;
    this.fsBtn = this.root.querySelector('[data-t="fullscreen"]')!;

    this.top.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-t]');
      if (b) this.button(b.dataset.t!);
    });
    this.dockBtn.addEventListener('click', () => this.game.tryDock());

    const mineUp = () => {
      this.mineHeld = false;
      this.mineBtn.classList.remove('held');
    };
    this.mineBtn.addEventListener('pointerdown', (e) => {
      this.mineHeld = true;
      this.mineBtn.classList.add('held');
      this.mineBtn.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    this.mineBtn.addEventListener('pointerup', mineUp);
    this.mineBtn.addEventListener('pointercancel', mineUp);
    this.mineBtn.addEventListener('lostpointercapture', mineUp);

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.moved(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    // Any touch anywhere means the player is on a touchscreen right now.
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (e.pointerType === 'touch' || e.pointerType === 'pen') this.setActive(true);
      },
      { capture: true },
    );
    // Stop iOS Safari pinch-zooming the page.
    document.addEventListener('gesturestart', (e) => e.preventDefault());

    this.setActive(device.touch, true);
  }

  get active(): boolean {
    return device.touch;
  }

  setActive(on: boolean, force = false): void {
    if (on === device.touch && !force) return;
    device.touch = on;
    document.body.classList.toggle('touch', on);
    if (!on) this.release();
    this.game.ui.renderPanel();
    this.game.ui.dialogue.refresh();
  }

  /** A portrait phone is too narrow to fly in. */
  get blocking(): boolean {
    const { w, h } = this.game.camera;
    return device.touch && this.game.started && h > w && Math.min(w, h) < 600;
  }

  private release(): void {
    this.move = blank();
    this.aim = blank();
    this.mineHeld = false;
    this.mineBtn.classList.remove('held');
  }

  private button(name: string): void {
    const g = this.game;
    switch (name) {
      case 'pause':
        g.ui.show('pause');
        break;
      case 'journal':
        g.ui.show('journal');
        break;
      case 'build':
        g.tryBuild();
        break;
      case 'fleet':
        g.ui.openCommand();
        break;
      case 'zoomIn':
        g.zoomBy(1.2);
        break;
      case 'zoomOut':
        g.zoomBy(1 / 1.2);
        break;
      case 'fullscreen':
        toggleFullscreen();
        break;
    }
  }

  private down(e: PointerEvent): void {
    if (e.pointerType === 'mouse') return;
    e.preventDefault();
    const g = this.game;
    if (g.ui.dialogue.active) {
      g.ui.dialogue.tap();
      return;
    }
    if (g.panel === 'build') {
      g.ui.build.tap(e.clientX, e.clientY);
      return;
    }
    if (g.panel !== 'none' || !g.started || g.player.dead || this.blocking) return;
    const stick = e.clientX < g.camera.w * 0.5 ? this.move : this.aim;
    if (stick.id !== null) return;
    stick.id = e.pointerId;
    stick.bx = Math.min(Math.max(e.clientX, R + 6), g.camera.w - R - 6);
    stick.by = Math.min(Math.max(e.clientY, R + 6), g.camera.h - R - 6);
    this.track(stick, e.clientX, e.clientY);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  private moved(e: PointerEvent): void {
    for (const s of [this.move, this.aim]) if (s.id === e.pointerId) this.track(s, e.clientX, e.clientY);
  }

  private up(e: PointerEvent): void {
    for (const s of [this.move, this.aim]) {
      if (s.id !== e.pointerId) continue;
      s.id = null;
      s.x = s.y = s.mag = 0;
    }
  }

  private track(s: Stick, x: number, y: number): void {
    let dx = x - s.bx;
    let dy = y - s.by;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      if (s === this.move) {
        // The steering stick stays where the thumb landed: past the rim the knob stops at the edge (full
        // deflection) and the thumb can slide back without the stick having wandered off under it.
        dx = (dx / d) * R;
        dy = (dy / d) * R;
      } else {
        // Dragging the aim stick past the rim pulls the base along, so it never "runs out".
        s.bx = x - (dx / d) * R;
        s.by = y - (dy / d) * R;
        dx = x - s.bx;
        dy = y - s.by;
      }
    }
    s.kx = s.bx + dx;
    s.ky = s.by + dy;
    const m = Math.min(1, Math.hypot(dx, dy) / R);
    const k = m < DEAD ? 0 : (m - DEAD) / (1 - DEAD);
    s.mag = k;
    s.x = m > 0 ? (dx / (m * R)) * k : 0;
    s.y = m > 0 ? (dy / (m * R)) * k : 0;
  }

  private show(el: HTMLElement, on: boolean): void {
    if (this.shown.get(el) === on) return;
    this.shown.set(el, on);
    el.classList.toggle('hidden', !on);
  }

  /** Per-frame: show the buttons that make sense right now. */
  update(): void {
    const g = this.game;
    const on = device.touch;
    this.show(this.root, on);
    if (!on) return;
    const flying = g.started && g.panel === 'none' && !g.player.dead && !g.ui.dialogue.active;
    this.show(this.top, flying);
    this.show(this.mineBtn, flying && g.player.modules.some((m) => m.type === 'miner'));
    this.show(this.fsBtn, canFullscreen());
    const st = flying ? g.nearestDockable() : null;
    const dockable = !!st && !g.rep.hostile('player', st.faction);
    this.show(this.dockBtn, dockable);
    if (st && dockable) {
      const label = `DOCK · ${st.name}`;
      if (label !== this.dockLabel) {
        this.dockLabel = label;
        this.dockBtn.innerHTML = `DOCK <span>${esc(st.name)}</span>`;
        this.dockBtn.style.borderColor = FACTIONS[st.faction].color;
      }
    }
    this.show(this.rotate, this.blocking);
    if (!flying) this.release();
  }

  /** Draw the sticks (screen space, CSS pixels). */
  draw(ctx: CanvasRenderingContext2D): void {
    const g = this.game;
    if (!device.touch || !g.started || g.panel !== 'none' || g.player.dead || g.ui.dialogue.active) return;
    const key = `${g.camera.w}x${g.camera.h}`;
    if (this.rest.key !== key) {
      const rect = this.root.getBoundingClientRect();
      this.rest = { key, l: { x: rect.left + 96, y: rect.bottom - 92 }, r: { x: rect.right - 96, y: rect.bottom - 92 } };
    }
    this.drawStick(ctx, this.move, this.rest.l, '#5ee0ff', 'move');
    this.drawStick(ctx, this.aim, this.rest.r, '#ff8a6b', 'aim');
  }

  private drawStick(ctx: CanvasRenderingContext2D, s: Stick, rest: { x: number; y: number }, color: string, kind: 'move' | 'aim'): void {
    const live = s.id !== null;
    const bx = live ? s.bx : rest.x;
    const by = live ? s.by : rest.y;
    const kx = live ? s.kx : rest.x;
    const ky = live ? s.ky : rest.y;
    ctx.save();
    ctx.globalAlpha = live ? 0.9 : 0.35;
    ctx.fillStyle = 'rgba(8,13,22,0.35)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bx, by, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha *= 0.6;
    ctx.stroke();
    ctx.globalAlpha = live ? 0.9 : 0.35;
    // Direction ticks.
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(bx + Math.cos(a) * (R - 10), by + Math.sin(a) * (R - 10));
      ctx.lineTo(bx + Math.cos(a) * (R - 4), by + Math.sin(a) * (R - 4));
      ctx.stroke();
    }
    const grad = ctx.createRadialGradient(kx - 6, ky - 6, 2, kx, ky, 26);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(0.35, color);
    grad.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(kx, ky, 24, 0, Math.PI * 2);
    ctx.fill();
    if (!live) {
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '600 10px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(kind === 'move' ? 'FLY' : 'AIM · FIRE', rest.x, rest.y + R + 14);
    }
    ctx.restore();
  }
}

function blank(): Stick {
  return { id: null, bx: 0, by: 0, kx: 0, ky: 0, x: 0, y: 0, mag: 0 };
}
