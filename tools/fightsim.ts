/**
 * Headless fight simulator for balance work. Not part of the build: load it from the dev console of the running
 * game (npm run dev), where it drives the live `window.game` with a scripted pilot through `game.update(dt)`.
 *
 *   const sim = await import('/tools/fightsim.ts')
 *   sim.batch({ build: sim.BUILDS.m4, foes: 'scouts' }, 40)            // the Uninvited Guests quest fight
 *   sim.batch({ build: sim.BUILDS.m7, foes: ['reaver_raider', 'reaver_scout'], skill: 'poor' }, 40)
 *   sim.batch({ build: sim.BUILDS.m7Reactor, foes: 'pairs', style: 'circle' }, 60)  // random Clipping Wings packs
 *   sim.batch({ build: sim.BUILDS.m7, foes: 'pairs', packs: 2 }, 30)  // two packs meeting the player at once
 *   sim.damageTaken(['reaver_raider'], 'circle')                         // dps a foe lands on a pilot who never shoots
 *
 * Pilots: `style` is how they fly (still; circle at mid range; kite, circling near the edge of blaster range;
 * charge), `skill` how well they aim (good leads fully with little scatter, poor shoots at where the target is now). Each fight starts a new game, fits the
 * build, spawns the foes 800-950 units out with the player as their target, and runs until one side is dead.
 * Afterwards the game goes back to the title screen, so start or continue from there to play again.
 * A foe counts as beaten once destroyed, disarmed (raiders leave when their guns are shot off; quest targets
 * don't), or fled beyond 2000 units. Results are averages: `hullLeft` is the share of max hull left after the fights won (missing
 * modules count as lost hull).
 */
import { BALANCE } from '../src/game/balance';
import type { Game } from '../src/game/game';
import type { ModuleCell, Ship } from '../src/game/ship';
import { staggerWingmen } from '../src/game/ai';
import { reaverPack, spawnGroup, type PackStage } from '../src/game/spawner';
import type { TemplateId } from '../src/game/templates';

type Style = 'still' | 'circle' | 'kite' | 'charge';
type Skill = 'good' | 'ok' | 'poor';
type Knobs = typeof BALANCE;

export interface FightOptions {
  build: ModuleCell[];
  /**
   * 'scouts' runs the Uninvited Guests quest setup; a pack stage draws a random pack the way the spawner does at
   * that point in the story; otherwise the templates to spawn as Reavers.
   */
  foes: 'scouts' | PackStage | TemplateId[];
  /** How many packs arrive at once, each staggered on its own as the spawner's are (packs that meet). Default 1. */
  packs?: number;
  /** Reaver wingmen wait their turn, as the spawner's packs do. Default true. */
  staggered?: boolean;
  style?: Style;
  skill?: Skill;
  /** Starting hull as a share of max. Default 1. */
  hull?: number;
  /** Balance overrides for this fight. */
  balance?: Partial<Knobs>;
  /** Seconds before calling it a draw. Default 240. */
  timeout?: number;
}

const c = (x: number, y: number, type: ModuleCell['type']): ModuleCell => ({ x, y, type });
const START: ModuleCell[] = [c(0, 0, 'core'), c(1, 0, 'miner'), c(-1, 0, 'cargo'), c(0, -1, 'hull'), c(0, 1, 'hull')];

/** Builds a player plausibly flies at each point of Act I. */
export const BUILDS = {
  /** Uninvited Guests: what the first three quests ask for. */
  m4: [...START, c(-1, -1, 'thruster'), c(-1, 1, 'thruster'), c(1, -1, 'blaster')],
  /** Clipping Wings without spending the Earn Your Keep money: one blaster (two need a reactor), more hull. */
  m7: [...START, c(-1, -1, 'thruster'), c(-1, 1, 'thruster'), c(1, -1, 'blaster'), c(0, -2, 'hull'), c(0, 2, 'hull')],
  /** Clipping Wings after buying reactor and armor blueprints at Haven (about the 270 credits on hand). */
  m7Reactor: [
    ...START, c(-1, -1, 'thruster'), c(-1, 1, 'thruster'), c(1, -1, 'blaster'),
    c(-2, 0, 'reactor'), c(1, 1, 'blaster'), c(2, 0, 'armor'), c(0, -2, 'armor'),
  ],
};

