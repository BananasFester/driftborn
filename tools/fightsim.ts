/**
 * Headless fight simulator for balance work. Not part of the build: load it from the dev console of the running
 * game (npm run dev), where it drives the live `window.game` with a scripted pilot through `game.update(dt)`.
 *
 *   const sim = await import('/tools/fightsim.ts')
 *   sim.batch({ build: sim.BUILDS.m4, foes: 'scouts' }, 40)            // the Uninvited Guests quest fight
 *   sim.batch({ build: sim.BUILDS.m7, foes: ['reaver_raider', 'reaver_scout'], skill: 'poor' }, 40)
 *   sim.batch({ build: sim.BUILDS.m7Reactor, foes: 'pairs', style: 'circle' }, 60)  // random Clipping Wings packs
 *   sim.batch({ build: sim.BUILDS.m7, foes: 'pairs', packs: 2 }, 30)  // two packs meeting the player at once
 *   sim.batch({ build: sim.BUILDS.act1, foes: 'deep', tier: 3, rust: 0.5 }, 40)  // a roaming group out in the Deep
 *   sim.batch({ build: sim.BUILDS.lateRare, foes: 'sentinels', tier: 6 }, 40)    // Cartographer sentinels at a beacon
 *   sim.batch({ build: sim.trial('lance'), foes: ['reaver_lancer', 'reaver_stinger'] }, 40)  // one weapon type, tested
 *   sim.damageTaken(['reaver_raider'], 'circle')                         // dps a foe lands on a pilot who never shoots
 *   sim.voyage({ build: sim.BUILDS.act1, seconds: 600 })                 // a long run out into the Deep (see voyage)
 *
 * Pilots: `style` is how they fly (still; circle at mid range; kite, circling near the edge of blaster range;
 * charge), `skill` how well they aim (good leads fully with little scatter, poor shoots at where the target is now).
 * They hold the trigger whenever a foe is within the build's weapon range and lead by its guns' shot speed; beams and
 * missiles get the target itself, as aim assist gives them on touch. Each fight starts a new game, fits the
 * build, spawns the foes 800-950 units out with the player as their target, and runs until one side is dead.
 * Afterwards the game goes back to the title screen, so start or continue from there to play again.
 * A foe counts as beaten once destroyed, disarmed (raiders leave when their guns are shot off; quest targets
 * don't), or fled beyond 2000 units. Results are averages: `hullLeft` is the share of max hull left after the fights won (knocked-out
 * modules count as lost hull).
 */
import { BALANCE } from '../src/game/balance';
import type { Game } from '../src/game/game';
import type { ModuleCell, Ship } from '../src/game/ship';
import { staggerWingmen } from '../src/game/ai';
import { deepGroup, reaverPack, sentinelGroup, spawnGroup, type DeepGroup, type PackStage } from '../src/game/spawner';
import { defOf, isWeapon } from '../src/game/modules';
import type { FactionId, ModuleType } from '../src/game/types';
import type { TemplateId } from '../src/game/templates';
import { SCAN_RANGE } from '../src/game/explore';
import { tierAt } from '../src/game/universe';

type Style = 'still' | 'circle' | 'kite' | 'charge';
type Skill = 'good' | 'ok' | 'poor';
type Knobs = typeof BALANCE;

