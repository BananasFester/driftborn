import { dist, rotate, sub } from '../core/vec';
import { SENSOR_RANGE } from '../game/constants';
import { SCAN_RANGE } from '../game/explore';
import { DRIFT_EDGE, SITE_INFO, skyAt } from '../game/universe';
import { drawBolt, drawSite } from './siteArt';
import { FACTIONS } from '../game/factions';
import type { Game } from '../game/game';
import { isWeapon, rarityColor } from '../game/modules';
import type { Particle, Pickup } from '../game/entities';
import type { Ship } from '../game/ship';
import { RESOURCE_INFO } from '../game/types';
import { drawGlow, dustSprite, smokeSprite } from './glow';
import { pieceCanvas } from './pieces';
import { artFrame, drawRockArt, prefetchRocks } from './rockArt';
import { drawShipArt } from './shipArt';
import { drawMotes, drawSpace, drawVignette } from './spaceArt';
import { drawStationArt } from './stationArt';
import { device } from '../ui/controls';

let titleDrift = 0;

function drawBackground(game: Game, dt: number): void {
  const { ctx, camera, dpr } = game;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!game.started) {
    titleDrift += dt * 40;
    camera.pos.x = titleDrift - 2600;
    camera.pos.y = titleDrift * 0.3 - 1800;
  }
  drawSpace(ctx, camera, performance.now() / 1000, game.started ? skyAt(camera.pos) : null);
}

