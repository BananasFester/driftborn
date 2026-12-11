import { CELL } from '../game/constants';
import type { Rock, Station } from '../game/entities';
import { MODULES } from '../game/modules';
import type { ModuleCell } from '../game/ship';

/** Draw a module layout in ship-local space (+x forward). Shared by the world view and the construction view. */
export function drawModules(
  ctx: CanvasRenderingContext2D,
  cells: ModuleCell[],
  outline: string,
  opts: { flash?: boolean; thrust?: number; time?: number; tint?: string | null } = {},
): void {
  const h = CELL / 2;
  const time = opts.time ?? 0;
  const thrust = opts.thrust ?? 0;

  if (thrust > 0) {
    for (const m of cells) {
      if (m.type !== 'thruster') continue;
      const x = m.x * CELL - h;
      const y = m.y * CELL;
      const l = 8 + thrust * (10 + Math.random() * 8);
      const g = ctx.createLinearGradient(x, y, x - l, y);
      g.addColorStop(0, 'rgba(180,230,255,0.95)');
      g.addColorStop(0.4, 'rgba(90,160,255,0.7)');
      g.addColorStop(1, 'rgba(60,80,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x, y - 4);
      ctx.lineTo(x - l, y);
      ctx.lineTo(x, y + 4);
      ctx.fill();
    }
  }

  for (const m of cells) {
    const d = MODULES[m.type];
    const x = m.x * CELL;
    const y = m.y * CELL;
    ctx.fillStyle = opts.flash ? '#ffffff' : d.color;
    ctx.fillRect(x - h + 0.5, y - h + 0.5, CELL - 1, CELL - 1);
    if (opts.tint) {
      ctx.fillStyle = opts.tint;
      ctx.fillRect(x - h + 0.5, y - h + 0.5, CELL - 1, CELL - 1);
    }
    ctx.fillStyle = d.accent;
    ctx.strokeStyle = d.accent;
    ctx.lineWidth = 1.2;
    switch (m.type) {
      case 'core':
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'hull':
        ctx.globalAlpha = 0.5;
        ctx.strokeRect(x - h + 3, y - h + 3, CELL - 6, CELL - 6);
        ctx.globalAlpha = 1;
        break;
      case 'armor':
        ctx.strokeRect(x - h + 2, y - h + 2, CELL - 4, CELL - 4);
        ctx.beginPath();
        ctx.moveTo(x - h + 2, y - h + 2);
        ctx.lineTo(x + h - 2, y + h - 2);
        ctx.stroke();
        break;
      case 'thruster':
        ctx.fillRect(x - h + 0.5, y - 3, 3, 6);
        break;
      case 'blaster':
        ctx.fillRect(x - 2, y - 1.5, h + 4, 3);
        break;
      case 'cannon':
        ctx.fillRect(x - 3, y - 2.5, h + 7, 5);
        break;
      case 'miner':
        ctx.beginPath();
        ctx.moveTo(x + 4, y);
        ctx.lineTo(x, y - 4);
        ctx.lineTo(x - 4, y);
        ctx.lineTo(x, y + 4);
        ctx.closePath();
        ctx.fill();
        break;
      case 'cargo':
        ctx.globalAlpha = 0.6;
        for (let i = -1; i <= 1; i++) ctx.fillRect(x - h + 3, y + i * 3.5 - 0.6, CELL - 6, 1.2);
        ctx.globalAlpha = 1;
        break;
      case 'shield':
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 'reactor': {
        const pulse = 0.6 + 0.4 * Math.sin(time * 4 + m.x + m.y);
        ctx.globalAlpha = pulse;
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        break;
      }
    }
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.55;
    ctx.strokeRect(x - h + 0.5, y - h + 0.5, CELL - 1, CELL - 1);
    ctx.globalAlpha = 1;
  }
}

export function drawRock(ctx: CanvasRenderingContext2D, r: Rock): void {
  const rad = r.radius;
  ctx.save();
  ctx.translate(r.pos.x, r.pos.y);
  ctx.rotate(r.angle);
  if (r.kind === 'wreck') {
    for (const p of r.plates) {
      const s = rad / r.baseRadius;
      ctx.save();
      ctx.rotate(p.rot);
      ctx.fillStyle = r.hitFlash > 0 ? '#9aa3ad' : p.shade;
      ctx.fillRect(p.x * s - (p.w * s) / 2, p.y * s - (p.h * s) / 2, p.w * s, p.h * s);
      ctx.strokeStyle = '#6a737e';
      ctx.lineWidth = 1;
      ctx.strokeRect(p.x * s - (p.w * s) / 2, p.y * s - (p.h * s) / 2, p.w * s, p.h * s);
      ctx.restore();
    }
    if (r.blueprint) {
      ctx.fillStyle = `rgba(211,155,255,${0.4 + 0.3 * Math.sin(performance.now() / 300)})`;
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.beginPath();
    r.shape.forEach((k, i) => {
      const a = (i / r.shape.length) * Math.PI * 2;
      const x = Math.cos(a) * rad * k;
      const y = Math.sin(a) * rad * k;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    if (r.kind === 'crystal') {
      ctx.fillStyle = r.hitFlash > 0 ? '#3f8a9a' : '#23434f';
      ctx.fill();
      ctx.strokeStyle = '#5fd6e8';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(127,240,255,0.7)';
      for (let i = 0; i < 3; i++) {
        const a = r.shape[i] * 6;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * rad * 0.2, Math.sin(a) * rad * 0.2);
        ctx.lineTo(Math.cos(a + 0.25) * rad * 0.6, Math.sin(a + 0.25) * rad * 0.6);
        ctx.lineTo(Math.cos(a - 0.25) * rad * 0.6, Math.sin(a - 0.25) * rad * 0.6);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = r.hitFlash > 0 ? '#7a6656' : '#4a3d34';
      ctx.fill();
      ctx.strokeStyle = '#7d6654';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = 'rgba(224,160,96,0.35)';
      ctx.beginPath();
      ctx.arc(rad * 0.25, -rad * 0.2, rad * 0.18, 0, Math.PI * 2);
      ctx.arc(-rad * 0.3, rad * 0.25, rad * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function drawStation(ctx: CanvasRenderingContext2D, st: Station, color: string, time: number): void {
  const R = st.radius;
  ctx.save();
  ctx.translate(st.pos.x, st.pos.y);

  // Docking zone hint
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.12;
  ctx.setLineDash([8, 10]);
  ctx.beginPath();
  ctx.arc(0, 0, R + 160, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  ctx.rotate(st.angle);
  // Ring
  ctx.strokeStyle = '#59636f';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.85, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.7;
  ctx.stroke();
  ctx.globalAlpha = 1;
  // Spokes
  ctx.strokeStyle = '#4a535e';
  ctx.lineWidth = 6;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * R * 0.3, Math.sin(a) * R * 0.3);
    ctx.lineTo(Math.cos(a) * R * 0.8, Math.sin(a) * R * 0.8);
    ctx.stroke();
  }
  // Hub
  ctx.fillStyle = '#3a424c';
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  // Blinking lights
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const on = Math.sin(time * 3 + i) > 0.3;
    ctx.fillStyle = on ? color : '#222';
    ctx.beginPath();
    ctx.arc(Math.cos(a) * R * 0.85, Math.sin(a) * R * 0.85, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
