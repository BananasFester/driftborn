import { AudioFrame, Sfx, audio } from '../audio/audio';
import { Camera } from '../core/camera';
import { Input } from '../core/input';
import { rng } from '../core/rng';
import { Vec, add, clamp, dist, dot, fromAngle, len, norm, rayCircle, scale, sub, wrapAngle } from '../core/vec';
import { render } from '../render/renderer';
import { DEFAULT_LIVERY, type Livery, applyLivery, cleanLivery } from '../render/livery';
import { ACT1_QUESTS } from '../story/act1';
import { QuestManager } from '../story/quests';
import { hints } from '../ui/controls';
import { TouchControls } from '../ui/touch';
import { UI } from '../ui/ui';
import { disarmed, updateAI } from './ai';
import { BALANCE } from './balance';
import { fireWeapons, updateBeams, updatePointDefense, updateProjectiles, updateStationGuns } from './combat';
import { BUILD_SAFE_RADIUS, DOCK_RANGE, TRACTOR_RANGE } from './constants';
import type { BeamFx, FloatText, Particle, Pickup, POI, Projectile, Rock, Station } from './entities';
import { EventBus } from './events';
import { FACTIONS, Reputation } from './factions';
import { burst, explosion, floatText, jettisonFx, shipDamageFx, smoke } from './fx';
import { dropLoot, spawnPickups } from './loot';
import { beamContactFx, crumble, mineCut, nugget, rockSurface } from './mining';
import { MODULES, RARITY, STARTING_UNLOCKS, coreGunActive, defOf, isWeapon } from './modules';
import { SAVE_VERSION, readSave, writeSave } from './save';
import { type PlacedModule, Ship } from './ship';
import { Explorer, emptyExplore } from './explore';
import { CHARTER_PRICE, CHARTER_STEP, FOUND_CLEARANCE, PlayerBase, baseName } from './base';
import { Fleet } from './fleet';
import { HULLS } from './hulls';
import { Spawner, spawnShip } from './spawner';
import { siteById } from './universe';
import { TEMPLATES } from './templates';
import { CARGO_RESOURCES, CargoResource, Cost, ModuleType, RESOURCE_INFO, Resource } from './types';
import { START_POS, buildSector } from './world';

/** Void glass rings like crystal (it is a kind of crystal). */
function pickupSfx(r: CargoResource): Sfx {
  return r === 'voidglass' ? 'pickup_crystal' : `pickup_${r}`;
}

export type Panel = 'none' | 'title' | 'station' | 'build' | 'journal' | 'dead' | 'pause' | 'options' | 'cargo' | 'map' | 'command';

export class Game {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  dpr = 1;
  readonly input: Input;
  readonly camera = new Camera();
  readonly bus = new EventBus();
  readonly rep = new Reputation();
  readonly quests: QuestManager;
  readonly ui: UI;
  readonly touch: TouchControls;
  private spawner = new Spawner();
  /** Discoveries in the Deep, and the streaming of generated space around the player. */
  readonly explore = new Explorer();

  ships: Ship[] = [];
  rocks: Rock[] = [];
  projectiles: Projectile[] = [];
  /** Weapon beams to draw this frame (see updateBeams). */
  beams: BeamFx[] = [];
  pickups: Pickup[] = [];
  particles: Particle[] = [];
  texts: FloatText[] = [];
  stations: Station[] = [];
  pois: POI[] = [];
  /** The player's own stations (see base.ts). */
  bases: PlayerBase[] = [];
  /** The player's fleet (see fleet.ts). */
  readonly fleet = new Fleet();

  player!: Ship;
  cargo: Record<Resource, number> = { scrap: 0, ore: 0, crystal: 0, voidglass: 0, credits: 0 };
  unlocked = new Set<ModuleType>();
  /** The player's paint job (see render/livery.ts). */
  livery: Livery = { ...DEFAULT_LIVERY };
  flags: Record<string, number | boolean> = {};
  time = 0;
  panel: Panel = 'title';
  dockedAt: Station | null = null;
  lastStation: string | null = null;
  started = false;