export function render(game: Game, dt: number): void {
  artFrame();
  drawBackground(game, dt);
  if (!game.started) {
    drawVignette(game.ctx, game.camera.w, game.camera.h);
    return;
  }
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
  ctx.imageSmoothingQuality = 'high';

  // The Drift's edge: home space ends, the Deep begins. A faint line, not a wall.
  if (Math.abs(Math.hypot(camera.pos.x, camera.pos.y) - DRIFT_EDGE) < Math.hypot(camera.w, camera.h) / camera.zoom) {
    ctx.strokeStyle = 'rgba(143,227,255,0.12)';
    ctx.lineWidth = 2 / camera.zoom;
    ctx.setLineDash([40, 40]);
    ctx.beginPath();
    ctx.arc(0, 0, DRIFT_EDGE, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Anomalies and beacons in the streamed-in chunks.
  for (const site of game.explore.active) {
    if (onScreen(site.pos.x, site.pos.y, site.radius)) drawSite(ctx, site, game.explore.state(site.id), time);
  }

  // Points of interest
  ctx.font = '600 16px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const poi of game.pois) {
    if (!poi.known || !onScreen(poi.pos.x, poi.pos.y, poi.radius)) continue;
    ctx.strokeStyle = poi.color;
    ctx.globalAlpha = 0.14;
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
    if (!onScreen(st.pos.x, st.pos.y, st.radius * 1.5 + 200)) continue;
    const color = FACTIONS[st.faction].color;
    // A station of the player's is drawn as the ship it's built as (with the other ships); only its label here.
    if (!st.hulk) drawStationArt(ctx, st, color, time);
    if (game.cinematic) continue;
    const below = st.hulk ? st.hulk.stats.radius + 22 : st.radius * 1.5 + 18;
    ctx.fillStyle = color;
    ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(st.name, st.pos.x, st.pos.y + below);
    ctx.font = '12px "Segoe UI", system-ui, sans-serif';
    ctx.globalAlpha = 0.7;
    ctx.fillText(st.hulk ? 'Your station' : `${FACTIONS[st.faction].name} · ${game.rep.standing(st.faction)}`, st.pos.x, st.pos.y + below + 17);
    ctx.globalAlpha = 1;
    const h = st.hulk;
    if (h && h.hull < h.stats.maxHull) {
      const w = 80;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(st.pos.x - w / 2 - 1, st.pos.y + below + 25, w + 2, 6);
      ctx.fillStyle = color;
      ctx.fillRect(st.pos.x - w / 2, st.pos.y + below + 26, (w * h.hull) / h.stats.maxHull, 4);
    }
  }

  for (const r of game.rocks) if (onScreen(r.pos.x, r.pos.y, r.radius * 1.4)) drawRockArt(ctx, r, time);
  prefetchRocks(game.rocks, view.x0.x, view.x0.y, view.x1.x, view.x1.y, 500);

  // Smoke, dust and tumbling debris sit under the ships.
  for (const pt of game.particles) {
    if (underShips(pt) && onScreen(pt.pos.x, pt.pos.y, 60)) drawParticle(ctx, pt);
  }

  for (const pk of game.pickups) if (onScreen(pk.pos.x, pk.pos.y, 20)) drawPickup(ctx, pk, time);

  // Ships
  for (const s of game.ships) {
    if (s.dead || !onScreen(s.pos.x, s.pos.y, s.stats.radius + 60)) continue;
    drawShip(ctx, game, s);
  }
  for (const s of game.ships) {
    if (game.cinematic) break;
    if (s.dead || s.isPlayer || s.anchored || (s.drone && s.faction === 'player') || dist(s.pos, player.pos) > 900 || !onScreen(s.pos.x, s.pos.y, s.stats.radius + 60)) continue;
    const color = FACTIONS[s.faction].color;
    const w = 44;
    const y = s.pos.y - s.stats.radius - 18;
    ctx.font = '11px "Segoe UI", system-ui, sans-serif';
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.85;
    ctx.fillText(s.name, s.pos.x, y - 6);
    ctx.globalAlpha = 1;
    if (s.hull < s.stats.maxHull) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(s.pos.x - w / 2 - 1, y - 1, w + 2, 6);
      ctx.fillStyle = color;
      ctx.fillRect(s.pos.x - w / 2, y, (w * s.hull) / s.stats.maxHull, 4);
    }
  }

  // Touch aim-assist lock.
  const lock = game.touch.lock;
  if (lock) {
    const r = lock.radius + 12;
    const pulse = 1 + Math.sin(time * 10) * 0.06;
    ctx.save();
    ctx.translate(lock.pos.x, lock.pos.y);
    ctx.scale(pulse, pulse);
    ctx.strokeStyle = 'rgba(255,138,107,0.9)';
    ctx.lineWidth = 2 / camera.zoom;
    const c = r * 0.35;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.beginPath();
      ctx.moveTo(sx * r, sy * (r - c));
      ctx.lineTo(sx * r, sy * r);
      ctx.lineTo(sx * (r - c), sy * r);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Missile bodies (their flames are drawn with the other light, below).
  for (const p of game.projectiles) {
    if (p.kind !== 'missile' || !onScreen(p.pos.x, p.pos.y, 30)) continue;
    const a = Math.atan2(p.vel.y, p.vel.x);
    const k = p.size / 3;
    ctx.save();
    ctx.translate(p.pos.x, p.pos.y);
    ctx.rotate(a);
    ctx.scale(k, k);
    ctx.fillStyle = '#1a1c20';
    ctx.fillRect(-5.2, -1.6, 8.4, 3.2);
    ctx.fillStyle = '#8a9098';
    ctx.fillRect(-5, -1.3, 8, 1.1);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.moveTo(3.2, -1.5);
    ctx.lineTo(6, 0);
    ctx.lineTo(3.2, 1.5);
    ctx.fill();
    ctx.fillStyle = '#2a2d33';
    ctx.fillRect(-5.6, -2.6, 1.8, 5.2);
    ctx.restore();
  }

  ctx.globalCompositeOperation = 'lighter';
  // Weapon beams: laser pulses, a prism's jumps, point-defense tracers.
  ctx.lineCap = 'round';
  for (const b of game.beams) {
    const jitter = 0.85 + Math.random() * 0.3;
    for (const [lw, a, c] of [[b.width * 3.2 * jitter, 0.14, b.color], [b.width * 1.4, 0.45, b.color], [b.width * 0.5, 0.95, '#ffffff']] as [number, number, string][]) {
      ctx.strokeStyle = c;
      ctx.globalAlpha = a * b.alpha;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(b.from.x, b.from.y);
      ctx.lineTo(b.to.x, b.to.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (b.width < 2) continue;
    drawGlow(ctx, b.color, b.from.x, b.from.y, b.width * 3.5, 0.8 * b.alpha, 0.7);
    if (b.hit) {
      drawGlow(ctx, b.color, b.to.x, b.to.y, b.width * 6 * jitter, 0.9 * b.alpha, 0.7);
      drawGlow(ctx, '#ffffff', b.to.x, b.to.y, b.width * 1.6 * jitter, b.alpha, 0.9);
    }
  }
  ctx.lineCap = 'butt';
  // Mining beams
  for (const s of game.ships) {
    if (!s.beam) continue;
    const { from, to, color } = s.beam;
    const jitter = 0.8 + Math.random() * 0.4;
    ctx.lineCap = 'round';
    for (const [lw, a, c] of [[10 * jitter, 0.12, color], [4.5, 0.4, color], [1.6, 0.95, '#ffffff']] as [number, number, string][]) {
      ctx.strokeStyle = c;
      ctx.globalAlpha = a;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
    drawGlow(ctx, color, from.x, from.y, 12, 0.8, 0.7);
    drawGlow(ctx, color, to.x, to.y, 18 * jitter, 0.9, 0.7);
    if (s.beam.hot) {
      // Molten rock where it cuts.
      drawGlow(ctx, '#ff8a3a', to.x, to.y, 9 + 6 * jitter, 0.85, 0.75);
      drawGlow(ctx, '#fff2d0', to.x, to.y, 3.5 + 2 * jitter, 1, 0.9);
    }
  }
  // Projectiles
  for (const p of game.projectiles) {
    if (!onScreen(p.pos.x, p.pos.y, p.kind === 'rail' ? 200 : 40)) continue;
    if (p.kind === 'missile') {
      // Exhaust flame behind the body.
      const back = Math.atan2(p.vel.y, p.vel.x) + Math.PI;
      const fx = p.pos.x + Math.cos(back) * 5.5 * (p.size / 3);
      const fy = p.pos.y + Math.sin(back) * 5.5 * (p.size / 3);
      drawGlow(ctx, '#ffb347', fx, fy, 7 + Math.random() * 3, 0.9, 0.7);
      drawGlow(ctx, '#fff2d0', fx, fy, 2.5, 1, 0.9);
      continue;
    }
    const tail = p.kind === 'rail' ? 0.07 : p.kind === 'pellet' ? 0.02 : 0.035;
    const tx = p.pos.x - p.vel.x * tail;
    const ty = p.pos.y - p.vel.y * tail;
    const lg = ctx.createLinearGradient(tx, ty, p.pos.x, p.pos.y);
    lg.addColorStop(0, 'rgba(0,0,0,0)');
    lg.addColorStop(1, p.color);
    ctx.strokeStyle = lg;
    ctx.lineCap = 'round';
    ctx.lineWidth = p.size * 1.6;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(p.pos.x, p.pos.y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = p.size * 0.5;
    ctx.beginPath();
    ctx.moveTo(p.pos.x - p.vel.x * tail * 0.4, p.pos.y - p.vel.y * tail * 0.4);
    ctx.lineTo(p.pos.x, p.pos.y);
    ctx.stroke();
    drawGlow(ctx, p.color, p.pos.x, p.pos.y, p.size * (p.kind === 'pellet' ? 2.5 : 4.5), p.kind === 'pellet' ? 0.6 : 0.9, 0.6);
  }
  ctx.lineCap = 'butt';
  for (const b of game.explore.bolts) drawBolt(ctx, b);
  // Additive particles
  for (const pt of game.particles) {
    if (!onScreen(pt.pos.x, pt.pos.y, 60)) continue;
    if (pt.kind === 'piece') {
      // A freshly cut chip still glows from the laser.
      const age = pt.maxLife - pt.life;
      if (age < 0.6 && pt.piece) drawGlow(ctx, '#ff8a3a', pt.pos.x, pt.pos.y, Math.max(pt.piece.w, pt.piece.h) * 0.45, (1 - age / 0.6) * 0.5, 0.6);
      continue;
    }
    if (!underShips(pt)) drawParticle(ctx, pt);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // Names of the sites found so far.
  ctx.font = '600 15px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  for (const site of game.cinematic ? [] : game.explore.active) {
    if (game.explore.state(site.id) !== 'known' || site.kind === 'outpost') continue;
    if (!onScreen(site.pos.x, site.pos.y, site.radius)) continue;
    const y = site.pos.y - (site.kind === 'storm' || site.kind === 'well' ? site.radius * 0.6 : 160);
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = SITE_INFO[site.kind].color;
    ctx.fillText(site.name.toUpperCase(), site.pos.x, y);
  }
  ctx.globalAlpha = 1;

  // Floating text
  ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
  for (const t of game.cinematic ? [] : game.texts) {
    ctx.globalAlpha = Math.min(1, t.life / (t.maxLife * 0.5));
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillText(t.text, t.pos.x + 1, t.pos.y + 1);
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, t.pos.x, t.pos.y);
  }
  ctx.globalAlpha = 1;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawMotes(ctx, camera);
  drawVignette(ctx, camera.w, camera.h);
  if (!game.cinematic) drawScreenOverlay(game);
}

function drawShip(ctx: CanvasRenderingContext2D, game: Game, s: Ship): void {
  ctx.save();
  ctx.translate(s.pos.x, s.pos.y);
  ctx.rotate(s.angle);
  const aim = s.aim && game.time - s.aimAt < 1.5 ? rotate(sub(s.aim, s.pos), -s.angle) : null;
  drawShipArt(ctx, s.design, s.faction, {
    time: game.time,
    thrust: Math.max(0, s.control.thrust),
    aim,
    modules: s.parts,
    flash: s.hitFlash,
    damage: 1 - s.hull / Math.max(1, s.stats.maxHull),
  });
  ctx.restore();

  // Shield bubble flares when hit.
  if (s.stats.maxShield > 0 && s.shield > 1) {
    const k = s.shield / s.stats.maxShield;
    const hit = Math.min(1, s.hitFlash * 10);
    const r = s.stats.radius + 8;
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(s.pos.x, s.pos.y, r * 0.6, s.pos.x, s.pos.y, r);
    g.addColorStop(0, 'rgba(143,216,255,0)');
    g.addColorStop(0.85, `rgba(143,216,255,${(0.05 + hit * 0.35) * k})`);
    g.addColorStop(1, 'rgba(143,216,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(s.pos.x, s.pos.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(190,235,255,${(0.08 + hit * 0.5) * k})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(s.pos.x, s.pos.y, r * 0.93, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalCompositeOperation = prev;
  }
}

/** Particles drawn with normal blending beneath the ships (the rest are additive, on top). */
function underShips(pt: Particle): boolean {
  return pt.kind === 'smoke' || pt.kind === 'debris' || pt.kind === 'dust' || pt.kind === 'piece';
}

function drawParticle(ctx: CanvasRenderingContext2D, pt: Particle): void {
  const f = Math.max(0, pt.life / pt.maxLife);
  switch (pt.kind ?? 'spark') {
    case 'spark': {
      ctx.globalAlpha = f;
      ctx.strokeStyle = pt.color;
      ctx.lineWidth = pt.size * 0.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pt.pos.x - pt.vel.x * 0.03, pt.pos.y - pt.vel.y * 0.03);
      ctx.lineTo(pt.pos.x, pt.pos.y);
      ctx.stroke();
      ctx.lineCap = 'butt';
      break;
    }
    case 'flash':
      ctx.globalAlpha = 1;
      drawGlow(ctx, pt.color, pt.pos.x, pt.pos.y, pt.size * (0.7 + 0.5 * (1 - f)), f, 0.6);
      break;
    case 'ring': {
      const r = pt.size * (1 - f * f) + 2;
      ctx.globalAlpha = f * 0.7;
      ctx.strokeStyle = pt.color;
      ctx.lineWidth = 1 + f * 4;
      ctx.beginPath();
      ctx.arc(pt.pos.x, pt.pos.y, r, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'ember':
      ctx.globalAlpha = 1;
      drawGlow(ctx, pt.color, pt.pos.x, pt.pos.y, pt.size * 3, f * (0.6 + 0.4 * Math.sin(pt.life * 30)), 0.8);
      break;
    case 'smoke': {
      const r = pt.size * (1.7 - 0.9 * f);
      ctx.globalAlpha = f * 0.75;
      ctx.drawImage(smokeSprite(), pt.pos.x - r, pt.pos.y - r, r * 2, r * 2);
      break;
    }
    case 'dust': {
      const r = pt.size * (1.9 - 1.0 * f);
      ctx.globalAlpha = f * 0.6;
      ctx.drawImage(dustSprite(pt.color), pt.pos.x - r, pt.pos.y - r, r * 2, r * 2);
      break;
    }
    case 'piece': {
      const ref = pt.piece;
      const img = ref && pieceCanvas(ref);
      if (!ref || !img) break;
      ctx.globalAlpha = Math.min(1, f * 3);
      ctx.save();
      ctx.translate(pt.pos.x, pt.pos.y);
      ctx.rotate(pt.rot ?? 0);
      ctx.drawImage(img, 0, 0, ref.pw, ref.ph, -ref.w / 2, -ref.h / 2, ref.w, ref.h);
      ctx.restore();
      break;
    }
    case 'nugget': {
      // Mined resource streaking into the hold.
      ctx.globalAlpha = 1;
      const a = Math.min(1, f * 5);
      drawGlow(ctx, pt.color, pt.pos.x, pt.pos.y, pt.size * 3.4, a * 0.9, 0.8);
      ctx.globalAlpha = a;
      ctx.strokeStyle = pt.color;
      ctx.lineWidth = pt.size * 0.9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pt.pos.x - pt.vel.x * 0.025, pt.pos.y - pt.vel.y * 0.025);
      ctx.lineTo(pt.pos.x, pt.pos.y);
      ctx.stroke();
      ctx.lineCap = 'butt';
      break;
    }
    case 'debris': {
      ctx.globalAlpha = Math.min(1, f * 3);
      ctx.save();
      ctx.translate(pt.pos.x, pt.pos.y);
      ctx.rotate(pt.rot ?? 0);
      ctx.fillStyle = pt.color;
      ctx.fillRect(-pt.size, -pt.size * 0.6, pt.size * 2, pt.size * 1.2);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(-pt.size, -pt.size * 0.6, pt.size * 2, pt.size * 0.3);
      if (f > 0.5) {
        ctx.fillStyle = `rgba(255,140,60,${(f - 0.5) * 1.6})`;
        ctx.fillRect(pt.size * 0.6, -pt.size * 0.6, pt.size * 0.4, pt.size * 1.2);
      }
      ctx.restore();
      break;
    }
  }
  ctx.globalAlpha = 1;
}

function drawPickup(ctx: CanvasRenderingContext2D, pk: Pickup, time: number): void {
  const blink = pk.life < 10 && Math.sin(pk.life * 12) < 0;
  if (blink) return;
  const color = pk.kind === 'blueprint' ? (pk.blueprint ? rarityColor(pk.blueprint) : '#d39bff') : RESOURCE_INFO[pk.kind].color;
  const bob = Math.sin(time * 3 + pk.pos.x) * 0.15 + 1;
  const prev = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = 'lighter';
  drawGlow(ctx, color, pk.pos.x, pk.pos.y, (pk.kind === 'blueprint' ? 22 : 12) * bob, 0.55, 0.3);
  ctx.globalCompositeOperation = prev;
  ctx.save();
  ctx.translate(pk.pos.x, pk.pos.y);
  ctx.rotate(time * 1.5 + pk.pos.x * 0.01);
  ctx.lineWidth = 0.6;
  ctx.strokeStyle = 'rgba(0,0,0,0.8)';
  switch (pk.kind) {
    case 'blueprint': {
      ctx.fillStyle = 'rgba(18,16,30,0.88)';
      ctx.fillRect(-6, -6, 12, 12);
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.8;
      ctx.strokeRect(-6, -6, 12, 12);
      ctx.globalAlpha = 0.7;
      for (let i = -3; i <= 3; i += 3) {
        ctx.beginPath();
        ctx.moveTo(-4.5, i);
        ctx.lineTo(4.5, i);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    case 'scrap':
      ctx.fillStyle = '#8a929c';
      ctx.beginPath();
      ctx.moveTo(-4, -2);
      ctx.lineTo(1, -4);
      ctx.lineTo(4.5, 0);
      ctx.lineTo(2, 3.5);
      ctx.lineTo(-3.5, 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(-2.5, -2, 4, 0.8);
      break;
    case 'ore':
      ctx.fillStyle = '#c98236';
      ctx.beginPath();
      ctx.moveTo(-4, 0);
      ctx.lineTo(-1, -4);
      ctx.lineTo(3.5, -2);
      ctx.lineTo(3, 3);
      ctx.lineTo(-1.5, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd08a';
      ctx.beginPath();
      ctx.moveTo(-1, -4);
      ctx.lineTo(3.5, -2);
      ctx.lineTo(0.5, -0.5);
      ctx.fill();
      break;
    case 'crystal':
    case 'voidglass':
      ctx.fillStyle = pk.kind === 'crystal' ? '#3fc8e0' : '#9a5ae0';
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(3, 0);
      ctx.lineTo(0, 6);
      ctx.lineTo(-3, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = pk.kind === 'crystal' ? '#e0ffff' : '#f0dcff';
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(3, 0);
      ctx.lineTo(0, 0);
      ctx.fill();
      break;
    default:
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.beginPath();
      ctx.arc(0, 0, 2, 0, Math.PI * 2);
      ctx.stroke();
  }
  ctx.restore();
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

  // Unknown signals on the scanner: a question mark at the screen's edge, pointing the way.
  if (!player.dead) {
    ctx.font = 'bold 14px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const { site, state } of game.explore.marked()) {
      if (state !== 'signal') continue;
      const d = dist(site.pos, player.pos);
      if (d > SCAN_RANGE * 1.5) continue;
      const s = camera.toScreen(site.pos);
      const margin = 34;
      const cx = camera.w / 2;
      const cy = camera.h / 2;
      let x = s.x;
      let y = s.y;
      if (x < margin || x > camera.w - margin || y < margin || y > camera.h - margin) {
        const a = Math.atan2(s.y - cy, s.x - cx);
        const k = Math.min((cx - margin) / Math.abs(Math.cos(a) || 1e-6), (cy - margin) / Math.abs(Math.sin(a) || 1e-6));
        x = cx + Math.cos(a) * k;
        y = cy + Math.sin(a) * k;
      }
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = '#8fe3ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#8fe3ff';
      ctx.fillText('?', x, y + 1);
      ctx.font = '10px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(`${(d / 1000).toFixed(1)}k`, x, y + 20);
      ctx.font = 'bold 14px "Segoe UI", system-ui, sans-serif';
    }
    ctx.globalAlpha = 1;
    ctx.textBaseline = 'alphabetic';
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

  game.touch.draw(ctx);

  // Crosshair
  if (game.panel === 'none' && !player.dead && !device.touch) {
    const hasWeapon = player.modules.some((m) => isWeapon(m.type));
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
