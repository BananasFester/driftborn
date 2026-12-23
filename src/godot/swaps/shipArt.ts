import type { ModuleCell } from '../../game/ship';

/**
 * Stands in for render/shipArt.ts. The palettes and the rest are the live game's; ships themselves are Godot's to
 * draw, so what build mode asks for is noted here, and the yard (yard.ts) puts it in the picture.
 */
export * from '../../render/shipArt';

export interface Asked {
  cells: ModuleCell[];
  /** Where on the canvas, in its own pixels, and how large and solid. */
  x: number;
  y: number;
  scale: number;
  alpha: number;
}
export const asked: Asked[] = [];

export function drawShipArt(ctx: CanvasRenderingContext2D, cells: ModuleCell[]): void {
  const m = ctx.getTransform();
  asked.push({ cells, x: m.e, y: m.f, scale: m.a, alpha: ctx.globalAlpha });
}
