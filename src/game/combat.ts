import { Vec, add, angleTo, dist, dist2, dot, fromAngle, len, rayCircle, scale, sub, wrapAngle } from '../core/vec';
import { rng } from '../core/rng';
import { BALANCE } from './balance';
import { CORE_GUN, WeaponDef, coreGunActive, defOf } from './modules';
import type { Game } from './game';
import type { PlacedModule, Ship } from './ship';
import type { Projectile } from './entities';
import type { FactionId } from './types';
import { audio } from '../audio/audio';
import { burst, explosion, flash, smoke } from './fx';

/** A beam burns its damage in, in ticks this many seconds apart (each one a hit). */
const BEAM_TICK = 0.09;
/** Ships a prism's beam can jump to, from the ship it hits. */
const CHAIN_RANGE = 260;
/** Flak shrapnel that passes this close to a hostile missile destroys it. */
const FLAK_VS_MISSILE = 9;

export function spawnProjectile(
  game: Game,
  origin: Vec,
  angle: number,
  def: WeaponDef,
  faction: FactionId,
  owner: Ship | null,
  inheritVel: Vec,
  speedScale = 1,
): Projectile {
  const speed = def.speed * speedScale;
  const p: Projectile = {
    kind: def.kind === 'flak' ? 'pellet' : def.kind === 'rail' ? 'rail' : 'bolt',
    pos: { ...origin },
    vel: add(fromAngle(angle, speed), scale(inheritVel, 0.5)),
    life: def.range / speed,
    damage: def.damage,
    faction,
    owner,
    color: def.color,
    size: def.size,
    dead: false,
    pitch: def.pitch,
  };
  if (def.kind === 'rail') {
    p.pierce = def.pierce ?? 0;
    p.struck = new Set();
  }
  game.projectiles.push(p);
  return p;
}

/** Can fire from `owner` connect with `ship`? NPC fire only hits ships they're actually fighting; the player's hits anyone. */
function canHit(game: Game, owner: Ship | null, faction: FactionId, ship: Ship): boolean {
  if (ship.dead || ship === owner || ship.faction === faction) return false;
  if (owner?.isPlayer) return true;
  return game.rep.hostile(faction, ship.faction) || owner?.ai?.target === ship;
}

/**
 * Fire every ready weapon on the ship at a world point. Weapons are turrets: they aim independently. NPC
 * gunners fire less often and scatter more than the player (see BALANCE). `direct` is the target itself, for
 * weapons that need no lead (beams sweep after it, missiles home on it); `target` may be led ahead of it.
 */
export function fireWeapons(game: Game, ship: Ship, target: Vec, direct: Vec = target): void {
  ship.aim = target;
  ship.aimAt = game.time;
  ship.beamAim = direct;
  for (const m of ship.modules) {
    const def = defOf(m).weapon;
    if (def) fireModule(game, ship, m, def, def.kind === 'beam' || def.kind === 'missile' ? direct : target);
  }
  // Every gun shot off: MOTH fires the core's debris cutter.
  const core = ship.moduleAt(0, 0);
  if (core && coreGunActive(ship)) fireModule(game, ship, core, CORE_GUN, target);
}

