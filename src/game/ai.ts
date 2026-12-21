import { Vec, add, angleTo, clamp, dist, fromAngle, scale, sub, wrapAngle, len } from '../core/vec';
import { rng } from '../core/rng';
import { BALANCE } from './balance';
import { fireWeapons } from './combat';
import type { Game } from './game';
import type { Rock } from './entities';
import { beamContactFx, inView, rockSurface } from './mining';
import { defOf, weaponDps } from './modules';
import type { PlacedModule, Ship } from './ship';
import type { Stance } from './templates';
import { audio } from '../audio/audio';

/**
 * raider: hunts, may flee when beaten, runs once disarmed. miner, guard: the Guild's traffic. husk: the Rust,
 * which closes in and never runs. carrier: a Rust brood ship that lets out mites while it fights. sentinel: a
 * Cartographer machine guarding a place (its `home`): it fights anything that comes near, but never strays far.
 * The player's own: escort (a fleet ship under the fleet's orders, see fleet.ts), station (a station's guns: it
 * never moves) and drone (a station's mining drone: it cuts rocks round its home and never fights).
 */
export type AIRole = 'raider' | 'miner' | 'guard' | 'husk' | 'carrier' | 'sentinel' | 'escort' | 'station' | 'drone';

/** Sentinels give up a chase this far from what they guard. */
const LEASH = 2200;
/** Most mites a brood ship has out at once, and seconds between launches. */
const BROOD_MAX = 2;
const BROOD_EVERY = 9;

export interface AIState {
  role: AIRole;
  home: Vec;
  wander: Vec;
  /** How far from home the ship roams when idle. */
  roam: number;
  target: Ship | null;
  retarget: number;
  aggroRange: number;
  fleeing: boolean;
  fleeChecked: boolean;
  mineTarget: Rock | null;
  mineTimer: number;
  /**
   * A wingman waiting its turn: it circles outside weapons range until this ship is destroyed, `holdWait`
   * seconds pass after it first engages, or someone shoots it. Stages fights, so the player meets a pack one
   * ship at a time. Set with `staggerWingmen`.
   */
  holdFor: Ship | null;
  holdWait: number;
  /** When the wait runs out (game time); 0 until the wingman first engages. */
  holdUntil: number;
  /**
   * The module of the target this gunner is aiming at (re-picked every few seconds, or when it's shot off), so
   * fire spreads over a ship instead of drilling straight through to its core.
   */
  aimModule: PlacedModule | null;
  aimUntil: number;
  /** How the design likes to fight (from its template): in close, at long range, or (default) mid range. */
  stance: Stance | null;
  /** Carriers: seconds to the next launch, and the mites out now. */
  launchIn: number;
  brood: Ship[];
}

export function makeAI(role: AIRole, home: Vec, stance: Stance | null = null): AIState {
  const roam = role === 'guard' ? 500 : role === 'miner' ? 1400 : role === 'sentinel' ? 450 : 1000;
  return {
    role,
    home: { ...home },
    wander: add(home, fromAngle(rng.range(0, Math.PI * 2), rng.range(100, roam))),
    roam,
    target: null,
    retarget: rng.range(0, 0.5),
    aggroRange: role === 'husk' || role === 'carrier' ? 1100 : role === 'miner' ? 500 : role === 'sentinel' ? 1000 : 900,
    fleeing: false,
    fleeChecked: false,
    mineTarget: null,
    mineTimer: 0,
    holdFor: null,
    holdWait: 0,
    holdUntil: 0,
    aimModule: null,
    aimUntil: 0,
    stance,
    launchIn: rng.range(2, 5),
    brood: [],
  };
}

function steer(ship: Ship, angle: number, thrust: number): void {
  const diff = wrapAngle(angle - ship.angle);
  ship.control.turn = clamp(diff * 3, -1, 1);
  ship.control.thrust = Math.abs(diff) < 0.8 ? thrust : thrust * 0.2;
}

