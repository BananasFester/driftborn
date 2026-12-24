import type { Vec } from '../core/vec';
import type { Rock } from '../game/entities';
import { Game } from '../game/game';
import type { PlacedModule, Ship } from '../game/ship';
import type { Livery } from '../render/livery';
import { ratio } from './page';
import { show } from './show';
import { audio } from './swaps/audio';

/** World units from the top of the screen to the bottom at normal zoom, whatever the screen. */
const TALL = 760;
/** The furthest zoom, as a share of the normal one, and the closest. */
const WIDE = 0.55, CLOSE = 2.4;
const KEY = 'driftborn.preview.zoom';

function remembered(): number {
  try {
    return Math.min(CLOSE, Math.max(WIDE, Number(localStorage.getItem(KEY)) || 1));
  } catch {
    return 1;
  }
}
/** What the player asked for: 1 is normal, less shows more space. (Not a field: Game's constructor already asks.) */
let asked = remembered();

/** The game as it is, with a camera that suits the new picture, telling the show about hits. */
export class Live extends Game {
  private keep = 0;
  private building = false;
  private shown = '';
  /** The paint changed since Godot last had it. */
  repaint = true;

  private base(): number {
    return Math.min(2.2, Math.max(0.4, this.camera.h / TALL));
  }

  override defaultZoom(): number {
    return this.base() * asked;
  }

  override zoomBy(f: number): void {
    asked = Math.min(CLOSE, Math.max(WIDE, asked * f));
    this.keep = 1;
  }

  override resize(): void {
    this.dpr = ratio();
    this.camera.w = window.innerWidth;
    this.camera.h = window.innerHeight;
    this.camera.zoom = this.defaultZoom();
    this.surface();
  }

  /** The 2D canvas over the picture takes the taps and clicks. Only build mode draws on it. */
  private surface(): void {
    const c = this.canvas, on = this.building === true;
    c.width = on ? Math.floor(this.camera.w * this.dpr) : 1;
    c.height = on ? Math.floor(this.camera.h * this.dpr) : 1;
    c.style.width = `${this.camera.w}px`;
    c.style.height = `${this.camera.h}px`;
    c.style.opacity = on ? '1' : '0';
  }

  override frame(dt: number): void {
    this.camera.zoom += (this.defaultZoom() - this.camera.zoom) * (1 - Math.exp(-12 * dt));
    if (this.keep > 0 && (this.keep -= dt) <= 0) {
      try {
        localStorage.setItem(KEY, asked.toFixed(3));
      } catch {
        // Private browsing: the zoom is forgotten.
      }
    }
    if (this.panel !== this.shown) document.body.dataset.panel = this.shown = this.panel; // for look.css
    if ((this.panel === 'build') !== this.building) {
      this.building = this.panel === 'build';
      this.surface();
    }
    super.frame(show.freeze > 0 ? dt * 0.2 : dt);
  }

  override newGame(): void {
    show.clear();
    super.newGame();
  }

  override continueGame(): boolean {
    show.clear();
    return super.continueGame();
  }

  override setLivery(l: Livery): void {
    super.setLivery(l);
    this.repaint = true;
  }

  override damageShip(ship: Ship, amount: number, from: Ship | null, at?: PlacedModule | Vec): void {
    if (ship.dead) return;
    const shielded = ship.shield > 0, was = ship.offline.slice();
    show.quiet++;
    audio.hushed++;
    super.damageShip(ship, amount, from, at);
    show.quiet--;
    audio.hushed--;
    show.struck(ship, amount, from, at, shielded, ship.offline.filter((m) => !was.includes(m)));
  }

  private looked = -1;
  private marked: Rock | null = null;

  /** The rock MINE would cut, looked up a few times a second. */
  reachable(): Rock | null {
    if (this.touch.mineHeld) return this['mineLock'];
    if (Math.abs(show.now - this.looked) > 0.12) {
      this.looked = show.now;
      this.marked = this['mineTarget']();
      this['mineLock'] = null;
    }
    return this.marked?.dead ? null : this.marked;
  }
}