function fireModule(game: Game, ship: Ship, m: PlacedModule, def: WeaponDef, target: Vec): void {
  if (m.cooldown > 0 || m.pulse) return;
  const npc = !ship.isPlayer;
  const origin = ship.moduleWorldPos(m);
  if (npc && dist(origin, target) > def.range * 1.05) return;
  const scatter = def.spread * (npc ? BALANCE.npcScatter : 1);
  const aim = angleTo(origin, target);
  const a = aim + rng.range(-scatter, scatter);
  const rate = def.pitch ?? 1;
  const vol = def === CORE_GUN ? 0.7 : 1;
  if (ship.isPlayer) audio.sfx(def.sound, { rate, vol });
  else audio.sfxAt(def.sound, origin, 0.6, rate);
  m.cooldown = (def.cooldown * rng.range(0.9, 1.1)) / (npc ? BALANCE.npcFireRate : 1);
  m.fired = m.cooldown;

  switch (def.kind ?? 'bolt') {
    case 'beam': {
      // NPCs open a little off target and sweep onto it (more slowly than the player's beams do).
      const err = npc ? rng.range(-BALANCE.npcBeamError, BALANCE.npcBeamError) : 0;
      m.pulse = { left: def.beam ?? 0.45, angle: aim + err, acc: 0, tick: BEAM_TICK };
      flash(game, add(origin, fromAngle(aim, 10)), def.color, 16, 0.1, ship.vel);
      return;
    }
    case 'missile': {
      const lock = missileLock(game, ship, target);
      const n = def.volley ?? 1;
      for (let i = 0; i < n; i++) {
        // A salvo fans out of the rack and curls round onto the target.
        const fan = n > 1 ? (i / (n - 1) - 0.5) * 2 * def.spread : rng.range(-def.spread, def.spread);
        const dir = a + fan;
        const p = spawnProjectile(game, add(origin, fromAngle(dir, 8)), dir, def, ship.faction, ship, ship.vel, 0.3);
        p.kind = 'missile';
        p.life = def.range / def.speed + 1.2;
        p.target = lock;
        p.turn = (def.turn ?? 2.5) * (npc ? BALANCE.npcMissileTurn : 1);
        p.accel = def.accel ?? 600;
        p.top = def.speed;
        p.splash = def.splash ?? 0;
        p.puff = rng.range(0, 0.03);
        p.size = def.size;
      }
      smoke(game, origin, 9, 0.6, ship.vel);
      flash(game, origin, def.color, 14, 0.1, ship.vel);
      return;
    }
    case 'flak': {
      // The cone is the gun's own; NPC gunners only point it less well.
      const centre = aim + (npc ? rng.range(-0.04, 0.04) * BALANCE.npcScatter : 0);
      const n = def.pellets ?? 6;
      for (let i = 0; i < n; i++) {
        const p = spawnProjectile(game, origin, centre + rng.range(-def.spread, def.spread), def, ship.faction, ship, ship.vel, rng.range(0.85, 1.15));
        p.life *= rng.range(0.75, 1.05);
      }
      break;
    }
    default:
      spawnProjectile(game, origin, a, def, ship.faction, ship, ship.vel);
  }
  const heavy = def.kind === 'rail' || def.damage >= 25;
  burst(game, add(origin, fromAngle(a, 6)), def.color, def.kind === 'flak' ? 6 : 2, def.kind === 'flak' ? 140 : 80, 0.12, 2, ship.vel);
  flash(game, add(origin, fromAngle(a, heavy ? 16 : 12)), def.color, def.size * 4 + (def.kind === 'flak' ? 12 : 6), 0.08, ship.vel);
  // A rail slug kicks the ship back.
  if (def.kind === 'rail') ship.vel = add(ship.vel, fromAngle(a + Math.PI, def.damage * 0.4));
}

/**
 * What a missile salvo homes on: for an NPC, the ship it's fighting; for the player, the hostile ship nearest
 * the aim point (within 320 units of it), or nothing (the missiles fly at the aim point and pick up whatever
 * hostile they pass near).
 */