/** The balance before the first-fights pass (full NPC gunnery, perfect lead, no field repair), for comparison. */
export const OLD_BALANCE: Partial<Knobs> = { npcFireRate: 1, npcScatter: 1, npcLeadMin: 1, npcLeadMax: 1, repairRate: 0 };

// The game's own instance: importing game.ts here would not give us the running one.
const game = (window as unknown as { game: Game }).game;
// Private members the simulator needs.
const raw = game as unknown as {
  update(dt: number): void;
  fire(at: { x: number; y: number }): void;
  controlPlayer(dt: number): void;
};

let pilot: ((dt: number) => void) | null = null;
const original = raw.controlPlayer;
raw.controlPlayer = function (this: Game, dt: number) {
  if (pilot) pilot(dt);
  else original.call(this, dt);
};

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const gauss = () => Math.sqrt(-2 * Math.log(Math.random() + 1e-9)) * Math.cos(2 * Math.PI * Math.random());

function steer(p: Ship, angle: number, thrust: number): void {
  const diff = wrap(angle - p.angle);
  p.control.turn = Math.max(-1, Math.min(1, diff * 3));
  p.control.thrust = Math.abs(diff) < 0.8 ? thrust : thrust * 0.2;
}

function hostiles(): Ship[] {
  return game.ships.filter((s) => !s.dead && !s.isPlayer && game.rep.hostile('player', s.faction));
}

function makePilot(style: Style, skill: Skill | null): (dt: number) => void {
  const noise = { good: 0.03, ok: 0.07, poor: 0.13 };
  const leads = { good: 0.95, ok: 0.6, poor: 0 };
  const orbit = Math.random() < 0.5 ? 1 : -1;
  return () => {
    const p = game.player;
    p.control.thrust = 0;
    p.control.turn = 0;
    // The nearest foe, passing over ones still waiting their turn.
    let best: Ship | null = null;
    let bd = Infinity;
    for (const s of hostiles()) {
      if (s.ai?.fleeing) continue;
      const score = Math.hypot(s.pos.x - p.pos.x, s.pos.y - p.pos.y) + (s.ai?.holdFor ? 400 : 0);
      if (score < bd) {
        bd = score;
        best = s;
      }
    }
    if (!best) return;
    const d = Math.hypot(best.pos.x - p.pos.x, best.pos.y - p.pos.y);
    const toT = Math.atan2(best.pos.y - p.pos.y, best.pos.x - p.pos.x);
    if (style === 'circle') {
      if (d > 520) steer(p, toT, 1);
      else if (d < 300) steer(p, toT + orbit * Math.PI * 0.7, 1);
      else steer(p, toT + orbit * Math.PI * 0.5, 0.8);
    } else if (style === 'kite') {
      if (d > 640) steer(p, toT, 1);
      else if (d < 540) steer(p, toT + orbit * Math.PI * 0.8, 1);
      else steer(p, toT + orbit * Math.PI * 0.5, 1);
    } else if (style === 'charge') {
      steer(p, toT, d > 250 ? 1 : 0.2);
    }
    if (!skill) return;
    const t = (d / 900) * leads[skill];
    const ax = best.pos.x + (best.vel.x - p.vel.x * 0.5) * t;
    const ay = best.pos.y + (best.vel.y - p.vel.y * 0.5) * t;
    const a = Math.atan2(ay - p.pos.y, ax - p.pos.x) + gauss() * noise[skill];
    const r = Math.hypot(ax - p.pos.x, ay - p.pos.y);
    const aim = { x: p.pos.x + Math.cos(a) * r, y: p.pos.y + Math.sin(a) * r };
    p.aim = aim;
    p.aimAt = game.time;
    if (d < 680) raw.fire(aim);
  };
}

function skipDialogue(): void {
  for (let i = 0; i < 200 && game.ui.dialogue.active; i++) game.ui.dialogue.advance();
}