export interface FightOptions {
  build: ModuleCell[];
  /**
   * 'scouts' runs the Uninvited Guests quest setup; a pack stage draws a random pack the way the spawner does at
   * that point in the story; 'deep' a roaming group, 'sentinels' a beacon's guard; otherwise the templates to spawn
   * (as Reavers unless `faction` says otherwise).
   */
  foes: 'scouts' | PackStage | 'deep' | 'sentinels' | TemplateId[];
  /** For foes 'deep' and 'sentinels': the danger tier, and the chance a group is Rust (the biome's `rust`; default 0). */
  tier?: number;
  rust?: number;
  /** Who a template list flies for. Default reavers. */
  faction?: FactionId;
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
  /** The end of Act I: two blasters, the mass cannon, a shield and armor on one reactor (24 of 26 power). */
  act1: [
    ...START, c(-1, -1, 'thruster'), c(-1, 1, 'thruster'), c(1, -1, 'blaster'), c(1, 1, 'blaster'),
    c(-2, 0, 'reactor'), c(0, -2, 'shield'), c(2, 0, 'cannon'), c(0, 2, 'armor'), c(2, -1, 'armor'), c(2, 1, 'armor'),
  ],
  /** After a while in the Deep: four blasters, two cannons, two shields and armor on three reactors (45 of 54 power). */
  late: [
    ...START, c(-1, -1, 'thruster'), c(-1, 1, 'thruster'), c(-2, -1, 'thruster'), c(-2, 1, 'thruster'),
    c(1, -1, 'blaster'), c(1, 1, 'blaster'), c(2, -1, 'blaster'), c(2, 1, 'blaster'), c(2, 0, 'cannon'), c(3, 0, 'cannon'),
    c(-2, 0, 'reactor'), c(-3, 0, 'reactor'), c(-3, 1, 'reactor'), c(0, -2, 'shield'), c(0, 2, 'shield'),
    c(-1, -2, 'armor'), c(1, -2, 'armor'), c(2, -2, 'armor'), c(-1, 2, 'armor'), c(1, 2, 'armor'), c(2, 2, 'armor'),
  ],
  /** The late frame refitted with Deep finds: a lance, a gauss rifle, a swarm rack and point defense (51 of 54 power). */
  lateRare: [
    ...START, c(-1, -1, 'thruster'), c(-1, 1, 'thruster'), c(-2, -1, 'thruster'), c(-2, 1, 'thruster'),
    c(1, -1, 'lance'), c(1, 1, 'blaster'), c(2, -1, 'blaster'), c(2, 1, 'swarm'), c(2, 0, 'gauss'), c(3, 0, 'armor'),
    c(-2, 0, 'reactor'), c(-3, 0, 'reactor'), c(-3, 1, 'reactor'), c(0, -2, 'shield'), c(0, 2, 'pointdef'),
    c(-1, -2, 'armor'), c(1, -2, 'armor'), c(2, -2, 'armor'), c(-1, 2, 'armor'), c(1, 2, 'armor'), c(2, 2, 'armor'),
  ],
};

/**
 * The end-of-Act-I frame with its three weapon mounts all given to one weapon type and power to spare, for comparing
 * weapons head to head (blasters give the baseline).
 */
export function trial(weapon: ModuleType, count = 3): ModuleCell[] {
  const mounts = [c(1, -1, weapon), c(1, 1, weapon), c(2, 0, weapon)].slice(0, count);
  return [
    ...START, c(-1, -1, 'thruster'), c(-1, 1, 'thruster'), ...mounts,
    c(-2, 0, 'reactor'), c(-2, -1, 'reactor'), c(0, -2, 'shield'), c(0, 2, 'armor'), c(2, -1, 'armor'), c(2, 1, 'armor'),
  ];
}

/** The balance before the first-fights pass (full NPC gunnery, perfect lead, no field repair), for comparison. */
export const OLD_BALANCE: Partial<Knobs> = { npcFireRate: 1, npcScatter: 1, npcLeadMin: 1, npcLeadMax: 1, repairRate: 0 };

