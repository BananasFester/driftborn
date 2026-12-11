import { dist } from '../core/vec';
import { SENSOR_RANGE, WORLD_RADIUS } from '../game/constants';
import { FACTIONS } from '../game/factions';
import type { Game } from '../game/game';

/** Whole-sector map. Ships only show up inside sensor range. */
export function drawMinimap(game: Game, canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const size = canvas.width;
  const k = size / (WORLD_RADIUS * 2.1);
  const c = size / 2;
  const P = (x: number, y: number) => [c + x * k, c + y * k] as const;

  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(8,12,20,0.85)';
  ctx.beginPath();
  ctx.arc(c, c, c - 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(94,224,255,0.25)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Sensor bubble
  const [px, py] = P(game.player.pos.x, game.player.pos.y);
  ctx.fillStyle = 'rgba(94,224,255,0.06)';
  ctx.beginPath();
  ctx.arc(px, py, SENSOR_RANGE * k, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(160,140,120,0.35)';
  for (const r of game.rocks) {
    const [x, y] = P(r.pos.x, r.pos.y);
    ctx.fillRect(x - 0.5, y - 0.5, 1.2, 1.2);
  }

  for (const poi of game.pois) {
    if (!poi.known) continue;
    const [x, y] = P(poi.pos.x, poi.pos.y);
    ctx.strokeStyle = poi.color;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(3, poi.radius * k), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  for (const st of game.stations) {
    const [x, y] = P(st.pos.x, st.pos.y);
    ctx.fillStyle = FACTIONS[st.faction].color;
    ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
  }

  for (const s of game.ships) {
    if (s.dead || s.isPlayer || dist(s.pos, game.player.pos) > SENSOR_RANGE) continue;
    const [x, y] = P(s.pos.x, s.pos.y);
    ctx.fillStyle = FACTIONS[s.faction].color;
    ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
  }

  const wp = game.quests.waypoint();
  if (wp) {
    const [x, y] = P(wp.x, wp.y);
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

  if (!game.player.dead) {
    ctx.save();
    ctx.translate(px, py);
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
