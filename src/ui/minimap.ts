import { Vec, dist, len } from '../core/vec';
import { SENSOR_RANGE } from '../game/constants';
import { FACTIONS } from '../game/factions';
import type { Game } from '../game/game';
import { DRIFT_EDGE, SITE_INFO } from '../game/universe';

/** World units from the player to the radar's rim. */
export const RADAR_RANGE = 5500;
/** Marked sites this far away still get a pip on the rim, pointing the way. */
const RIM_RANGE = 40000;

/**
 * The radar: a player-centred scope (space has no edge to fit on a map any more; the star map is the M panel).
 * Ships show inside sensor range. Sites, the quest waypoint and Haven sit on the rim when out of range, so
 * there's always a way home and a reason to go somewhere.
 */
export function drawMinimap(game: Game, canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const size = canvas.width;
  const c = size / 2;
  const R = c - 2;
  const k = R / RADAR_RANGE;
  const me = game.player.pos;
  const P = (p: Vec) => [c + (p.x - me.x) * k, c + (p.y - me.y) * k] as const;
  const inside = (p: Vec) => dist(p, me) < RADAR_RANGE;
  /** A point on the rim in the direction of `p`. */
  const rim = (p: Vec, inset = 6) => {
    const a = Math.atan2(p.y - me.y, p.x - me.x);
    return [c + Math.cos(a) * (R - inset), c + Math.sin(a) * (R - inset)] as const;
  };

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, R, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8,12,20,0.85)';
  ctx.fill();
  ctx.clip();

  // Range rings and the sensor bubble.
  ctx.strokeStyle = 'rgba(94,224,255,0.08)';
  ctx.lineWidth = 1;
  for (const f of [1 / 3, 2 / 3]) {
    ctx.beginPath();
    ctx.arc(c, c, R * f, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(94,224,255,0.05)';
  ctx.beginPath();
  ctx.arc(c, c, SENSOR_RANGE * k, 0, Math.PI * 2);
  ctx.fill();

  // The Drift's edge, where home space ends.
  const dc = P({ x: 0, y: 0 });
  if (Math.abs(len(me) - DRIFT_EDGE) < RADAR_RANGE * 1.2) {
    ctx.strokeStyle = 'rgba(143,227,255,0.18)';
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.arc(dc[0], dc[1], DRIFT_EDGE * k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.fillStyle = 'rgba(160,140,120,0.4)';
  for (const r of game.rocks) {
    if (!inside(r.pos)) continue;
    const [x, y] = P(r.pos);
    ctx.fillRect(x - 0.6, y - 0.6, r.exotic ? 2 : 1.3, r.exotic ? 2 : 1.3);
  }

  for (const poi of game.pois) {
    if (!poi.known || dist(poi.pos, me) > RADAR_RANGE + poi.radius) continue;
    const [x, y] = P(poi.pos);
    ctx.strokeStyle = poi.color;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(3, poi.radius * k), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Sites: known ones by kind, signals as question marks; far ones on the rim.
  ctx.font = `bold ${Math.round(size / 15)}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { site, state } of game.explore.marked()) {
    const d = dist(site.pos, me);
    if (d > RIM_RANGE) continue;
    const color = state === 'known' ? SITE_INFO[site.kind].color : '#8fe3ff';
    const near = d < RADAR_RANGE;
    const [x, y] = near ? P(site.pos) : rim(site.pos);
    ctx.globalAlpha = near ? 1 : 0.6;
    ctx.fillStyle = color;
    if (state === 'signal') ctx.fillText('?', x, y);
    else if (near && (site.kind === 'well' || site.kind === 'storm')) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(3, site.radius * k), 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, near ? 2.5 : 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  for (const st of game.stations) {
    if (!inside(st.pos)) continue;
    const [x, y] = P(st.pos);
    ctx.fillStyle = FACTIONS[st.faction].color;
    ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
  }
  // Haven, always: the way home.
  const haven = game.station('haven');
  if (haven && !inside(haven.pos)) {
    const [x, y] = rim(haven.pos, 5);
    ctx.fillStyle = FACTIONS.guild.color;
    ctx.fillRect(x - 3, y - 3, 6, 6);
  }

  for (const s of game.ships) {
    if (s.dead || s.isPlayer || dist(s.pos, me) > SENSOR_RANGE) continue;
    const [x, y] = P(s.pos);
    ctx.fillStyle = FACTIONS[s.faction].color;
    ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
  }

  const wp = game.quests.waypoint();
  if (wp) {
    const [x, y] = inside(wp) ? P(wp) : rim(wp, 7);
    ctx.strokeStyle = '#ffd65a';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x + 5, y);
    ctx.lineTo(x, y + 5);
    ctx.lineTo(x - 5, y);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(94,224,255,0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(c, c, R, 0, Math.PI * 2);
  ctx.stroke();

  if (!game.player.dead) {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(game.player.angle);
    ctx.fillStyle = '#5ee0ff';
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, -4);
    ctx.lineTo(-4, 4);
    ctx.fill();
    ctx.restore();
  }
}
