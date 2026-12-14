import { Vec, add, angleTo, clamp, dist, fromAngle, scale, sub, wrapAngle, len } from '../core/vec';
import { rng } from '../core/rng';
import { BALANCE } from './balance';
import { fireWeapons } from './combat';
import type { Game } from './game';
import type { Rock } from './entities';
import { beamContactFx, inView, rockSurface } from './mining';
import { MODULES } from './modules';
import type { PlacedModule, Ship } from './ship';

export type AIRole = 'raider' | 'miner' | 'guard' | 'husk';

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
}

export function makeAI(role: AIRole, home: Vec): AIState {
  const roam = role === 'guard' ? 500 : role === 'miner' ? 1400 : 1000;
  return {
    role,
    home: { ...home },
    wander: add(home, fromAngle(rng.range(0, Math.PI * 2), rng.range(100, roam))),
    roam,
    target: null,
    retarget: rng.range(0, 0.5),
    aggroRange: role === 'husk' ? 1100 : role === 'miner' ? 500 : 900,
    fleeing: false,
    fleeChecked: false,
    mineTarget: null,
    mineTimer: 0,
    holdFor: null,
    holdWait: 0,
    holdUntil: 0,
    aimModule: null,
    aimUntil: 0,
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

  const desired = ai.role === 'husk' ? range * 0.35 : range * 0.65;
  if (d > desired) steer(ship, toTarget, 1);
  else if (d < desired * 0.6) steer(ship, toTarget + Math.PI * 0.65, 0.8); // break off and circle
  else steer(ship, toTarget + Math.PI * 0.5, 0.5); // strafe

  if (d < range * 1.02) {
    // Shots carry half the shooter's velocity (see spawnProjectile), which a gunner always allows for. The
    // target's motion is another matter: NPCs lead it by a random share of the right amount, so a target that
    // keeps moving is hard to hit and one that sits still is not.
    const t = d / shotSpeed(ship);
    const lead = rng.range(BALANCE.npcLeadMin, BALANCE.npcLeadMax);
    fireWeapons(game, ship, add(aimPoint(game, ai, target), scale(sub(scale(target.vel, lead), scale(ship.vel, 0.5)), t)));
  }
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
  for (let i = 1; i < ships.length; i++) {
    const ai = ships[i].ai!;
    ai.holdFor = ships[i - 1];
    ai.holdWait = wait * i;
    ai.holdUntil = 0;
  }
}

/** The average projectile speed of the ship's weapons. */
function shotSpeed(ship: Ship): number {
  let sum = 0;
  let n = 0;
  for (const m of ship.modules) {
    const w = MODULES[m.type].weapon;
    if (w) {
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

/** A raider (not a quest target) with every gun shot off: it's out of the fight. */
export function disarmed(ship: Ship): boolean {
  return ship.ai?.role === 'raider' && !ship.questTag && ship.stats.dps === 0;
}

export function updateAI(game: Game, ship: Ship, dt: number): void {
  const ai = ship.ai;
  if (!ai) return;
  ship.control.thrust = 0;
  ship.control.turn = 0;

  // Disarmed raiders run from the player and don't come back: once well clear they're gone.
  if (disarmed(ship)) {
    if (dist(ship.pos, game.player.pos) > 3000) ship.dead = true;
    ai.target = null;
    ai.fleeing = true;
    steer(ship, angleTo(game.player.pos, ship.pos), 1);
    return;
  }

  if (ai.target && (ai.target.dead || dist(ai.target.pos, ship.pos) > ai.aggroRange * 1.8)) ai.target = null;
  ai.retarget -= dt;
  if (ai.retarget <= 0 && !ai.fleeing) {
    ai.retarget = rng.range(0.4, 0.8);
    ai.target = pickTarget(game, ship, ai);
  }

  if (ai.target) engage(game, ship, ai, ai.target);
  else if (ai.role === 'miner') mine(game, ship, ai, dt);
  else wander(ship, ai, ai.role === 'guard' ? 0.35 : 0.5);
}
