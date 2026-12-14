import { Vec, add, angleTo, dist, fromAngle, len, scale } from '../core/vec';
import { rng } from '../core/rng';
import { BALANCE } from './balance';
import { CORE_GUN, MODULES, WeaponDef, coreGunActive } from './modules';
import type { Game } from './game';
import type { PlacedModule, Ship } from './ship';
import type { FactionId } from './types';
import { audio } from '../audio/audio';
import { burst, flash } from './fx';

export function spawnProjectile(
  game: Game,
  origin: Vec,
  angle: number,
  def: WeaponDef,
  faction: FactionId,
  owner: Ship | null,
  inheritVel: Vec,
): void {
  game.projectiles.push({
    pos: { ...origin },
    vel: add(fromAngle(angle, def.speed), scale(inheritVel, 0.5)),
    life: def.range / def.speed,
    damage: def.damage,
    faction,
    owner,
    color: def.color,
    size: def.size,
    dead: false,
  });
}

/**
 * Fire every ready weapon on the ship at a world point. Weapons are turrets: they aim independently. NPC
 * gunners fire less often and scatter more than the player (see BALANCE).
 */
export function fireWeapons(game: Game, ship: Ship, target: Vec): void {
  ship.aim = target;
  ship.aimAt = game.time;
  for (const m of ship.modules) {
    const def = MODULES[m.type].weapon;
    if (def) fireModule(game, ship, m, def, target);
  }
  // Every gun shot off: MOTH fires the core's debris cutter.
  const core = ship.moduleAt(0, 0);
  if (core && coreGunActive(ship)) fireModule(game, ship, core, CORE_GUN, target);
}

function fireModule(game: Game, ship: Ship, m: PlacedModule, def: WeaponDef, target: Vec): void {
  if (m.cooldown > 0) return;
  const npc = !ship.isPlayer;
  const origin = ship.moduleWorldPos(m);
  if (npc && dist(origin, target) > def.range * 1.05) return;
  const scatter = def.spread * (npc ? BALANCE.npcScatter : 1);
  const a = angleTo(origin, target) + rng.range(-scatter, scatter);
  spawnProjectile(game, origin, a, def, ship.faction, ship, ship.vel);
  const sound = m.type === 'cannon' ? 'cannon' : 'blaster';
  const rate = def === CORE_GUN ? 1.35 : 1;
  if (ship.isPlayer) audio.sfx(sound, { rate, vol: rate > 1 ? 0.7 : 1 });
  else audio.sfxAt(sound, origin, 0.6);
  m.cooldown = (def.cooldown * rng.range(0.9, 1.1)) / (npc ? BALANCE.npcFireRate : 1);
  burst(game, add(origin, fromAngle(a, 6)), def.color, 2, 80, 0.12, 2, ship.vel);
  flash(game, add(origin, fromAngle(a, m.type === 'cannon' ? 16 : 12)), def.color, def.size * 4 + 6, 0.08, ship.vel);
}

export function updateProjectiles(game: Game, dt: number): void {
  for (const p of game.projectiles) {
    if (p.dead) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.dead = true;
      continue;
    }
    const from = { ...p.pos };
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;

    for (const s of game.ships) {
      if (s.dead || s === p.owner || s.faction === p.faction) continue;
      // NPC fire only connects with ships they're actually fighting; the player can shoot anyone.
      if (!p.owner?.isPlayer && !game.rep.hostile(p.faction, s.faction) && p.owner?.ai?.target !== s) continue;
      const r = s.stats.radius + p.size + len(p.vel) * dt;
      if ((s.pos.x - p.pos.x) ** 2 + (s.pos.y - p.pos.y) ** 2 > r * r) continue;
      // The ship has moved this frame too: walk the round's path relative to it.
      const hit = s.moduleHit({ x: from.x + s.vel.x * dt, y: from.y + s.vel.y * dt }, p.pos, p.size * 0.5);
      if (!hit) continue;
      p.dead = true;
      burst(game, hit.at, p.color, 5, 120, 0.25, 2.5, s.vel);
      flash(game, hit.at, p.color, p.size * 5 + 8, 0.15, s.vel);
      game.damageShip(s, p.damage, p.owner, hit.module);
      break;
    }
    if (p.dead) continue;

    for (const rock of game.rocks) {
      const r = rock.radius * 0.85;
      if ((rock.pos.x - p.pos.x) ** 2 + (rock.pos.y - p.pos.y) ** 2 < r * r) {
        p.dead = true;
        burst(game, p.pos, '#a89a8a', 4, 70, 0.3, 2);
        audio.sfxAt('hit_rock', p.pos, 0.8);
        break;
      }
    }
    if (p.dead) continue;

    for (const st of game.stations) {
      if (st.faction === p.faction) continue;
      if (dist(st.pos, p.pos) < st.radius * 0.55) {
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
    audio.sfxAt('blaster', st.pos, 0.55);
    st.cooldown = st.weapon.cooldown;
  }
}