  private mineAccum = 0;
  private mineLock: Rock | null = null;
  /** The mining laser touched rock this frame (for its sound). */
  private mineHit = false;
  private warnAt: Record<string, number> = {};
  private deathTimer = 0;
  /** Unsold survey data lost in the last death, in credits (for the death screen). */
  surveyLost = 0;
  /** Footage mode (tools/trailer): no markers, labels, floating numbers or touch controls over the world. */
  cinematic = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.input = new Input(canvas);
    this.quests = new QuestManager(this, ACT1_QUESTS);
    this.ui = new UI(this);
    this.touch = new TouchControls(this, canvas);
    this.input.onDesktopInput = () => this.touch.setActive(false);
    this.bus.on((e) => this.quests.handle(e));
    this.rep.onChange = (faction, value) => this.bus.emit({ type: 'repChanged', faction, value });
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.ui.show('title');
  }

  resize(): void {
    // Phones report 3x; 2x looks the same at arm's length and fills far fewer pixels.
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.camera.w = window.innerWidth;
    this.camera.h = window.innerHeight;
    this.canvas.width = Math.floor(this.camera.w * this.dpr);
    this.canvas.height = Math.floor(this.camera.h * this.dpr);
    this.canvas.style.width = `${this.camera.w}px`;
    this.canvas.style.height = `${this.camera.h}px`;
  }

  // ---------------------------------------------------------------- lifecycle

  private resetWorld(): void {
    this.ships = [];
    this.rocks = [];
    this.projectiles = [];
    this.beams = [];
    this.pickups = [];
    this.particles = [];
    this.texts = [];
    this.flags = {};
    this.time = 0;
    this.dockedAt = null;
    this.lastStation = null;
    this.mineAccum = 0;
    this.mineLock = null;
    this.rep.reset();
    this.quests.reset();
    this.ui.dialogue.clear();
    this.explore.reset();
    this.bases = [];
    this.fleet.reset();
    buildSector(this);
  }

  /** Scale with the screen diagonal, so big screens get bigger ships rather than more space. */
  defaultZoom(): number {
    return clamp(Math.hypot(this.camera.w, this.camera.h) / 1200, 0.7, 2.0);
  }

  zoomBy(f: number): void {
    this.camera.zoom = clamp(this.camera.zoom * f, 0.45, 3);
  }

  newGame(): void {
    this.resetWorld();
    const t = TEMPLATES.player_start;
    this.player = new Ship(t.name, 'player', START_POS, t.layout.map(([x, y, type]) => ({ x, y, type })));
    this.player.isPlayer = true;
    this.player.angle = -0.4;
    this.player.setHealth(0.55);
    this.ships.push(this.player);
    this.setLivery({ ...DEFAULT_LIVERY });
    this.cargo = { scrap: 10, ore: 0, crystal: 0, voidglass: 0, credits: 0 };
    this.unlocked = new Set(STARTING_UNLOCKS);
    this.camera.pos = { ...START_POS };
    this.camera.zoom = this.defaultZoom();
    this.started = true;
    this.ui.show('none');
    this.quests.start('m1_wake');
  }

  continueGame(): boolean {
    const data = readSave();
    if (!data) return false;
    this.resetWorld();
    this.player = new Ship(data.shipName || TEMPLATES.player_start.name, 'player', data.pos, data.design);
    this.player.isPlayer = true;
    this.player.hullClass = data.hullClass ?? 0;
    this.player.setAttached(data.modules);
    this.ships.push(this.player);
    for (const b of data.bases ?? []) this.addBase(PlayerBase.load(b));
    this.fleet.load(this, data.fleet);
    this.setLivery(cleanLivery(data.livery));
    this.cargo = { ...data.cargo };
    this.unlocked = new Set(data.unlocked);
    this.rep.reset(data.rep);
    this.flags = { ...data.flags };
    this.lastStation = data.lastStation;
    for (const p of this.pois) if (data.knownPois.includes(p.id)) p.known = true;
    this.explore.load(data.explore ?? emptyExplore());
    this.camera.pos = { ...data.pos };
    this.camera.zoom = this.defaultZoom();
    this.started = true;
    this.ui.show('none');
    this.quests.load(data.quests);
    this.msg('Save loaded.', '#9be37a');
    return true;
  }

  save(): void {
    if (!this.started || this.player.dead) return;
    writeSave({
      v: SAVE_VERSION,
      savedAt: Date.now(),
      design: this.player.design,
      modules: this.player.saveState(),
      pos: { ...this.player.pos },
      cargo: { ...this.cargo },
      unlocked: [...this.unlocked],
      rep: { ...this.rep.values },
      quests: this.quests.serialize(),
      flags: { ...this.flags },
      lastStation: this.lastStation,
      knownPois: this.pois.filter((p) => p.known).map((p) => p.id),
      explore: this.explore.save(),
      shipName: this.player.name,
      livery: { ...this.livery },
      hullClass: this.player.hullClass,
      bases: this.bases.map((b) => b.save()),
      fleet: this.fleet.save(),
    });
  }

  /** Repaint the player's ship. */
  setLivery(l: Livery): void {
    this.livery = l;
    applyLivery(l);
  }

  get paused(): boolean {
    return this.panel !== 'none' || this.ui.dialogue.active || this.touch.blocking;
  }

  // ---------------------------------------------------------------- frame

  frame(dt: number): void {
    this.handleInput();
    if (this.started && !this.paused) this.update(dt);
    if (this.panel === 'build') this.ui.build.update();
    this.ui.update();
    this.touch.update();
    render(this, dt);
    audio.update(dt, this.audioFrame());
    this.input.endFrame();
  }

  private audioFrame(): AudioFrame {
    const p = this.player;
    const live = this.started && !!p && !p.dead;
    const flying = live && !this.paused && !this.dockedAt;
    return {
      mood: !this.started ? 'title' : this.dockedAt ? 'docked' : this.poi('hollow')?.inside ? 'hollow' : 'explore',
      combat: live && !this.dockedAt && this.hostilesNear(1000),
      flying,
      thrust: flying ? Math.min(1, Math.abs(p.control.thrust)) : 0,
      mining: flying && p.beam ? (this.mineHit ? 1 : 0.6) : 0,
    };
  }

  private handleInput(): void {
    const i = this.input;
    if (this.ui.dialogue.active) {
      if (i.wasPressed('Space', 'Enter', 'KeyE')) this.ui.dialogue.advance();
      return;
    }
    switch (this.panel) {
      case 'none':
        if (!this.started || this.player.dead) return;
        if (i.wasPressed('KeyB')) this.tryBuild();
        else if (i.wasPressed('KeyJ')) this.ui.show('journal');
        else if (i.wasPressed('KeyM')) this.ui.openMap();
        else if (i.wasPressed('KeyC')) this.ui.openCargo();
        else if (i.wasPressed('KeyE')) this.tryDock();
        else if (i.wasPressed('KeyF')) this.ui.openCommand();
        else if (i.wasPressed('Escape', 'KeyP')) this.ui.show('pause');
        if (i.wheel) this.zoomBy(1 - i.wheel * 0.1);
        break;
      case 'build':
        if (i.wasPressed('Escape', 'KeyB')) this.ui.build.exit();
        break;
      case 'journal':
        if (i.wasPressed('Escape', 'KeyJ')) this.ui.show(this.dockedAt ? 'station' : 'none');
        break;
      case 'map':
        if (i.wasPressed('Escape', 'KeyM')) this.ui.show(this.dockedAt ? 'station' : 'none');
        break;
      case 'pause':
        if (i.wasPressed('Escape', 'KeyP')) this.ui.show('none');
        break;
      case 'options':
        if (i.wasPressed('Escape')) this.ui.closeOptions();
        break;
      case 'cargo':
        if (i.wasPressed('Escape', 'KeyC')) this.ui.show('none');
        break;
      case 'command':
        if (i.wasPressed('Escape', 'KeyF')) this.ui.show(this.dockedAt ? 'station' : 'none');
        break;
      case 'station':
        if (i.wasPressed('Escape')) this.undock();
        else if (i.wasPressed('KeyB')) this.ui.build.enter();
        else if (i.wasPressed('KeyJ')) this.ui.show('journal');
        else if (i.wasPressed('KeyM')) this.ui.openMap();
        else if (i.wasPressed('KeyF')) this.ui.openCommand();
        break;
      default:
        break;
    }
  }

  private update(dt: number): void {
    this.time += dt;
    const p = this.player;

    for (const s of this.ships) s.beam = null;
    if (!p.dead) this.controlPlayer(dt);
    for (const s of this.ships) if (!s.dead && !s.isPlayer) updateAI(this, s, dt);
    for (const s of this.ships) if (!s.dead) s.update(dt);
    this.explore.update(this, dt);
    for (const b of this.bases) b.update(this, dt);
    this.fleet.update(this, dt);

    updateStationGuns(this, dt);
    updateBeams(this, dt);
    updatePointDefense(this);
    updateProjectiles(this, dt);
    this.collide();
    this.updatePickups(dt);

    for (const r of this.rocks) {
      r.pos.x += r.vel.x * dt;
      r.pos.y += r.vel.y * dt;
      r.angle += r.spin * dt;
      r.hitFlash = Math.max(0, r.hitFlash - dt);
    }
    for (const pt of this.particles) {
      pt.life -= dt;
      if (pt.home) this.homeIn(pt, dt);
      pt.pos.x += pt.vel.x * dt;
      pt.pos.y += pt.vel.y * dt;
      const d = Math.max(0, 1 - pt.drag * dt);
      pt.vel.x *= d;
      pt.vel.y *= d;
      if (pt.spin) pt.rot = (pt.rot ?? 0) + pt.spin * dt;
    }
    for (const s of this.ships) if (!s.dead) shipDamageFx(this, s, dt);
    for (const t of this.texts) {
      t.life -= dt;
      t.pos.y -= 28 * dt;
    }

    if (!p.dead) {
      this.checkPois();
      if (p.hull < p.stats.maxHull * 0.25 && this.time - p.lastAttackedAt < 3) audio.sfx('alarm');
      if (this.repairing()) p.heal(p.stats.maxHull * BALANCE.repairRate * dt);
    } else if (this.deathTimer > 0) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.ui.show('dead');
    }

    this.ships = this.ships.filter((s) => !s.dead || s.isPlayer);
    this.rocks = this.rocks.filter((r) => !r.dead);
    this.projectiles = this.projectiles.filter((x) => !x.dead);
    this.pickups = this.pickups.filter((x) => !x.dead);
    this.particles = this.particles.filter((x) => x.life > 0);
    if (this.particles.length > 1500) this.particles.splice(0, this.particles.length - 1500);
    this.texts = this.texts.filter((x) => x.life > 0);

    this.spawner.update(this, dt);

    // Camera follows with a little look-ahead.
    const target = add(p.pos, scale(p.vel, 0.25));
    const k = 1 - Math.exp(-dt * 6);
    this.camera.pos.x += (target.x - this.camera.pos.x) * k;
    this.camera.pos.y += (target.y - this.camera.pos.y) * k;
  }

  private controlPlayer(dt: number): void {
    const p = this.player;
    const i = this.input;
    p.control.thrust = (i.down('KeyW', 'ArrowUp') ? 1 : 0) - (i.down('KeyS', 'ArrowDown') ? 1 : 0);
    p.control.turn = (i.down('KeyD', 'ArrowRight') ? 1 : 0) - (i.down('KeyA', 'ArrowLeft') ? 1 : 0);
    if (this.touch.active) {
      this.controlTouch(dt);
      return;
    }
    const aim = this.camera.toWorld(i.mouse);
    p.aim = aim;
    p.aimAt = this.time;
    if (i.mouseDown[0]) this.fire(aim);
    if (i.mouseDown[2]) this.playerMine(dt, aim);
  }

  /** Fire at `at` (led ahead of a moving target); beams and missiles take `direct`, the target itself. */
  private fire(at: Vec, direct: Vec = at): void {
    const p = this.player;
    if (p.modules.some((m) => isWeapon(m.type)) || coreGunActive(p)) fireWeapons(this, p, at, direct);
    else this.warn('noweapon', 'No weapons fitted.', '#ff9a5e', 4);
  }

  /**
   * Twin-stick: the left stick says where to go (the ship turns to face it and thrusts as it lines
   * up), the right stick says where to shoot, with a light lock-on. MINE locks onto the nearest rock.
   */
  private controlTouch(dt: number): void {
    const p = this.player;
    const { move, aim } = this.touch;
    if (move.mag > 0) {
      const diff = wrapAngle(Math.atan2(move.y, move.x) - p.angle);
      p.control.turn = clamp(diff * 3, -1, 1);
      const align = Math.max(0, Math.cos(diff));
      p.control.thrust = move.mag * align * align;
    }
    this.touch.lock = null;
    if (aim.mag > 0.25) {
      const { at, direct } = this.assistedAim(Math.atan2(aim.y, aim.x));
      p.aim = at;
      p.aimAt = this.time;
      this.fire(at, direct);
    }
    if (this.touch.mineHeld) {
      const rock = this.mineTarget();
      if (!p.modules.some((m) => m.type === 'miner')) {
        this.playerMine(dt, p.pos);
      } else if (rock) {
        this.playerMine(dt, rock.pos);
      } else {
        this.mineLock = null;
        this.warn('minerange', 'Nothing in mining range. Fly closer to a rock or wreck.', '#ff9a5e', 4);
      }
    } else {
      this.mineLock = null;
    }
  }

  /**
   * Aim along the stick, snapping to a hostile close to that line: `at` leads it for the guns, `direct` is the
   * target itself (for beams and missiles).
   */
  private assistedAim(dir: number): { at: Vec; direct: Vec } {
    const p = this.player;
    const range = p.stats.weaponRange || 600;
    let best: Ship | null = null;
    let bestScore = Infinity;
    for (const s of this.ships) {
      if (s.dead || s.isPlayer || !this.rep.hostile('player', s.faction)) continue;
      const d = dist(s.pos, p.pos);
      if (d > range * 1.1) continue;
      const off = Math.abs(wrapAngle(Math.atan2(s.pos.y - p.pos.y, s.pos.x - p.pos.x) - dir));
      if (off > 0.42) continue;
      const score = off + (d / range) * 0.25;
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    if (!best) {
      const at = add(p.pos, fromAngle(dir, range * 0.9));
      return { at, direct: at };
    }
    this.touch.lock = { pos: best.pos, radius: best.stats.radius };
    // Guns only: beams hit at once and missiles steer themselves.
    const guns = p.modules.map((m) => defOf(m).weapon).filter((w) => !!w && w.kind !== 'beam' && w.kind !== 'missile');
    const speed = guns.length ? guns.reduce((a, w) => a + w!.speed, 0) / guns.length : 900;
    const t = dist(best.pos, p.pos) / speed;
    // Shots carry half the ship's velocity (see spawnProjectile), so lead by what's left.
    return { at: { x: best.pos.x + (best.vel.x - p.vel.x * 0.5) * t, y: best.pos.y + (best.vel.y - p.vel.y * 0.5) * t }, direct: { ...best.pos } };
  }

  /** Keep mining the same rock while it lasts, otherwise pick the nearest one in reach. */
  private mineTarget(): Rock | null {
    const p = this.player;
    const miner = p.modules.find((m) => m.type === 'miner');
    if (!miner) return null;
    // Measured from the laser itself, matching the raycast in playerMine.
    const origin = p.moduleWorldPos(miner);
    const reach = (r: Rock) => dist(r.pos, origin) - r.radius * 0.9;
    const range = p.stats.miningRange * 0.97;
    if (this.mineLock && !this.mineLock.dead && reach(this.mineLock) < range) return this.mineLock;
    let best: Rock | null = null;
    let bd = range;
    for (const r of this.rocks) {
      const d = reach(r);
      if (d < bd) {
        bd = d;
        best = r;
      }
    }
    this.mineLock = best;
    return best;
  }

  private playerMine(dt: number, aim: Vec): void {
    const p = this.player;
    const miner = p.modules.find((m) => m.type === 'miner');
    if (!miner) {
      this.warn('nominer', 'No mining laser fitted.', '#ff9a5e', 4);
      return;
    }
    const origin = p.moduleWorldPos(miner);
    const dir = norm(sub(aim, origin));
    let hit: Rock | null = null;
    let hitT = p.stats.miningRange;
    for (const r of this.rocks) {
      const t = rayCircle(origin, dir, r.pos, r.radius * 0.9);
      if (t !== null && t < hitT) {
        hitT = t;
        hit = r;
      }
    }
    // The circle test above picks the rock; the beam itself stops at its real surface, cuts and all.
    let touching = false;
    if (hit) {
      const t = rockSurface(hit, origin, dir, Math.max(0, hitT - hit.radius * 0.8), Math.min(p.stats.miningRange + hit.radius * 0.6, hitT + hit.radius * 1.9));
      if (t !== null) {
        hitT = t;
        touching = true;
      }
    }
    const end = add(origin, scale(dir, hitT));
    p.beam = { from: origin, to: end, color: '#7dffb2', hot: touching };
    this.mineHit = !!hit;
    if (!hit) return;

    hit.hitFlash = 0.06;
    if (touching) beamContactFx(this, hit, end, dir, dt, true);
    else if (rng.chance(dt * 20)) burst(this, end, RESOURCE_INFO[hit.resource].color, 1, 60, 0.4, 2.5);
    if (this.cargoFree() <= 0) {
      this.warn('cargo', hints('{cargoFull}'), '#ff9a5e', 4);
      return;
    }
    const gain = p.stats.miningRate * (hit.kind === 'crystal' ? 0.5 : 1) * dt;
    this.mineAccum += gain;
    if (touching) mineCut(this, hit, end, dir, gain / hit.maxAmount);
    if (this.mineAccum >= 1) {
      const whole = Math.floor(this.mineAccum);
      this.mineAccum -= whole;
      const n = Math.min(whole, hit.amount, this.cargoFree());
      if (n > 0) {
        hit.amount -= n;
        this.addCargo(hit.resource, n);
        audio.sfx(pickupSfx(hit.resource), { vol: 0.35 });
        floatText(this, end, `+${n} ${RESOURCE_INFO[hit.resource].name}`, RESOURCE_INFO[hit.resource].color);
        for (let i = 0; i < Math.min(n, 3); i++) nugget(this, end, hit.resource, p);
      }
      if (hit.amount <= 0) this.destroyRock(hit);
    }
  }

  /** A mined nugget flying into the ship: it curves in faster and faster, and vanishes on arrival. */
  private homeIn(pt: Particle, dt: number): void {
    const home = pt.home!;
    if (home.dead) {
      pt.home = undefined;
      return;
    }
    const dx = home.pos.x - pt.pos.x;
    const dy = home.pos.y - pt.pos.y;
    const d = Math.hypot(dx, dy);
    if (d < 12) {
      pt.life = 0;
      return;
    }
    const speed = 160 + 700 * (1 - pt.life / pt.maxLife);
    const k = Math.min(1, dt * 7);
    pt.vel.x += ((dx / d) * speed - pt.vel.x) * k;
    pt.vel.y += ((dy / d) * speed - pt.vel.y) * k;
  }

  destroyRock(rock: Rock): void {
    rock.dead = true;
    audio.sfxAt(rock.kind === 'wreck' ? 'wreck_break' : 'rock_break', rock.pos);
    crumble(this, rock);
    if (rock.blueprint) {
      this.pickups.push({ pos: { ...rock.pos }, vel: { x: 0, y: 0 }, kind: 'blueprint', amount: 1, blueprint: rock.blueprint, life: 600, dead: false });
      this.msg('Something valuable was buried in that wreck.', '#d39bff');
    }
  }

  private collide(): void {
    for (const s of this.ships) {
      if (s.dead || s.anchored) continue;
      for (const r of this.rocks) {
        const min = r.radius * 0.85 + s.stats.radius * 0.6;
        const dx = s.pos.x - r.pos.x;
        const dy = s.pos.y - r.pos.y;
        if (dx * dx + dy * dy >= min * min) continue;
        const n = norm({ x: dx, y: dy });
        s.pos = add(r.pos, scale(n, min));
        const vn = dot(s.vel, n);
        if (vn < 0) {
          s.vel = sub(s.vel, scale(n, vn * 1.5));
          if (-vn > 170) this.damageShip(s, (-vn - 170) * 0.15, null, sub(s.pos, scale(n, s.stats.radius)));
        }
      }
    }
    for (let a = 0; a < this.ships.length; a++) {
      const A = this.ships[a];
      if (A.dead) continue;
      for (let b = a + 1; b < this.ships.length; b++) {
        const B = this.ships[b];
        if (B.dead) continue;
        const min = (A.stats.radius + B.stats.radius) * 0.7;
        const d = dist(A.pos, B.pos);
        if (d >= min || d < 0.01) continue;
        const n = scale(sub(A.pos, B.pos), 1 / d);
        // A station doesn't budge: whatever bumps into it takes all the push.
        const push = min - d;
        const ka = A.anchored ? 0 : B.anchored ? 1 : 0.5;
        A.pos = add(A.pos, scale(n, push * ka));
        B.pos = sub(B.pos, scale(n, push * (1 - ka)));
      }
    }
  }

  private updatePickups(dt: number): void {
    const p = this.player;
    for (const pk of this.pickups) {
      pk.life -= dt;
      if (pk.life <= 0) {
        pk.dead = true;
        continue;
      }
      const drag = Math.max(0, 1 - 1.5 * dt);
      pk.vel.x *= drag;
      pk.vel.y *= drag;
      pk.pos.x += pk.vel.x * dt;
      pk.pos.y += pk.vel.y * dt;
      if (p.dead) continue;
      const isCargo = pk.kind === 'scrap' || pk.kind === 'ore' || pk.kind === 'crystal';
      if (isCargo && this.cargoFree() <= 0) continue;
      const d = dist(pk.pos, p.pos);
      if (d < TRACTOR_RANGE) {
        const pull = scale(norm(sub(p.pos, pk.pos)), 900 * dt);
        pk.vel.x += pull.x;
        pk.vel.y += pull.y;
      }
      if (d < p.stats.radius + 10) this.collect(pk);
    }
  }

  private collect(pk: Pickup): void {
    const p = this.player;
    if (pk.kind === 'blueprint') {
      if (pk.blueprint) this.unlock(pk.blueprint);
      pk.dead = true;
    } else if (pk.kind === 'credits') {
      audio.sfx('credits', { vol: 0.8 });
      this.cargo.credits += pk.amount;
      floatText(this, p.pos, `+${pk.amount} cr`, RESOURCE_INFO.credits.color);
      pk.dead = true;
    } else {
      const take = Math.min(this.cargoFree(), pk.amount);
      if (take <= 0) return;
      audio.sfx(pickupSfx(pk.kind));
      this.addCargo(pk.kind, take);
      floatText(this, p.pos, `+${take} ${RESOURCE_INFO[pk.kind].name}`, RESOURCE_INFO[pk.kind].color);
      pk.amount -= take;
      if (pk.amount <= 0) pk.dead = true;
    }
  }

  private checkPois(): void {
    for (const poi of this.pois) {
      const inside = dist(this.player.pos, poi.pos) < poi.radius;
      if (inside && !poi.inside) {
        if (!poi.known) this.msg(`Discovered: ${poi.name}`, poi.color);
        poi.known = true;
        this.bus.emit({ type: 'reached', poi: poi.id });
      }
      poi.inside = inside;
    }
  }

  // ---------------------------------------------------------------- combat outcomes

  /**
   * MOTH's field repair: damaged modules mend slowly once nothing has hit the ship for a while (shot-off ones
   * need a station). It starts when MOTH announces it (after Cold Start: the game opens on a battered ship) and
   * stops while docked, where the station repairs for credits.
   */
  repairing(): boolean {
    const p = this.player;
    return (
      !p.dead &&
      !this.dockedAt &&
      p.damaged &&
      this.time - p.damagedAt > BALANCE.repairDelay &&
      this.quests.isComplete('m1_wake')
    );
  }

  /** A brood ship lets out a mite from the hold at `at`: it shoots out sideways and joins the fight. */
  launchMite(parent: Ship, at: Vec): Ship {
    const mite = spawnShip(this, 'rust_mite', parent.faction, at, 'husk');
    const out = norm(sub(at, parent.pos));
    const dir = len(out) > 0 ? out : fromAngle(parent.angle + Math.PI);
    mite.angle = Math.atan2(dir.y, dir.x);
    mite.vel = add(parent.vel, scale(dir, 140));
    mite.roamer = parent.roamer;
    mite.drone = true;
    mite.ai!.target = parent.ai?.target ?? null;
    smoke(this, at, 12, 1, parent.vel);
    audio.sfxAt('jettison', at, 0.8);
    return mite;
  }

  /**
   * Damage a ship: a round hits the module `at`; a collision passes the point of contact, and the module nearest
   * it takes the damage.
   */
  damageShip(ship: Ship, amount: number, from: Ship | null, at?: PlacedModule | Vec): void {
    if (ship.dead) return;
    if (from?.isPlayer && !ship.isPlayer && !this.rep.hostile('player', ship.faction) && ship.faction !== 'rust') {
      this.rep.change(ship.faction, -1);
      this.warn(`ff-${ship.faction}`, `You're firing on the ${FACTIONS[ship.faction].name}! Your standing is dropping.`, '#ff9a5e', 5);
    }
    const hit = ship.shield > 0 ? 'hit_shield' : 'hit_hull';
    if (ship.isPlayer) audio.sfx(hit);
    else audio.sfxAt(hit, ship.pos, 0.7);
    const module = !at ? null : 'type' in at ? at : ship.moduleNear(at);
    const down = ship.applyDamage(amount, from, this.time, module);
    if (ship.dead) this.shipDestroyed(ship, from);
    else if (down.length) this.modulesDown(ship, down, from);
  }

  /** Modules knocked out on a ship that's still flying: a burst and a scorch, and the player hears about it. */
  private modulesDown(ship: Ship, down: PlacedModule[], from: Ship | null): void {
    const first = ship.moduleWorldPos(down[0]);
    explosion(this, first, 1, scale(ship.vel, 0.6));
    if (ship.isPlayer) audio.sfx('explode_small');
    else audio.sfxAt('explode_small', first, 0.7);
    for (const m of down) smoke(this, ship.moduleWorldPos(m), 10, 1.2, scale(ship.vel, 0.5));
    if (ship.anchored) {
      this.warn(`base-${ship.id}`, `${ship.name} is under attack: modules going dark.`, '#ff9a5e', 15);
      return;
    }
    if (!ship.isPlayer && ship.faction === 'player') {
      this.fleet.modulesDown(this, ship, down);
      return;
    }
    if (!ship.isPlayer) {
      // Knocking a raider's guns out beats it: it runs, and counts for quests as if destroyed (once).
      if (from?.faction === 'player' && !ship.routed && disarmed(ship)) {
        ship.routed = true;
        this.rep.playerKilled(ship.faction);
        this.msg(`${ship.name} has lost its guns and is running. Driven off.`, '#9fe39f');
        this.bus.emit({ type: 'killed', faction: ship.faction, byPlayer: true, shipName: ship.name });
      }
      return;
    }
    const names = [...new Set(down.map((m) => MODULES[m.type].name.toLowerCase()))];
    this.warn(`down-${names[0]}`, `The ${names[0]} is knocked out. MOTH will patch it once we're clear of the fight.`, '#ff9a5e', 6);
    if (coreGunActive(ship) && down.some((m) => isWeapon(m.type))) {
      this.msg('MOTH: Our guns are out. I have wired the core\'s debris cutter to the trigger. Do not expect much.', '#8fe3ff');
    }
  }

  private shipDestroyed(ship: Ship, by: Ship | null): void {
    const size = ship.design.length;
    explosion(this, ship.pos, size, scale(ship.vel, 0.5));
    if (ship.isPlayer) audio.sfx('explode_big');
    else audio.sfxAt(size >= 10 ? 'explode_big' : 'explode_small', ship.pos);
    if (ship.isPlayer) {
      this.playerDied();
      return;
    }
    // One of ours (a fleet ship, a station's drone): nothing to loot, and its loss goes on file.
    if (ship.faction === 'player') {
      if (this.fleet.ships.includes(ship)) this.fleet.shipLost(this, ship);
      return;
    }
    dropLoot(this, ship);
    if (ship.routed) return; // already counted when it was driven off
    // The fleet's kills count as the player's.
    const byPlayer = by?.faction === 'player';
    if (byPlayer) this.rep.playerKilled(ship.faction);
    this.bus.emit({ type: 'killed', faction: ship.faction, byPlayer, shipName: ship.name });
  }

  private playerDied(): void {
    for (const r of CARGO_RESOURCES) {
      if (this.cargo[r] > 0) spawnPickups(this, this.player.pos, r, this.cargo[r]);
      this.cargo[r] = 0;
    }
    this.cargo.credits = Math.floor(this.cargo.credits * 0.9);
    // MOTH's backups keep the ship, not the survey: unsold data dies with it. Sell it while you can.
    this.surveyLost = Math.floor(this.explore.survey);
    this.explore.survey = 0;
    this.deathTimer = 1.8;
    audio.sfx('death');
  }

  respawn(): void {
    const p = this.player;
    const home = this.stationSpot(this.lastStation);
    p.pos = home ? add(home.pos, fromAngle(Math.PI / 2, home.radius + 90)) : { ...START_POS };
    p.vel = { x: 0, y: 0 };
    p.dead = false;
    p.restore();
    p.shield = p.stats.maxShield;
    p.lastAttacker = null;
    // Clear the welcoming committee.
    for (const s of this.ships) {
      if (!s.isPlayer && this.rep.hostile('player', s.faction) && dist(s.pos, p.pos) < 1500 && !s.questTag) s.dead = true;
    }
    this.camera.pos = { ...p.pos };
    this.fleet.regroup(this);
    this.ui.show('none');
    audio.sfx('respawn');
    this.msg('MOTH: I rebuilt you from backups. Please stop dying, it is expensive.', '#8fe3ff');
  }

  // ---------------------------------------------------------------- docking & building

  nearestDockable(): Station | null {
    let best: Station | null = null;
    let bd = Infinity;
    // Measured from the ship's centre, so a big hull reaches further: it can't get its centre as close (collisions
    // with your own stations keep it 0.7 of its radius out).
    const reach = Math.max(0, this.player.stats.radius - 55) * 0.7;
    for (const st of this.stations) {
      const d = dist(st.pos, this.player.pos) - st.radius - reach;
      if (d < DOCK_RANGE && d < bd) {
        bd = d;
        best = st;
      }
    }
    return best;
  }

  tryDock(): void {
    const st = this.nearestDockable();
    if (!st) return;
    if (this.rep.hostile('player', st.faction)) {
      audio.sfx('error');
      this.msg(`${st.name} refuses docking clearance. Their guns are warming up.`, '#ff4d5e');
      return;
    }
    audio.sfx('dock');
    this.dockedAt = st;
    this.lastStation = st.id;
    this.player.vel = { x: 0, y: 0 };
    const own = this.ownBase();
    if (own && own.bank >= 1) {
      const paid = Math.floor(own.bank);
      own.bank -= paid;
      this.cargo.credits += paid;
      audio.sfx('credits');
      this.msg(`${own.name}'s refinery has banked ${paid} cr since you last docked.`, '#ffd65a');
    }
    // A repair bay fixes you up for free.
    if (own && own.count('repairbay') > 0 && this.player.damaged) {
      this.player.restore();
      audio.sfx('repair');
      this.msg(`${own.name}'s repair bay patches you up.`, '#9be37a');
    }
    this.ui.show('station');
    this.bus.emit({ type: 'docked', station: st.id });
    if (st.id === 'haven' && this.charterOffered() && !this.flags.charterHint) {
      this.flags.charterHint = true;
      audio.sfx('comm');
      this.msg('Ilsa: You\'ve earned some room. The Guild sells station charters now: plant one anywhere quiet and build your own place.', '#ffb347');
    }
    const heard = this.explore.rumors(this, st.id);
    if (heard) this.msg(`The Wayfarers share rumours: ${heard}. Marked on your map.`, FACTIONS.wayfarers.color);
    this.save();
  }

  undock(): void {
    audio.sfx('undock');
    // Keep what was built, bought or stored while docked (a new fleet ship, say).
    this.save();
    this.dockedAt = null;
    this.ui.show('none');
  }

  /** Hostile ships within `radius`; with `armed`, only ones that still have a gun. */
  hostilesNear(radius: number, armed = false): boolean {
    return this.ships.some(
      (s) => !s.dead && this.rep.hostile('player', s.faction) && dist(s.pos, this.player.pos) < radius && (!armed || s.stats.dps > 0),
    );
  }

  tryBuild(): void {
    // Ships with their guns shot off don't count, so a disarmed player can always fit a new gun.
    if (this.hostilesNear(BUILD_SAFE_RADIUS, true)) {
      audio.sfx('error');
      this.msg('MOTH: Construction drones refuse to deploy with hostiles nearby.', '#ff9a5e');
      return;
    }
    this.ui.build.enter();
  }

  // ---------------------------------------------------------------- inventory

  /** Dump cargo out of the hold, for good: it vents out behind the ship. */
  jettison(res: CargoResource, amount: number | 'all'): void {
    const p = this.player;
    const n = amount === 'all' ? this.cargo[res] : Math.min(this.cargo[res], amount);
    if (n <= 0 || p.dead) return;
    this.cargo[res] -= n;
    const back = fromAngle(p.angle + Math.PI);
    jettisonFx(this, add(p.pos, scale(back, p.stats.radius * 0.6)), RESOURCE_INFO[res].color, n, p.vel, back);
    audio.sfx('jettison');
    this.msg(`Jettisoned ${n} ${RESOURCE_INFO[res].name.toLowerCase()}`, RESOURCE_INFO[res].color);
  }

  cargoUsed(): number {
    return CARGO_RESOURCES.reduce((n, r) => n + this.cargo[r], 0);
  }

  cargoFree(): number {
    return Math.max(0, this.player.stats.cargo - this.cargoUsed());
  }

  addCargo(res: CargoResource, n: number): void {
    this.cargo[res] += n;
    this.bus.emit({ type: 'collected', resource: res, amount: n });
  }

  /** What the player has of a resource to spend: the hold, plus the storage of a station of theirs they're docked at. */
  funds(r: Resource): number {
    const own = this.ownBase();
    return this.cargo[r] + (own && r !== 'credits' ? own.storage[r] : 0);
  }

  canAfford(cost: Cost): boolean {
    return Object.entries(cost).every(([r, n]) => this.funds(r as Resource) >= (n ?? 0));
  }

  /** Spend: out of a docked station's storage first (keeping the hold free), then the hold. */
  pay(cost: Cost): void {
    const own = this.ownBase();
    for (const [r, n] of Object.entries(cost)) {
      let left = n ?? 0;
      if (own && r !== 'credits') {
        const k = Math.min(left, own.storage[r as CargoResource]);
        own.storage[r as CargoResource] -= k;
        left -= k;
      }
      this.cargo[r as Resource] -= left;
    }
  }

  /** Take materials back (a refund): into a docked station's storage while there's room, the rest into the hold. */
  receive(cost: Cost): void {
    const own = this.ownBase();
    for (const [r, n] of Object.entries(cost)) {
      let left = n ?? 0;
      if (own && r !== 'credits') left -= own.deposit(r as CargoResource, left);
      this.cargo[r as Resource] += left;
    }
  }

  /** The player's station they're docked at, if they're docked at one of theirs. */
  ownBase(): PlayerBase | null {
    const st = this.dockedAt;
    return st?.hulk ? (this.bases.find((b) => b.dock === st) ?? null) : null;
  }

  // ---------------------------------------------------------------- stations of your own

  private addBase(b: PlayerBase): void {
    this.bases.push(b);
    this.ships.push(b.hulk);
    this.stations.push(b.dock);
  }

  /** Charters are sold once Clipping Wings is done: the Guild trusts the player with a place of their own by then. */
  charterOffered(): boolean {
    return this.quests.isComplete('m7_reavers');
  }

  /** What the next charter costs: each station after the first costs more. */
  charterPrice(): number {
    return CHARTER_PRICE + CHARTER_STEP * (this.bases.length + Number(this.flags.charters ?? 0));
  }

  buyCharter(): void {
    const price = this.charterPrice();
    if (!this.charterOffered() || this.cargo.credits < price) return;
    this.cargo.credits -= price;
    this.flags.charters = Number(this.flags.charters ?? 0) + 1;
    audio.sfx('blueprint');
    this.msg(hints('Station charter bought. Fly somewhere quiet and deploy it from the command panel ({commandMsg}).'), '#9be37a');
  }

  /** Why a station can't be founded here right now, or '' if it can. */
  foundCheck(): string {
    const p = this.player;
    if (!Number(this.flags.charters ?? 0)) return 'You need a station charter (sold at Haven, and at Wayfarer outposts).';
    if (this.dockedAt) return 'Undock first.';
    if (this.hostilesNear(1500, true)) return 'Not with hostiles this close.';
    const near = this.stations.find((st) => dist(st.pos, p.pos) < FOUND_CLEARANCE);
    if (near) return `Too close to ${near.name}: keep ${FOUND_CLEARANCE} m clear of other stations.`;
    if (this.poi('hollow')?.inside) return 'Not inside the Hollow.';
    if (this.explore.inAnomaly(p.pos)) return 'Not inside a gravity well or an ion storm.';
    return '';
  }

  /** Deploy a charter: a station hub unfolds just ahead of the ship. */
  foundStation(): PlayerBase | null {
    const reason = this.foundCheck();
    if (reason) {
      audio.sfx('error');
      this.msg(reason, '#ff9a5e');
      return null;
    }
    const p = this.player;
    this.flags.charters = Number(this.flags.charters) - 1;
    const pos = add(p.pos, fromAngle(p.angle, p.stats.radius + 160));
    const b = new PlayerBase(`base-${Date.now().toString(36)}`, baseName(this.bases.map((o) => o.name)), pos, [{ x: 0, y: 0, type: 'hub' }]);
    this.addBase(b);
    this.lastStation = b.id;
    explosion(this, pos, 2, { x: 0, y: 0 });
    audio.sfx('build_place');
    audio.sfx('quest_start');
    this.msg(hints(`${b.name} is open. {dockMsg} beside it to store cargo and build it out; once it has a shipyard, start a fleet.`), '#9be37a');
    this.save();
    return b;
  }

  /** Refit the player's hull (or a fleet ship's) to a bigger class, at a station of theirs with a shipyard. */
  upgradeHull(ship: Ship): void {
    const next = ship.hullClass + 1;
    if (next > 2 || !this.ownBase()?.count('yard')) return;
    const cost = HULLS[next as 1 | 2].cost;
    if (!this.canAfford(cost)) return;
    this.pay(cost);
    ship.hullClass = next as 1 | 2;
    audio.sfx('refit');
    this.msg(`The ${ship.name} is refitted to a ${HULLS[ship.hullClass].name.toLowerCase()} hull: more room to build.`, '#9be37a');
  }

  unlock(type: ModuleType): void {
    if (this.unlocked.has(type)) return;
    this.unlocked.add(type);
    if (this.started) audio.sfx('blueprint');
    const rarity = MODULES[type].rarity;
    const color = RARITY[rarity].color;
    const label = rarity === 'common' ? 'Blueprint' : `${RARITY[rarity].label} blueprint`;
    this.msg(`${label} acquired: ${MODULES[type].name}`, color);
    if (this.player) floatText(this, this.player.pos, `${label}: ${MODULES[type].name}`, color);
  }

  // ---------------------------------------------------------------- lookups & messaging

  station(id: string): Station | undefined {
    return this.stations.find((s) => s.id === id);
  }

  /** Where a station is, even an outpost out in the Deep that isn't streamed in right now. */
  stationSpot(id: string | null): { pos: Vec; radius: number; name: string } | null {
    if (!id) return null;
    const st = this.station(id);
    if (st) return st;
    const site = siteById(id);
    return site ? { pos: site.pos, radius: 90, name: site.name } : null;
  }

  poi(id: string): POI | undefined {
    return this.pois.find((p) => p.id === id);
  }

  msg(text: string, color = '#c3ccd6'): void {
    this.ui.hud.push(text, color);
  }

  /** A message that won't repeat more often than every `cooldown` seconds. */
  warn(key: string, text: string, color: string, cooldown: number): void {
    const now = performance.now() / 1000;
    if ((this.warnAt[key] ?? -Infinity) + cooldown > now) return;
    this.warnAt[key] = now;
    this.msg(text, color);
  }
}
