import { dist, type Vec } from '../core/vec';
import { SENSOR_RANGE } from '../game/constants';
import { FACTIONS } from '../game/factions';
import type { Game } from '../game/game';
import { DRIFT_EDGE, SITE_INFO } from '../game/universe';
import { RADAR_RANGE } from '../ui/minimap';
import { ratio } from './page';

/** Marked places this far away still get a pip on the rim, pointing the way. */
const RIM = 40000;
const TAU = Math.PI * 2;

/** The radar in the corner: what the live game's shows (ui/minimap.ts), drawn as sharp as the screen allows. */
export function drawRadar(game: Game, canvas: HTMLCanvasElement, size: number): void {
  const u = ratio(), px = Math.round(size * u);
  if (canvas.width !== px) canvas.width = canvas.height = px;
  const g = canvas.getContext('2d');
  if (!g) return;
  const c = size / 2, R = c - 1.5, k = R / RADAR_RANGE, me = game.player.pos, small = size < 150 ? 0.8 : 1;
  const X = (p: Vec): number => c + (p.x - me.x) * k, Y = (p: Vec): number => c + (p.y - me.y) * k;
  const inside = (p: Vec): boolean => dist(p, me) < RADAR_RANGE;
  const rim = (p: Vec, inset: number): [number, number] => {
    const a = Math.atan2(p.y - me.y, p.x - me.x);
    return [c + Math.cos(a) * (R - inset), c + Math.sin(a) * (R - inset)];
  };
  const ring = (x: number, y: number, r: number, color: string, alpha: number, line = 1): void => {
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = line;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.stroke();
    g.globalAlpha = 1;
  };
  const gem = (x: number, y: number, r: number): void => {
    g.beginPath();
    g.moveTo(x, y - r);
    g.lineTo(x + r, y);
    g.lineTo(x, y + r);
    g.lineTo(x - r, y);
    g.closePath();
  };

  g.setTransform(u, 0, 0, u, 0, 0);
  g.clearRect(0, 0, size, size);
  g.save();
  g.beginPath();
  g.arc(c, c, R, 0, TAU);
  const glass = g.createRadialGradient(c - R * 0.35, c - R * 0.4, 0, c, c, R);
  glass.addColorStop(0, 'rgba(22,34,50,0.82)');
  glass.addColorStop(1, 'rgba(5,9,16,0.86)');
  g.fillStyle = glass;
  g.fill();
  g.clip();
  g.fillStyle = 'rgba(94,224,255,0.055)';
  g.beginPath();
  g.arc(c, c, SENSOR_RANGE * k, 0, TAU);
  g.fill();
  ring(c, c, R / 3, '#5ee0ff', 0.1);
  ring(c, c, (R * 2) / 3, '#5ee0ff', 0.1);
  if (Math.abs(Math.hypot(me.x, me.y) - DRIFT_EDGE) < RADAR_RANGE * 1.2) {
    g.setLineDash([4, 5]);
    ring(X({ x: 0, y: 0 }), Y({ x: 0, y: 0 }), DRIFT_EDGE * k, '#8fe3ff', 0.28);
    g.setLineDash([]);
  }

  const dot = 1.5 * small;
  g.fillStyle = 'rgba(178,158,136,0.5)';
  for (const r of game.rocks) if (!r.exotic && inside(r.pos)) g.fillRect(X(r.pos) - dot / 2, Y(r.pos) - dot / 2, dot, dot);
  g.fillStyle = '#c48bff';
  for (const r of game.rocks) if (r.exotic && inside(r.pos)) g.fillRect(X(r.pos) - 1, Y(r.pos) - 1, 2, 2);
  for (const p of game.pois) if (p.known && dist(p.pos, me) < RADAR_RANGE + p.radius) ring(X(p.pos), Y(p.pos), Math.max(3, p.radius * k), p.color, 0.6);

  // Places: known ones by kind, signals as question marks; far ones on the rim.
  g.font = `700 ${Math.round(12 * small)}px Oxanium, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const { site, state } of game.explore.marked()) {
    const d = dist(site.pos, me);
    if (d > RIM) continue;
    const near = d < RADAR_RANGE, [x, y] = near ? [X(site.pos), Y(site.pos)] : rim(site.pos, 6);
    const color = state === 'known' ? SITE_INFO[site.kind].color : '#8fe3ff';
    if (state === 'known' && near && (site.kind === 'well' || site.kind === 'storm')) {
      ring(x, y, Math.max(3, site.radius * k), color, 1);
      continue;
    }
    g.globalAlpha = near ? 1 : 0.6;
    g.fillStyle = color;
    if (state === 'signal') g.fillText('?', x, y);
    else {
      g.beginPath();
      g.arc(x, y, near ? 2.5 : 2, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  for (const st of game.stations) {
    const haven = st.id === 'haven', near = inside(st.pos);
    if (!near && !haven) continue; // Haven always shows: the way home
    const [x, y] = near ? [X(st.pos), Y(st.pos)] : rim(st.pos, 6);
    g.fillStyle = FACTIONS[st.faction].color;
    gem(x, y, (near ? 5 : 4) * small);
    g.fill();
    if (near) ring(x, y, 7.5 * small, FACTIONS[st.faction].color, 0.45);
  }

  for (const s of game.ships) {
    if (s.dead || s.isPlayer || dist(s.pos, me) > SENSOR_RANGE) continue;
    const foe = game.rep.hostile('player', s.faction);
    g.fillStyle = FACTIONS[s.faction].color;
    g.beginPath();
    g.arc(X(s.pos), Y(s.pos), (foe ? 2.6 : 1.9) * small, 0, TAU);
    g.fill();
  }

  const wp = game.quests.waypoint();
  if (wp) {
    const [x, y] = inside(wp) ? [X(wp), Y(wp)] : rim(wp, 7);
    g.strokeStyle = '#ffd65a';
    g.lineWidth = 1.5;
    gem(x, y, (inside(wp) ? 9 : 5) * small);
    g.stroke();
  }
  g.restore();

  ring(c, c, R, '#5ee0ff', 0.38, 1.25);
  g.strokeStyle = 'rgba(140,230,255,0.75)';
  g.lineWidth = 1.5;
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4;
    g.beginPath();
    g.moveTo(c + Math.cos(a) * R, c + Math.sin(a) * R);
    g.lineTo(c + Math.cos(a) * (R - 5 * small), c + Math.sin(a) * (R - 5 * small));
    g.stroke();
  }
  if (game.player.dead) return;
  g.save();
  g.translate(c, c);
  g.rotate(game.player.angle);
  g.scale(small, small);
  g.fillStyle = '#7deaff';
  g.beginPath();
  g.moveTo(7.5, 0);
  g.lineTo(-5, -4.6);
  g.lineTo(-2.6, 0);
  g.lineTo(-5, 4.6);
  g.fill();
  g.restore();
}