// The game's own instance: importing game.ts here would not give us the running one.
const game = (window as unknown as { game: Game }).game;
// Private members the simulator needs.
const raw = game as unknown as {
  update(dt: number): void;
  fire(at: { x: number; y: number }, direct?: { x: number; y: number }): void;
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
    // Lead by the guns' shot speed; beams and missiles are pointed at the target itself.
    const guns = p.modules.map((m) => defOf(m).weapon).filter((w) => !!w && w.kind !== 'beam' && w.kind !== 'missile');
    const speed = guns.length ? guns.reduce((a, w) => a + w!.speed, 0) / guns.length : 900;
    const t = (d / speed) * leads[skill];
    const ax = best.pos.x + (best.vel.x - p.vel.x * 0.5) * t;
    const ay = best.pos.y + (best.vel.y - p.vel.y * 0.5) * t;
    const jitter = gauss() * noise[skill];
    const a = Math.atan2(ay - p.pos.y, ax - p.pos.x) + jitter;
    const r = Math.hypot(ax - p.pos.x, ay - p.pos.y);
    const aim = { x: p.pos.x + Math.cos(a) * r, y: p.pos.y + Math.sin(a) * r };
    const b = toT + jitter;
    const direct = { x: p.pos.x + Math.cos(b) * d, y: p.pos.y + Math.sin(b) * d };
    p.aim = aim;
    p.aimAt = game.time;
    const reach = p.modules.some((m) => isWeapon(m.type)) ? p.stats.weaponRange : 560;
    if (d < reach) raw.fire(aim, direct);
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
      const faction = opts.faction ?? 'reavers';
      const roles = { reavers: 'raider', rust: 'husk', cartographers: 'sentinel' } as const;
      const group: DeepGroup =
        opts.foes === 'deep'
          ? deepGroup(opts.tier ?? 1, opts.rust ?? 0)
          : opts.foes === 'sentinels'
            ? sentinelGroup(opts.tier ?? 4, true)
            : typeof opts.foes === 'string'
              ? { faction: 'reavers', role: 'raider', templates: reaverPack(opts.foes, false) }
              : { faction, role: roles[faction as keyof typeof roles] ?? 'raider', templates: opts.foes };
      const ships = spawnGroup(game, group.templates, group.faction, game.player.pos, 800, 950, group.role);
      for (const s of ships) {
        s.ai!.target = game.player;
        s.ai!.aggroRange = 2000;
      }
      if (group.faction === 'reavers' && (opts.staggered ?? true)) staggerWingmen(ships, BALANCE.wingmanWait);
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
  // Mites a brood ship launches during the fight have to be beaten too.
  const over = () => foes.every(beaten) && game.ships.every((s) => !s.drone || beaten(s));
  while (game.time - t0 < limit && !p.dead && !over()) {
    raw.update(1 / 60);
    lowest = Math.min(lowest, p.hull);
  }
  const max = p.stats.maxHull;
  const win = !p.dead && over();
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
export function damageTaken(foes: TemplateId[], style: Style, seconds = 60, balance?: Partial<Knobs>, faction?: FactionId): number {
  return withBalance(balance, () => {
    stage({ build: BUILDS.m7, foes, faction });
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

export interface VoyageOptions {
  build: ModuleCell[];
  /** Direction to fly out from Haven, in radians. Default random. */
  heading?: number;
  /** Game seconds to fly. Default 600. */
  seconds?: number;
  skill?: Skill;
  /** Story flags. Default: after Act I (Reavers and the Rust both out). */
  flags?: Record<string, boolean>;
  /** Detour to discover signals on the scanner. Default true. */
  discover?: boolean;
}

export interface VoyageReport {
  died: boolean;
  /** Game seconds flown. */
  time: number;
  /** How far from Haven the ship got, and the danger tier there. */
  dist: number;
  tier: number;
  /** Ships destroyed or driven off, by faction. */
  kills: Record<string, number>;
  /** Hostile ships that came for the player. */
  engaged: number;
  /** Damage taken, by source (a faction, or well, storm, collision). */
  damage: Record<string, number>;
  /** Lowest hull, as a share of max, and modules knocked offline at the end. */
  lowest: number;
  lost: number;
  found: Record<string, number>;
  regions: number;
  logs: number;
  /** Survey data earned (the most held at once: it's lost on death). */
  survey: number;
  /** Most ships and rocks in the world at once, and the update's cost in ms (average and worst). */
  peakShips: number;
  peakRocks: number;
  msAvg: number;
  msMax: number;
}

/**
 * A long run out into the Deep: the pilot flies a heading from the Drift's edge, detours to discover the signals
 * its scanner picks up, keeps out of gravity-well throats and fights whatever comes for it, circling at mid range.
 * Headless, like the fights. Afterwards the game goes back to the title screen.
 *
 *   sim.voyage({ build: sim.BUILDS.act1, seconds: 600 })
 */
export function voyage(opts: VoyageOptions): VoyageReport {
  return withBalance(undefined, () => {
    game.newGame();
    skipDialogue();
    const p = game.player;
    p.setModules(opts.build);
    p.setHealth(1);
    Object.assign(game.flags, opts.flags ?? { reaverPressure: true, rustAwake: true });
    const heading = opts.heading ?? Math.random() * Math.PI * 2;
    p.pos = { x: Math.cos(heading) * 7000, y: Math.sin(heading) * 7000 };
    p.vel = { x: 0, y: 0 };
    game.camera.pos = { ...p.pos };

    const report: VoyageReport = {
      died: false, time: 0, dist: 0, tier: 0, kills: {}, engaged: 0, damage: {}, lowest: 1, lost: 0,
      found: {}, regions: 0, logs: 0, survey: 0, peakShips: 0, peakRocks: 0, msAvg: 0, msMax: 0,
    };
    const engaged = new Set<Ship>();
    const off = game.bus.on((e) => {
      if (e.type === 'killed' && e.byPlayer) report.kills[e.faction] = (report.kills[e.faction] ?? 0) + 1;
    });
    const inSite = (kind: string, share: number) =>
      game.explore.active.some((s) => s.kind === kind && Math.hypot(s.pos.x - p.pos.x, s.pos.y - p.pos.y) < s.radius * share);
    const damageShip = game.damageShip;
    game.damageShip = function (this: Game, ship, amount, from, ...rest) {
      if (ship.isPlayer) {
        const src = from ? from.faction : inSite('well', 1) ? 'well' : inSite('storm', 1) ? 'storm' : 'collision';
        report.damage[src] = Math.round((report.damage[src] ?? 0) + amount);
      }
      damageShip.call(this, ship, amount, from, ...rest);
    };

    const fightPilot = makePilot('circle', opts.skill ?? 'ok');
    const out = { x: Math.cos(heading), y: Math.sin(heading) };
    pilot = (dt) => {
      // Fight anything that's coming for us.
      const threat = hostiles().some((s) => {
        if (s.ai?.fleeing || s.ai?.holdFor) return false;
        const d = Math.hypot(s.pos.x - p.pos.x, s.pos.y - p.pos.y);
        if (s.ai?.target === p) engaged.add(s);
        return d < 900 || (s.ai?.target === p && d < 1400);
      });
      if (threat) return fightPilot(dt);
      p.control.thrust = 0;
      p.control.turn = 0;
      // Out of a well's throat first.
      const well = game.explore.active.find((s) => s.kind === 'well' && Math.hypot(s.pos.x - p.pos.x, s.pos.y - p.pos.y) < s.radius * 0.7);
      if (well) return steer(p, Math.atan2(p.pos.y - well.pos.y, p.pos.x - well.pos.x), 1);
      // The nearest signal, or on along the heading.
      let goal = { x: p.pos.x + out.x * 3000, y: p.pos.y + out.y * 3000 };
      if (opts.discover ?? true) {
        let bd = Infinity;
        for (const { site, state } of game.explore.marked()) {
          if (state !== 'signal') continue;
          const d = Math.hypot(site.pos.x - p.pos.x, site.pos.y - p.pos.y);
          // Wells are found from their rim, not their middle.
          const aim = site.kind === 'well' ? { x: site.pos.x - (site.pos.x - p.pos.x) / d * site.radius * 0.8, y: site.pos.y - (site.pos.y - p.pos.y) / d * site.radius * 0.8 } : site.pos;
          if (d < bd && d < SCAN_RANGE) {
            bd = d;
            goal = aim;
          }
        }
      }
      steer(p, Math.atan2(goal.y - p.pos.y, goal.x - p.pos.x), 1);
    };

    const limit = opts.seconds ?? 600;
    let total = 0;
    let frames = 0;
    let lowest = p.hull;
    const start = game.time;
    try {
      while (game.time - start < limit && !p.dead) {
        const t0 = performance.now();
        raw.update(1 / 60);
        const ms = performance.now() - t0;
        total += ms;
        report.msMax = Math.max(report.msMax, ms);
        frames++;
        if (frames % 30 === 0) skipDialogue();
        lowest = Math.min(lowest, p.hull);
        report.peakShips = Math.max(report.peakShips, game.ships.length);
        report.peakRocks = Math.max(report.peakRocks, game.rocks.length);
        report.survey = Math.max(report.survey, Math.round(game.explore.survey));
        report.dist = Math.max(report.dist, Math.round(Math.hypot(p.pos.x, p.pos.y)));
      }
    } finally {
      game.damageShip = damageShip;
      off();
    }
    report.died = p.dead;
    report.time = Math.round(game.time - start);
    report.tier = tierAt(p.pos);
    report.engaged = engaged.size;
    report.lowest = +(lowest / p.stats.maxHull).toFixed(2);
    report.lost = p.offline.length;
    for (const { site, state } of game.explore.marked()) if (state === 'known') report.found[site.kind] = (report.found[site.kind] ?? 0) + 1;
    report.regions = game.explore.regions.size;
    report.logs = game.explore.logs.length;
    report.msAvg = +(total / frames).toFixed(3);
    report.msMax = +report.msMax.toFixed(1);
    return report;
  });
}
