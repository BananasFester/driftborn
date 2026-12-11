import { Vec, vec } from './vec';

export class Camera {
  pos: Vec = vec();
  zoom = 1;
  /** Viewport size in CSS pixels. */
  w = 0;
  h = 0;

  toScreen(p: Vec): Vec {
    return {
      x: (p.x - this.pos.x) * this.zoom + this.w / 2,
      y: (p.y - this.pos.y) * this.zoom + this.h / 2,
    };
  }

  toWorld(s: Vec): Vec {
    return {
      x: (s.x - this.w / 2) / this.zoom + this.pos.x,
      y: (s.y - this.h / 2) / this.zoom + this.pos.y,
    };
  }

  /** Set the canvas transform so drawing uses world coordinates. */
  apply(ctx: CanvasRenderingContext2D, dpr: number): void {
    const z = this.zoom * dpr;
    ctx.setTransform(z, 0, 0, z, dpr * (this.w / 2 - this.pos.x * this.zoom), dpr * (this.h / 2 - this.pos.y * this.zoom));
  }
}