function pickTarget(game: Game, ship: Ship, ai: AIState): Ship | null {
  // Retaliate against whoever shot us recently, friend or not.
  const atk = ship.lastAttacker;
  if (atk && !atk.dead && game.time - ship.lastAttackedAt < 8 && dist(atk.pos, ship.pos) < ai.aggroRange * 1.5) {
    return atk;
  }
  // Allied factions jump in to defend the player.
  if (game.rep.allied(ship.faction)) {
    const p = game.player;
    const pa = p.lastAttacker;
    if (!p.dead && pa && !pa.dead && pa.faction !== ship.faction && game.time - p.lastAttackedAt < 6 && dist(pa.pos, ship.pos) < ai.aggroRange * 1.5) {
      return pa;
    }
  }
  let best: Ship | null = null;
  let bd = ai.aggroRange;
  for (const o of game.ships) {
    if (o === ship || o.dead || !game.rep.hostile(ship.faction, o.faction)) continue;
    if (ai.role === 'sentinel' && dist(o.pos, ai.home) > LEASH) continue;
    const d = dist(o.pos, ship.pos);
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return best;
}

function engage(game: Game, ship: Ship, ai: AIState, target: Ship): void {
  const d = dist(ship.pos, target.pos);
  const range = ship.stats.weaponRange || 300;

  // Quest targets fight to the end: one that ran off would leave the player hunting for it.
  if (!ai.fleeChecked && ai.role === 'raider' && !ship.questTag && ship.hull < ship.stats.maxHull * 0.25) {
    ai.fleeChecked = true;
    ai.fleeing = rng.chance(0.4);
  }
  // A raider with its guns shot off runs for it (and then stays out of the fight: see updateAI).
  if (disarmed(ship)) ai.fleeing = true;
  if (ai.fleeing) {
    steer(ship, angleTo(target.pos, ship.pos), 1);
    if (d > ai.aggroRange * 1.4) {
      ai.target = null;
      ai.fleeing = false;
    }
    return;
  }

  const toTarget = angleTo(ship.pos, target.pos);
  if (ai.holdFor) {
    if (!ai.holdUntil) ai.holdUntil = game.time + ai.holdWait;
    const shotAt = !!ship.lastAttacker && game.time - ship.lastAttackedAt < 4;
    if (ai.holdFor.dead || game.time > ai.holdUntil || shotAt) {
      ai.holdFor = null;
    } else {
      const ring = range * 1.45;
      if (d > ring * 1.2) steer(ship, toTarget, 0.8);
      else if (d < ring * 0.85) steer(ship, toTarget + Math.PI * 0.75, 0.8);
      else steer(ship, toTarget + Math.PI * 0.5, 0.4);
      return;
    }
  }

  if (ai.stance === 'long') {
    // Hang back at the edge of reach and give ground to anything that closes in, but never faster than it can
    // follow: a ship that could kite forever would be no fight, so a pursuer that commits always catches up.
    const desired = range * 0.85;
    const yieldAt = clamp((target.stats.topSpeed * 0.8) / Math.max(1, ship.stats.topSpeed), 0.25, 1);
    if (d > desired) steer(ship, toTarget, 1);
    else if (d < range * 0.55) steer(ship, toTarget + Math.PI * 0.8, yieldAt);
    else steer(ship, toTarget + Math.PI * 0.5, Math.min(0.2, yieldAt)); // drift while it fires
  } else {
    const desired =
      ai.stance === 'close' ? shortRange(ship) * 0.5 : ai.stance === 'mid' ? mainRange(ship) * 0.65 : ai.role === 'husk' ? range * 0.35 : range * 0.65;
    if (d > desired) steer(ship, toTarget, 1);
    else if (d < desired * 0.6) steer(ship, toTarget + Math.PI * 0.65, 0.8); // break off and circle
    else steer(ship, toTarget + Math.PI * 0.5, 0.5); // strafe
  }

  if (d < range * 1.02) shoot(game, ship, ai, target, d);
}

/**
 * Fire at a target `d` away. Shots carry half the shooter's velocity (see spawnProjectile), which a gunner always
 * allows for. The target's motion is another matter: NPCs lead it by a random share of the right amount, so a
 * target that keeps moving is hard to hit and one that sits still is not. Beams and missiles take the target as
 * it is.
 */
function shoot(game: Game, ship: Ship, ai: AIState, target: Ship, d: number): void {
  const t = d / shotSpeed(ship);
  const lead = rng.range(BALANCE.npcLeadMin, BALANCE.npcLeadMax);
  const at = aimPoint(game, ai, target);
  fireWeapons(game, ship, add(at, scale(sub(scale(target.vel, lead), scale(ship.vel, 0.5)), t)), at);
}

// ------------------------------------------------------------------------------------------- the player's own

/** The hostile a fleet ship should fight: whoever is shooting the player or it, else the nearest within reach of the anchor. */
function escortTarget(game: Game, ship: Ship, anchor: Vec, reach: number): Ship | null {
  const recent = (s: Ship) => s.lastAttacker && !s.lastAttacker.dead && game.time - s.lastAttackedAt < 5 ? s.lastAttacker : null;
  for (const atk of [recent(ship), recent(game.player)]) {
    if (atk && atk.faction !== 'player' && dist(atk.pos, anchor) < reach * 1.4) return atk;
  }
  let best: Ship | null = null;
  let bd = Infinity;
  for (const o of game.ships) {
    if (o.dead || !game.rep.hostile('player', o.faction) || dist(o.pos, anchor) > reach) continue;
    const d = dist(o.pos, ship.pos);
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return best;
}

/** Fly to `goal` and settle there, keeping pace with `vel` (a leader's), and face `face` once there. */
function arrive(ship: Ship, goal: Vec, vel: Vec, face: number | null): void {
  const d = dist(ship.pos, goal);
  const pace = clamp(len(vel) / Math.max(1, ship.stats.topSpeed), 0, 1);
  if (d > 35) {
    const want = angleTo(ship.pos, add(goal, scale(vel, 0.5)));
    // Closing fast on a spot that's barely moving: coast so as not to overshoot it.
    const closing = len(ship.vel) > len(vel) + d * 1.2;
    steer(ship, want, closing ? 0 : clamp(d / 260 + pace, 0, 1));
  } else {
    const diff = wrapAngle((face ?? ship.angle) - ship.angle);
    ship.control.turn = clamp(diff * 3, -1, 1);
    ship.control.thrust = pace;
  }
}

/** A fleet ship: fights what threatens the player (or the spot it holds), otherwise keeps station on its anchor. */
function escort(game: Game, ship: Ship, ai: AIState, dt: number): void {
  const fleet = game.fleet;
  const anchor = fleet.anchor(game);
  const reach = fleet.order === 'engage' ? 1700 : 1100;
  if (ai.target && (ai.target.dead || ai.target.routed || dist(ai.target.pos, anchor) > reach * 1.6)) ai.target = null;
  ai.retarget -= dt;
  if (ai.retarget <= 0) {
    ai.retarget = rng.range(0.4, 0.8);
    // A ship with no working guns stays out of it until it's patched up.
    ai.target = ship.stats.dps > 0 && !game.player.dead ? escortTarget(game, ship, anchor, reach) : null;
  }
  if (ai.target) {
    engage(game, ship, ai, ai.target);
    return;
  }
  const p = game.player;
  if (fleet.order === 'follow' || fleet.order === 'engage') {
    arrive(ship, fleet.slot(game, ship), p.dead ? { x: 0, y: 0 } : p.vel, p.angle);
  } else {
    // Wait in a loose ring round the spot (a station's ring sits outside its hull).
    const i = Math.max(0, fleet.ships.indexOf(ship));
    const base = fleet.order === 'home' ? fleet.homeBase(game) : null;
    const r = 140 + ship.stats.radius + (base ? base.hulk.stats.radius : 0) + Math.floor(i / 6) * 90;
    arrive(ship, add(anchor, fromAngle(i * 1.05 + 0.4, r)), { x: 0, y: 0 }, null);
  }
}

/** A station's guns: they shoot the nearest hostile in reach. The station itself never moves. */
function station(game: Game, ship: Ship, ai: AIState, dt: number): void {
  const range = ship.stats.weaponRange;
  if (!range) return;
  if (ai.target && (ai.target.dead || dist(ai.target.pos, ship.pos) > range * 1.1)) ai.target = null;
  ai.retarget -= dt;
  if (ai.retarget <= 0) {
    ai.retarget = rng.range(0.3, 0.6);
    let bd = range * 1.05;
    ai.target = null;
    for (const o of game.ships) {
      if (o.dead || !game.rep.hostile('player', o.faction)) continue;
      const d = dist(o.pos, ship.pos);
      if (d < bd) {
        bd = d;
        ai.target = o;
      }
    }
  }
  if (ai.target) shoot(game, ship, ai, ai.target, dist(ai.target.pos, ship.pos));
}

/** The reach of the ship's shortest-ranged gun. */
function shortRange(ship: Ship): number {
  let r = Infinity;
  for (const m of ship.modules) {
    const w = defOf(m).weapon;
    if (w) r = Math.min(r, w.range);
  }
  return Number.isFinite(r) ? r : 300;
}

/** The reach of the guns doing most of the damage: ranges averaged, weighted by damage per second. */
function mainRange(ship: Ship): number {
  let sum = 0;
  let wsum = 0;
  for (const m of ship.modules) {
    const w = defOf(m).weapon;
    if (!w) continue;
    const k = weaponDps(w);
    sum += w.range * k;
    wsum += k;
  }
  return wsum ? sum / wsum : 300;
}

/** Where on the target to aim: a module picked at random, kept for a few seconds or until it's shot off. */
function aimPoint(game: Game, ai: AIState, target: Ship): Vec {
  if (!BALANCE.npcAimModules) return target.pos;
  if (!ai.aimModule || !target.modules.includes(ai.aimModule) || game.time > ai.aimUntil) {
    ai.aimModule = rng.pick(target.modules);
    ai.aimUntil = game.time + rng.range(1.5, 3);
  }
  return ai.aimModule ? target.moduleWorldPos(ai.aimModule) : target.pos;
}

/**
 * Each ship after the first waits for the one ahead of it to die before joining in, for at most `wait` seconds
 * more than the one ahead (see AIState.holdFor).
 */
export function staggerWingmen(ships: Ship[], wait: number): void {
  // Missile boats and other long-range ships come last: they hang back while the brawlers go in.
  const order = [...ships].sort((a, b) => Number(a.ai?.stance === 'long') - Number(b.ai?.stance === 'long'));
  for (let i = 1; i < order.length; i++) {
    const ai = order[i].ai!;
    ai.holdFor = order[i - 1];
    ai.holdWait = wait * i;
    ai.holdUntil = 0;
  }
}

/** The average projectile speed of the ship's guns (beams and missiles need no lead). */
function shotSpeed(ship: Ship): number {
  let sum = 0;
  let n = 0;
  for (const m of ship.modules) {
    const w = defOf(m).weapon;
    if (w && w.kind !== 'beam' && w.kind !== 'missile') {
      sum += w.speed;
      n++;
    }
  }
  return n ? sum / n : 900;
}

function wander(ship: Ship, ai: AIState, speed = 0.5): void {
  if (dist(ship.pos, ai.wander) < 120) {
    ai.wander = add(ai.home, fromAngle(rng.range(0, Math.PI * 2), rng.range(100, ai.roam)));
  }
  steer(ship, angleTo(ship.pos, ai.wander), speed);
}

function mine(game: Game, ship: Ship, ai: AIState, dt: number): void {
  ai.mineTimer -= dt;
  if (!ai.mineTarget || ai.mineTarget.dead || ai.mineTimer <= 0) {
    ai.mineTimer = rng.range(20, 40);
    const options = game.rocks.filter((r) => r.kind !== 'wreck' && dist(r.pos, ai.home) < ai.roam);
    ai.mineTarget = options.length ? rng.pick(options) : null;
  }
  const rock = ai.mineTarget;
  if (!rock) {
    wander(ship, ai);
    return;
  }
  const d = dist(ship.pos, rock.pos);
  const standoff = rock.radius + 90;
  if (d > standoff) {
    steer(ship, angleTo(ship.pos, rock.pos), d > standoff * 2 ? 0.7 : 0.3);
    return;
  }
  // Hold position and cut.
  steer(ship, angleTo(ship.pos, rock.pos), len(ship.vel) > 20 ? -0.4 : 0);
  const miner = ship.modules.find((m) => m.type === 'miner');
  if (miner) {
    const from = ship.moduleWorldPos(miner);
    const d = dist(from, rock.pos);
    const dir = fromAngle(angleTo(from, rock.pos), 1);
    // To the rock's real surface if it's known; NPC beams make sparks but don't cut (they don't take anything).
    const t = rockSurface(rock, from, dir, Math.max(0, d - rock.radius * 1.7), d) ?? Math.max(0, d - rock.radius * 0.8);
    const to = add(from, scale(dir, t));
    ship.beam = { from, to, color: '#ffcf7d', hot: true };
    if (inView(game, to)) beamContactFx(game, rock, to, dir, dt, false);
  }
}

/** A raider or sentinel (not a quest target) with every gun shot off: it's out of the fight. */
export function disarmed(ship: Ship): boolean {
  const role = ship.ai?.role;
  return (role === 'raider' || role === 'sentinel') && !ship.questTag && ship.stats.dps === 0;
}

/**
 * A brood ship in a fight lets out a mite every few seconds, from one of its holds (shoot those off and it
 * can't), up to a few at a time.
 */
function brood(game: Game, ship: Ship, ai: AIState, dt: number): void {
  ai.brood = ai.brood.filter((m) => !m.dead);
  ai.launchIn -= dt;
  if (ai.launchIn > 0 || ai.brood.length >= BROOD_MAX) return;
  const bays = ship.modules.filter((m) => m.type === 'cargo');
  if (!bays.length) return;
  ai.launchIn = BROOD_EVERY * rng.range(0.8, 1.2);
  const bay = rng.pick(bays);
  const mite = game.launchMite(ship, ship.moduleWorldPos(bay));
  if (mite) ai.brood.push(mite);
}

export function updateAI(game: Game, ship: Ship, dt: number): void {
  const ai = ship.ai;
  if (!ai) return;
  ship.control.thrust = 0;
  ship.control.turn = 0;
  if (ai.role === 'escort') return escort(game, ship, ai, dt);
  if (ai.role === 'station') return station(game, ship, ai, dt);
  if (ai.role === 'drone') return mine(game, ship, ai, dt);

  // Disarmed raiders run from the player and don't come back: once well clear they're gone.
  if (disarmed(ship)) {
    if (dist(ship.pos, game.player.pos) > 3000) ship.dead = true;
    ai.target = null;
    ai.fleeing = true;
    steer(ship, angleTo(game.player.pos, ship.pos), 1);
    return;
  }

  if (ai.target && (ai.target.dead || dist(ai.target.pos, ship.pos) > ai.aggroRange * 1.8)) ai.target = null;
  // Sentinels break off a chase that drags them away from what they guard.
  if (ai.role === 'sentinel' && ai.target && dist(ai.target.pos, ai.home) > LEASH) ai.target = null;
  ai.retarget -= dt;
  if (ai.retarget <= 0 && !ai.fleeing) {
    ai.retarget = rng.range(0.4, 0.8);
    ai.target = pickTarget(game, ship, ai);
    if (ai.role === 'sentinel' && ai.target?.isPlayer && !game.flags.metSentinels) {
      game.flags.metSentinels = true;
      audio.sfx('comm');
      game.msg("MOTH: Those aren't Reaver hulls. Cartographer make, still standing watch after all this time. They're not answering hails.", '#8fe3ff');
    }
  }

  if (ai.target) {
    engage(game, ship, ai, ai.target);
    if (ai.role === 'carrier') brood(game, ship, ai, dt);
  } else if (ai.role === 'miner') mine(game, ship, ai, dt);
  else wander(ship, ai, ai.role === 'guard' || ai.role === 'sentinel' ? 0.35 : 0.5);
}