/** A new game with the build fitted and the foes spawned. Returns the foes. */
function stage(opts: FightOptions): Ship[] {
  game.newGame();
  skipDialogue();
  game.player.setModules(opts.build);
  game.player.setHealth(opts.hull ?? 1);
  if (opts.foes === 'scouts') {
    game.quests.start('m4_scouts');
    skipDialogue();
  } else {
    game.flags.reaverPressure = true;
    for (let i = 0; i < (opts.packs ?? 1); i++) {
      const templates = typeof opts.foes === 'string' ? reaverPack(opts.foes, false) : opts.foes;
      const ships = spawnGroup(game, templates, 'reavers', game.player.pos, 800, 950, 'raider');
      for (const s of ships) {
        s.ai!.target = game.player;
        s.ai!.aggroRange = 2000;
      }
      if (opts.staggered ?? true) staggerWingmen(ships, BALANCE.wingmanWait);
    }
  }
  return hostiles();
}

function withBalance<T>(overrides: Partial<Knobs> | undefined, run: () => T): T {
  const saved = { ...BALANCE };
  Object.assign(BALANCE, overrides ?? {});
  try {
    return run();
  } finally {
    Object.assign(BALANCE, saved);
    pilot = null;
    game.started = false;
    game.ui.show('title');
  }
}

export interface FightResult {
  win: boolean;
  /** Share of max hull left (0 if lost). */
  hull: number;
  /** Lowest hull during the fight, as a share of max. */
  lowest: number;
  time: number;
  timedOut: boolean;
}

/** Destroyed; disarmed (a raider with its guns shot off leaves the fight, unless it's a quest target); or fled beyond 2000 units. */
function beaten(foe: Ship): boolean {
  if (foe.dead) return true;
  if (!foe.questTag && foe.stats.dps === 0) return true;
  const p = game.player;
  return !!foe.ai?.fleeing && Math.hypot(foe.pos.x - p.pos.x, foe.pos.y - p.pos.y) > 2000;
}

function runFight(opts: FightOptions): FightResult {
  const foes = stage(opts);
  pilot = makePilot(opts.style ?? 'still', opts.skill ?? 'ok');
  const p = game.player;
  const t0 = game.time;
  const limit = opts.timeout ?? 240;
  let lowest = p.hull;
  while (game.time - t0 < limit && !p.dead && !foes.every(beaten)) {
    raw.update(1 / 60);
    lowest = Math.min(lowest, p.hull);
  }
  const max = p.stats.maxHull;
  const win = !p.dead && foes.every(beaten);
  return { win, hull: p.dead ? 0 : p.hull / max, lowest: lowest / max, time: game.time - t0, timedOut: game.time - t0 >= limit };
}

/** One fight. */
export function fight(opts: FightOptions): FightResult {
  return withBalance(opts.balance, () => runFight(opts));
}

/** Many fights, averaged. */
export function batch(opts: FightOptions, n = 30) {
  return withBalance(opts.balance, () => {
    const rs = Array.from({ length: n }, () => runFight(opts));
    const wins = rs.filter((r) => r.win);
    const avg = (a: FightResult[], k: 'hull' | 'lowest' | 'time') =>
      a.length ? +(a.reduce((s, r) => s + r[k], 0) / a.length).toFixed(2) : null;
    return {
      n,
      winRate: +(wins.length / n).toFixed(2),
      hullLeft: avg(wins, 'hull'),
      lowest: avg(rs, 'lowest'),
      time: avg(rs, 'time'),
      timeouts: rs.filter((r) => r.timedOut).length,
    };
  });
}

/** Damage per second the foes land on an unkillable pilot who flies `style` and never shoots back. */
export function damageTaken(foes: TemplateId[], style: Style, seconds = 60, balance?: Partial<Knobs>): number {
  return withBalance(balance, () => {
    stage({ build: BUILDS.m7, foes });
    // Count what lands on the player instead of applying it.
    let taken = 0;
    const damageShip = game.damageShip;
    game.damageShip = function (this: Game, ship, amount, ...rest) {
      if (ship.isPlayer) taken += amount;
      else damageShip.call(this, ship, amount, ...rest);
    };
    pilot = makePilot(style, null);
    try {
      for (let i = 0; i < seconds * 60; i++) raw.update(1 / 60);
    } finally {
      game.damageShip = damageShip;
    }
    return +(taken / seconds).toFixed(1);
  });
}