function missileLock(game: Game, ship: Ship, aim: Vec): Ship | null {
  if (!ship.isPlayer) return ship.ai?.target ?? null;
  let best: Ship | null = null;
  let bd = 320 * 320;
  for (const s of game.ships) {
    if (s.dead || s === ship || !game.rep.hostile('player', s.faction)) continue;
    const d = dist2(s.pos, aim);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------ beams

/** Where a beam is sweeping towards: the player's aim, or the module an NPC is shooting at (no lead needed). */
function beamGoal(ship: Ship): Vec | null {
  if (ship.isPlayer) return ship.beamAim ?? ship.aim;
  const ai = ship.ai;
  const t = ai?.target;
  if (!t || t.dead) return ship.aim;
  return ai.aimModule && t.modules.includes(ai.aimModule) ? t.moduleWorldPos(ai.aimModule) : t.pos;
}

interface BeamHit {
  t: number;
  ship?: Ship;
  module?: PlacedModule;
  rock?: boolean;
}

/** The first thing along a beam: a ship's module, a rock or a station, and how far along. */
function traceBeam(game: Game, owner: Ship, origin: Vec, dir: Vec, range: number): BeamHit | null {
  let best: BeamHit | null = null;
  const end = (t: number) => add(origin, scale(dir, t));
  for (const s of game.ships) {
    if (!canHit(game, owner, owner.faction, s)) continue;
    const along = dot(sub(s.pos, origin), dir);
    const r = s.stats.radius + 4;
    if (along < -r || along > range + r) continue;
    const off = len(sub(sub(s.pos, origin), scale(dir, along)));
    if (off > r) continue;
    const t0 = Math.max(0, along - r);
    const t1 = Math.min(range, along + r);
    if (best && t0 > best.t) continue;
    const hit = s.moduleHit(end(t0), end(t1), 1);
    if (!hit) continue;
    const t = dot(sub(hit.at, origin), dir);
    if (!best || t < best.t) best = { t, ship: s, module: hit.module };
  }
  for (const rock of game.rocks) {
    const t = rayCircle(origin, dir, rock.pos, rock.radius * 0.85);
    if (t !== null && t <= range && (!best || t < best.t)) best = { t, rock: true };
  }
  for (const st of game.stations) {
    if (st.faction === owner.faction || st.hulk) continue;
    const t = rayCircle(origin, dir, st.pos, st.radius * 0.55);
    if (t !== null && t <= range && (!best || t < best.t)) best = { t, rock: true };
  }
  return best;
}

/** Advance every beam pulse: sweep it after its target, burn what it touches, and list it for drawing. */
export function updateBeams(game: Game, dt: number): void {
  game.beams = game.beams.filter((b) => b.life !== undefined && (b.life -= dt) > 0);
  for (const ship of game.ships) {
    if (ship.dead) continue;
    for (const m of ship.modules) {
      const pulse = m.pulse;
      if (!pulse) continue;
      const def = defOf(m).weapon!;
      pulse.left -= dt;
      if (pulse.left <= 0) {
        m.pulse = undefined;
        continue;
      }
      const origin = ship.moduleWorldPos(m);
      const goal = beamGoal(ship);
      if (goal) {
        const track = (def.track ?? 3) * (ship.isPlayer ? 1 : BALANCE.npcBeamTrack);
        const diff = wrapAngle(angleTo(origin, goal) - pulse.angle);
        pulse.angle += Math.max(-track * dt, Math.min(track * dt, diff));
      }
      const dir = fromAngle(pulse.angle);
      const hit = traceBeam(game, ship, origin, dir, def.range);
      const to = add(origin, scale(dir, hit ? hit.t : def.range));
      const total = def.beam ?? 0.45;
      const age = total - pulse.left;
      const alpha = Math.min(1, age / 0.05, pulse.left / 0.08);
      game.beams.push({ from: origin, to, color: def.color, width: def.size, hit: !!hit, alpha });
      m.turret = pulse.angle - ship.angle;

      pulse.acc += (def.damage / total) * dt;
      pulse.tick -= dt;
      if (hit?.ship && hit.module) {
        if (rng.chance(dt * 30)) burst(game, to, def.color, 1, 110, 0.25, 2, hit.ship.vel);
        if (pulse.tick <= 0) {
          const dmg = pulse.acc;
          const target = hit.ship;
          game.damageShip(target, dmg, ship, hit.module);
          if (def.chain) chain(game, ship, target, to, def, dmg * 0.5, alpha);
        }
      } else if (hit?.rock && rng.chance(dt * 20)) {
        burst(game, to, '#ffb27a', 1, 90, 0.3, 2);
      }
      if (pulse.tick <= 0) {
        pulse.tick += BEAM_TICK;
        pulse.acc = 0;
      }
    }
  }
}

/** A prism's beam jumps from the ship it hits to up to `def.chain` more hostile ships nearby, at half strength. */
function chain(game: Game, owner: Ship, first: Ship, from: Vec, def: WeaponDef, dmg: number, alpha: number): void {
  const hostile = (s: Ship) => (owner.isPlayer ? game.rep.hostile('player', s.faction) : game.rep.hostile(owner.faction, s.faction));
  const near = game.ships
    .filter((s) => s !== first && s !== owner && !s.dead && hostile(s) && dist2(s.pos, from) < CHAIN_RANGE * CHAIN_RANGE)
    .sort((a, b) => dist2(a.pos, from) - dist2(b.pos, from))
    .slice(0, def.chain);
  let at = from;
  for (const s of near) {
    const m = s.moduleNear(at);
    const to = s.moduleWorldPos(m);
    game.beams.push({ from: at, to, color: def.color, width: def.size * 0.6, hit: true, alpha: alpha * 0.85, life: 0.07 });
    game.damageShip(s, dmg, owner, m);
    burst(game, to, def.color, 3, 120, 0.25, 2, s.vel);
    at = to;
  }
}

// ------------------------------------------------------------------------------------------------ point defense

/** Point-defense turrets shoot at hostile missiles in range: each shot may knock one down. */
export function updatePointDefense(game: Game): void {
  let any = false;
  for (const p of game.projectiles) if (p.kind === 'missile' && !p.dead) any = true;
  if (!any) return;
  for (const ship of game.ships) {
    if (ship.dead) continue;
    for (const m of ship.modules) {
      const pd = defOf(m).pointDefense;
      if (!pd || m.cooldown > 0) continue;
      const origin = ship.moduleWorldPos(m);
      let best: Projectile | null = null;
      let bd = pd.range * pd.range;
      for (const p of game.projectiles) {
        if (p.kind !== 'missile' || p.dead || p.owner === ship || p.faction === ship.faction) continue;
        if (p.target !== ship && !game.rep.hostile(p.faction, ship.faction)) continue;
        const d = dist2(p.pos, origin);
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      if (!best) continue;
      m.cooldown = pd.cooldown * rng.range(0.85, 1.15);
      m.turret = angleTo(origin, best.pos) - ship.angle;
      const to = add(best.pos, fromAngle(rng.range(0, Math.PI * 2), rng.range(0, 6)));
      game.beams.push({ from: origin, to, color: '#ffe08a', width: 1.1, hit: false, alpha: 0.9, life: 0.06 });
      if (ship.isPlayer) audio.sfx('pointdef', { vol: 0.8 });
      else audio.sfxAt('pointdef', origin, 0.5);
      if (rng.chance(pd.chance)) killMissile(game, best);
    }
  }
}

function killMissile(game: Game, p: Projectile): void {
  p.dead = true;
  burst(game, p.pos, '#ffd08a', 6, 120, 0.3, 2, scale(p.vel, 0.3));
  flash(game, p.pos, '#ffb347', 18, 0.12, scale(p.vel, 0.3));
  smoke(game, p.pos, 8, 0.8, scale(p.vel, 0.2));
  audio.sfxAt('hit_rock', p.pos, 0.5);
}

// ------------------------------------------------------------------------------------------------ rounds

/** Missiles: home on the target (or pick one up), accelerate, puff smoke. */
function steerMissile(game: Game, p: Projectile, dt: number): void {
  let t = p.target;
  if (t && t.dead) t = p.target = null;
  if (!t) {
    // Seek: the nearest hostile ahead, within 300 units.
    let bd = 300 * 300;
    const fwd = p.vel;
    for (const s of game.ships) {
      if (!canHit(game, p.owner, p.faction, s)) continue;
      if (p.owner?.isPlayer && !game.rep.hostile('player', s.faction)) continue;
      const d = dist2(s.pos, p.pos);
      if (d < bd && dot(sub(s.pos, p.pos), fwd) > 0) {
        bd = d;
        t = s;
      }
    }
    p.target = t;
  }
  const speed = len(p.vel);
  let heading = Math.atan2(p.vel.y, p.vel.x);
  if (t) {
    const d = dist(t.pos, p.pos);
    const lead = add(t.pos, scale(t.vel, Math.min(1.2, d / Math.max(200, speed))));
    const diff = wrapAngle(angleTo(p.pos, lead) - heading);
    const turn = p.turn ?? 2.5;
    heading += Math.max(-turn * dt, Math.min(turn * dt, diff));
  }
  const v = Math.min(p.top ?? 500, speed + (p.accel ?? 600) * dt);
  p.vel = fromAngle(heading, v);
  p.puff = (p.puff ?? 0) - dt;
  if (p.puff <= 0) {
    p.puff = 0.035;
    smoke(game, sub(p.pos, scale(p.vel, 0.02)), 4.5, 0.7, scale(p.vel, 0.1));
  }
}

/**
 * A missile goes off: the module hit takes most of it, and the modules within the splash radius share the rest (all
 * of it, if the missile burst against a rock or a station). Splash spreads a missile's damage; it never adds to it.
 */
function detonate(game: Game, p: Projectile, at: Vec, ship: Ship | null, module: PlacedModule | null): void {
  p.dead = true;
  explosion(game, at, 0.45, ship ? scale(ship.vel, 0.6) : { x: 0, y: 0 });
  audio.sfxAt('explode_small', at, 0.55);
  const splash = p.splash ?? 0;
  const near: [Ship, PlacedModule][] = [];
  if (splash) {
    for (const s of game.ships) {
      if (!canHit(game, p.owner, p.faction, s)) continue;
      if (dist2(s.pos, at) > (s.stats.radius + splash) ** 2) continue;
      for (const m of s.parts) if (m !== module && dist2(s.moduleWorldPos(m), at) < splash * splash) near.push([s, m]);
    }
  }
  const direct = ship && module ? (near.length ? 0.6 : 1) : 0;
  if (ship && module) game.damageShip(ship, p.damage * direct, p.owner, module);
  const share = (p.damage * (1 - direct)) / Math.max(1, near.length);
  for (const [s, m] of near) if (s.holds(m)) game.damageShip(s, share, p.owner, m);
}

export function updateProjectiles(game: Game, dt: number): void {
  for (const p of game.projectiles) {
    if (p.dead) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.dead = true;
      if (p.kind === 'missile') killMissile(game, p);
      continue;
    }
    if (p.kind === 'missile') steerMissile(game, p, dt);
    const from = { ...p.pos };
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;

    for (const s of game.ships) {
      if (!canHit(game, p.owner, p.faction, s)) continue;
      const r = s.stats.radius + p.size + len(p.vel) * dt;
      if ((s.pos.x - p.pos.x) ** 2 + (s.pos.y - p.pos.y) ** 2 > r * r) continue;
      // The ship has moved this frame too: walk the round's path relative to it.
      const start = { x: from.x + s.vel.x * dt, y: from.y + s.vel.y * dt };
      if (p.kind === 'rail') {
        // A rail slug goes on through, losing some punch with every module.
        for (;;) {
          const hit = s.moduleHit(start, p.pos, p.size * 0.5, p.struck);
          if (!hit) break;
          p.struck!.add(hit.module);
          burst(game, hit.at, p.color, 6, 160, 0.25, 2.5, s.vel);
          flash(game, hit.at, p.color, p.size * 6 + 8, 0.15, s.vel);
          game.damageShip(s, p.damage, p.owner, hit.module);
          if (s.dead || (p.pierce ?? 0) <= 0) {
            p.dead = true;
            break;
          }
          p.pierce!--;
          p.damage *= 0.7;
        }
        if (p.dead) break;
        continue;
      }
      const hit = s.moduleHit(start, p.pos, p.size * 0.5);
      if (!hit) continue;
      if (p.kind === 'missile') {
        detonate(game, p, hit.at, s, hit.module);
        break;
      }
      p.dead = true;
      burst(game, hit.at, p.color, p.kind === 'pellet' ? 2 : 5, 120, 0.25, 2.5, s.vel);
      flash(game, hit.at, p.color, p.size * 5 + 8, 0.15, s.vel);
      game.damageShip(s, p.damage, p.owner, hit.module);
      break;
    }
    if (p.dead) continue;

    // Flak tears missiles apart.
    if (p.kind === 'pellet') {
      for (const q of game.projectiles) {
        if (q.kind !== 'missile' || q.dead || q.faction === p.faction) continue;
        if (dist2(q.pos, p.pos) < FLAK_VS_MISSILE * FLAK_VS_MISSILE) {
          killMissile(game, q);
          p.dead = true;
          break;
        }
      }
      if (p.dead) continue;
    }

    for (const rock of game.rocks) {
      const r = rock.radius * 0.85;
      if ((rock.pos.x - p.pos.x) ** 2 + (rock.pos.y - p.pos.y) ** 2 < r * r) {
        if (p.kind === 'missile') {
          detonate(game, p, p.pos, null, null);
          break;
        }
        p.dead = true;
        burst(game, p.pos, '#a89a8a', p.kind === 'pellet' ? 2 : 4, 70, 0.3, 2);
        if (p.kind !== 'pellet' || rng.chance(0.3)) audio.sfxAt('hit_rock', p.pos, 0.8);
        break;
      }
    }
    if (p.dead) continue;

    for (const st of game.stations) {
      if (st.faction === p.faction || st.hulk) continue;
      if (dist(st.pos, p.pos) < st.radius * 0.55) {
        if (p.kind === 'missile') {
          detonate(game, p, p.pos, null, null);
          break;
        }
        p.dead = true;
        burst(game, p.pos, '#9fb3c8', 4, 70, 0.3, 2);
        audio.sfxAt('hit_hull', p.pos, 0.4);
        break;
      }
    }
  }
}

/** Station point-defense: shoots the nearest hostile ship in range. */
export function updateStationGuns(game: Game, dt: number): void {
  for (const st of game.stations) {
    st.angle += dt * 0.08;
    if (!st.weapon) continue;
    st.cooldown -= dt;
    if (st.cooldown > 0) continue;
    let best: Ship | null = null;
    let bd = st.weapon.range;
    for (const s of game.ships) {
      if (s.dead || !game.rep.hostile(st.faction, s.faction)) continue;
      const d = dist(s.pos, st.pos);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (!best) continue;
    const lead = add(best.pos, scale(best.vel, bd / st.weapon.speed));
    const a = angleTo(st.pos, lead) + rng.range(-st.weapon.spread, st.weapon.spread);
    spawnProjectile(game, add(st.pos, fromAngle(a, st.radius * 0.5)), a, st.weapon, st.faction, null, { x: 0, y: 0 });
    audio.sfxAt(st.weapon.sound, st.pos, 0.55);
    st.cooldown = st.weapon.cooldown;
  }
}
