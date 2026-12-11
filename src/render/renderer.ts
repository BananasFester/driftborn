import { Rng } from '../core/rng';
import { dist } from '../core/vec';
import { SENSOR_RANGE, WORLD_RADIUS } from '../game/constants';
import { FACTIONS } from '../game/factions';
import type { Game } from '../game/game';
import { MODULES } from '../game/modules';
import { RESOURCE_INFO } from '../game/types';
import { drawModules, drawRock, drawStation } from './draw';

const TILE = 2048;
const starRng = new Rng(99);
const STAR_LAYERS = [0.05, 0.15, 0.35].map((parallax, i) => ({
  parallax,
  size: 0.6 + i * 0.5,
  alpha: 0.35 + i * 0.25,
  stars: Array.from({ length: 220 - i * 50 }, () => ({ x: starRng.next() * TILE, y: starRng.next() * TILE, tw: starRng.next() * 6 })),
}));
const NEBULAE = [
  { x: -3000, y: -2500, r: 2600, color: '80,40,140' },
  { x: 3500, y: 2500, r: 2200, color: '140,40,50' },
  { x: 500, y: 300, r: 1800, color: '30,90,130' },
  { x: -4000, y: 3500, r: 1600, color: '40,110,90' },
];

let titleDrift = 0;

function drawBackground(game: Game, dt: number): void {
  const { ctx, camera, dpr } = game;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#05070c';
  ctx.fillRect(0, 0, camera.w, camera.h);

  if (!game.started) {
    titleDrift += dt * 40;
    camera.pos.x = titleDrift;
    camera.pos.y = titleDrift * 0.3;
  }

  for (const n of NEBULAE) {
    const sx = (n.x - camera.pos.x) * 0.3 + camera.w / 2;
    const sy = (n.y - camera.pos.y) * 0.3 + camera.h / 2;
    const r = n.r * 0.3;
    if (sx + r < 0 || sx - r > camera.w || sy + r < 0 || sy - r > camera.h) continue;
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
    g.addColorStop(0, `rgba(${n.color},0.22)`);
    g.addColorStop(1, `rgba(${n.color},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
  }

  const t = performance.now() / 1000;
  for (const layer of STAR_LAYERS) {
    const ox = -camera.pos.x * layer.parallax;
    const oy = -camera.pos.y * layer.parallax;
    ctx.fillStyle = '#dfe8ff';
    for (const s of layer.stars) {
      let x = (((s.x + ox) % TILE) + TILE) % TILE;
      let y = (((s.y + oy) % TILE) + TILE) % TILE;
      ctx.globalAlpha = layer.alpha * (0.75 + 0.25 * Math.sin(t * 1.5 + s.tw));
      for (let tx = x; tx < camera.w; tx += TILE) {
        for (let ty = y; ty < camera.h; ty += TILE) ctx.fillRect(tx, ty, layer.size, layer.size);
      }
    }
  }
  ctx.globalAlpha = 1;
}

export function render(game: Game, dt: number): void {
  drawBackground(game, dt);
  if (!game.started) return;
  if (game.panel === 'build') {
    game.ui.build.render(game.ctx);
    return;
  }

  const { ctx, camera, dpr, player } = game;
  const time = game.time;
  const view = { x0: camera.toWorld({ x: 0, y: 0 }), x1: camera.toWorld({ x: camera.w, y: camera.h }) };
  const onScreen = (x: number, y: number, pad: number) =>
    x > view.x0.x - pad && x < view.x1.x + pad && y > view.x0.y - pad && y < view.x1.y + pad;

  camera.apply(ctx, dpr);

  // Sector edge
  ctx.strokeStyle = 'rgba(255,77,94,0.25)';
  ctx.lineWidth = 3 / camera.zoom;
  ctx.setLineDash([30, 30]);
  ctx.beginPath();
  ctx.arc(0, 0, WORLD_RADIUS, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Points of interest
  ctx.font = '600 16px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const poi of game.pois) {
    if (!poi.known || !onScreen(poi.pos.x, poi.pos.y, poi.radius)) continue;
    ctx.strokeStyle = poi.color;
    ctx.globalAlpha = 0.18;
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 16]);
    ctx.beginPath();
    ctx.arc(poi.pos.x, poi.pos.y, poi.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = poi.color;
    ctx.fillText(poi.name.toUpperCase(), poi.pos.x, poi.pos.y - poi.radius - 12);
    ctx.globalAlpha = 1;
  }

  for (const st of game.stations) {
    if (!onScreen(st.pos.x, st.pos.y, st.radius + 200)) continue;
    const color = FACTIONS[st.faction].color;
    drawStation(ctx, st, color, time);
    ctx.fillStyle = color;
    ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(st.name, st.pos.x, st.pos.y + st.radius + 30);
    ctx.font = '12px "Segoe UI", system-ui, sans-serif';
    ctx.globalAlpha = 0.7;
    ctx.fillText(`${FACTIONS[st.faction].name} · ${game.rep.standing(st.faction)}`, st.pos.x, st.pos.y + st.radius + 47);
    ctx.globalAlpha = 1;
  }

  for (const r of game.rocks) if (onScreen(r.pos.x, r.pos.y, r.radius)) drawRock(ctx, r);

  // Pickups
  for (const pk of game.pickups) {
    if (!onScreen(pk.pos.x, pk.pos.y, 20)) continue;
    const blink = pk.life < 10 && Math.sin(pk.life * 12) < 0;
    if (blink) continue;
    ctx.save();
    ctx.translate(pk.pos.x, pk.pos.y);
    ctx.rotate(time * 2 + pk.pos.x);
    if (pk.kind === 'blueprint') {
      ctx.fillStyle = '#d39bff';
      ctx.shadowColor = '#d39bff';
      ctx.shadowBlur = 14;
      ctx.fillRect(-6, -6, 12, 12);
    } else {
      const c = RESOURCE_INFO[pk.kind].color;
      ctx.fillStyle = c;
      ctx.shadowColor = c;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(0, -4);
      ctx.lineTo(-4, 0);
      ctx.lineTo(0, 4);
      ctx.fill();
    }
    ctx.restore();
  }

  // Ships
  for (const s of game.ships) {
    if (s.dead || !onScreen(s.pos.x, s.pos.y, s.stats.radius + 40)) continue;
    const color = FACTIONS[s.faction].color;
    ctx.save();
    ctx.translate(s.pos.x, s.pos.y);
    ctx.rotate(s.angle);
    drawModules(ctx, s.modules, color, {
      flash: s.hitFlash > 0.05,
      thrust: Math.max(0, s.control.thrust),
      time,
      tint: s.faction === 'rust' ? 'rgba(140,170,40,0.35)' : null,
    });
    ctx.restore();

    if (s.stats.maxShield > 0 && s.shield > 1) {
      ctx.strokeStyle = '#8fd8ff';
      ctx.globalAlpha = 0.1 + 0.5 * Math.min(1, s.hitFlash * 10) * (s.shield / s.stats.maxShield);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(s.pos.x, s.pos.y, s.stats.radius + 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (!s.isPlayer && dist(s.pos, player.pos) < 900) {
      const w = 40;
      const y = s.pos.y - s.stats.radius - 16;
      ctx.font = '11px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.fillText(s.name, s.pos.x, y - 6);
      ctx.globalAlpha = 1;
      if (s.hull < s.stats.maxHull) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(s.pos.x - w / 2, y, w, 4);
        ctx.fillStyle = color;
        ctx.fillRect(s.pos.x - w / 2, y, (w * s.hull) / s.stats.maxHull, 4);
      }
    }
  }

  ctx.globalCompositeOperation = 'lighter';
  // Beams
  for (const s of game.ships) {
    if (!s.beam) continue;
    const { from, to, color } = s.beam;
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 1.5 + Math.random();
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Projectiles
  for (const p of game.projectiles) {
    if (!onScreen(p.pos.x, p.pos.y, 30)) continue;
    ctx.strokeStyle = p.color;
    ctx.lineWidth = p.size;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(p.pos.x - p.vel.x * 0.02, p.pos.y - p.vel.y * 0.02);
    ctx.lineTo(p.pos.x, p.pos.y);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
  // Particles
  for (const pt of game.particles) {
    if (!onScreen(pt.pos.x, pt.pos.y, 10)) continue;
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    const s = pt.size * (0.5 + 0.5 * (pt.life / pt.maxLife));
    ctx.fillRect(pt.pos.x - s / 2, pt.pos.y - s / 2, s, s);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // Floating text
  ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
  for (const t of game.texts) {
    ctx.globalAlpha = Math.min(1, t.life / (t.maxLife * 0.5));
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, t.pos.x, t.pos.y);
  }
  ctx.globalAlpha = 1;

  drawScreenOverlay(game);
}

function drawScreenOverlay(game: Game): void {
  const { ctx, camera, dpr, player, input } = game;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Quest waypoint
  const wp = game.quests.waypoint();
  if (wp && !player.dead) {
    const s = camera.toScreen(wp);
    const margin = 50;
    const inside = s.x > margin && s.x < camera.w - margin && s.y > margin && s.y < camera.h - margin;
    const d = Math.round(dist(wp, player.pos));
    ctx.fillStyle = '#ffd65a';
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    if (inside) {
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - 10);
      ctx.lineTo(s.x + 7, s.y - 22);
      ctx.lineTo(s.x - 7, s.y - 22);
      ctx.fill();
    } else {
      const cx = camera.w / 2;
      const cy = camera.h / 2;
      const a = Math.atan2(s.y - cy, s.x - cx);
      const k = Math.min((cx - margin) / Math.abs(Math.cos(a) || 1e-6), (cy - margin) / Math.abs(Math.sin(a) || 1e-6));
      const ex = cx + Math.cos(a) * k;
      const ey = cy + Math.sin(a) * k;
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(14, 0);
      ctx.lineTo(-6, -9);
      ctx.lineTo(-6, 9);
      ctx.fill();
      ctx.restore();
      ctx.fillText(`${wp.label} · ${d}m`, ex - Math.cos(a) * 30, ey - Math.sin(a) * 26);
    }
  }

  // Off-screen hostile indicators within sensor range
  for (const s of game.ships) {
    if (s.dead || !game.rep.hostile('player', s.faction)) continue;
    const d = dist(s.pos, player.pos);
    if (d > SENSOR_RANGE * 0.5) continue;
    const p = camera.toScreen(s.pos);
    if (p.x > 0 && p.x < camera.w && p.y > 0 && p.y < camera.h) continue;
    const cx = camera.w / 2;
    const cy = camera.h / 2;
    const a = Math.atan2(p.y - cy, p.x - cx);
    const k = Math.min((cx - 20) / Math.abs(Math.cos(a) || 1e-6), (cy - 20) / Math.abs(Math.sin(a) || 1e-6));
    ctx.fillStyle = FACTIONS[s.faction].color;
    ctx.globalAlpha = 0.8;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * k, cy + Math.sin(a) * k, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  // Crosshair
  if (game.panel === 'none' && !player.dead) {
    const hasWeapon = player.modules.some((m) => MODULES[m.type].weapon);
    ctx.strokeStyle = hasWeapon ? 'rgba(255,138,107,0.9)' : 'rgba(125,255,178,0.9)';
    ctx.lineWidth = 1.5;
    const { x, y } = input.mouse;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.moveTo(x - 15, y);
    ctx.lineTo(x - 5, y);
    ctx.moveTo(x + 5, y);
    ctx.lineTo(x + 15, y);
    ctx.moveTo(x, y - 15);
    ctx.lineTo(x, y - 5);
    ctx.moveTo(x, y + 5);
    ctx.lineTo(x, y + 15);
    ctx.stroke();
  }
}
