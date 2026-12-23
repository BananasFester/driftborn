/**
 * What the page does for the engine: a drawing surface at the right resolution, frames at a pace a phone can hold,
 * and answers to questions that would make Safari wait. Imported first, before anything asks for them.
 */

type Loose = Record<string, unknown>;

/** The canvas's resolution as a share of the screen's (at most two device pixels per point). Lowered when a device can't keep up. */
let sharpness = 1;
const descriptor = Object.getOwnPropertyDescriptor(Window.prototype, 'devicePixelRatio') ?? Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
const plain = window.devicePixelRatio;
/** The screen's own pixels per point, two at most: that's as sharp as this game needs, at under half the work of three. */
export const ratio = (): number => Math.min(2, (descriptor?.get ? (descriptor.get.call(window) as number) : plain) || 1);
if (descriptor?.get) Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => ratio() * sharpness });

export function sharpen(to: number): void {
  sharpness = to;
}

export interface Insets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
let known: Insets | null = null;
addEventListener('resize', () => (known = null));

/** How far to keep clear of the notch and the home bar. */
export function insets(): Insets {
  if (known) return known;
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.append(d);
  const s = getComputedStyle(d);
  known = { left: parseFloat(s.paddingLeft), top: parseFloat(s.paddingTop), right: parseFloat(s.paddingRight), bottom: parseFloat(s.paddingBottom) };
  d.remove();
  return known;
}

for (const e of ['contextmenu', 'gesturestart', 'dblclick']) addEventListener(e, (ev) => ev.preventDefault(), { passive: false });

/** How many milliseconds of script a frame takes (smoothed), and how many frames have been drawn. */
export const pulse = { busy: 0, drawn: 0 };
{
  // A phone with a 120 Hz screen draws on every second refresh: half the work, evenly spaced.
  const raf = window.requestAnimationFrame.bind(window), phone = matchMedia('(pointer: coarse)').matches;
  let last = 0;
  window.requestAnimationFrame = (f) =>
    raf(function go(t): void {
      if (phone && t > last && t - last < 10) {
        raf(go);
        return;
      }
      last = t;
      pulse.drawn++;
      const from = performance.now();
      f(t);
      pulse.busy += (performance.now() - from - pulse.busy) * 0.04;
    });
}

// Asking the graphics chip something is slow in Safari: the game stands still until the graphics process has caught up.
// Godot asks nine times a frame whether it's done with a buffer, and Emscripten twice what's switched on. They get their
// answers here instead: a buffer counts as done after three frames, and the rest is remembered. The engine also draws
// into a hidden copy of the canvas and copies that over when the frame is finished; from the second frame on it's given
// the canvas itself. (Nothing goes wrong if a guess is off: the browser keeps the order of things right by itself.)
{
  const make = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, type: string, options?: object) => RenderingContext | null;
  let made: WebGL2RenderingContext | null = null;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, options?: object) {
    if (type !== 'webgl2' || this.id !== 'canvas') return make.call(this, type, options);
    if (made) return made;
    const gl = make.call(this, type, { ...options, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
    if (gl) quicken(gl);
    return (made = gl);
  } as typeof HTMLCanvasElement.prototype.getContext;
}

function quicken(gl: WebGL2RenderingContext): void {
  const bind = gl.bindFramebuffer.bind(gl), blit = gl.blitFramebuffer.bind(gl), enable = gl.enable.bind(gl), disable = gl.disable.bind(gl), ask = gl.getParameter.bind(gl);
  let from: WebGLFramebuffer | null = null, to: WebGLFramebuffer | null = null, hidden: WebGLFramebuffer | null | undefined, scissor = false;
  Object.assign(gl as unknown as Loose, {
    fenceSync: () => ({ at: pulse.drawn }),
    deleteSync: () => undefined,
    getSyncParameter: (s: { at: number }, what: number) => (what === gl.SYNC_STATUS ? (pulse.drawn - s.at > 2 ? gl.SIGNALED : gl.UNSIGNALED) : null),
    clientWaitSync: () => gl.ALREADY_SIGNALED,
    bindFramebuffer: (target: number, f: WebGLFramebuffer | null) => {
      if (target !== gl.DRAW_FRAMEBUFFER) from = f;
      if (target !== gl.READ_FRAMEBUFFER) to = f;
      bind(target, f === hidden ? null : f);
    },
    blitFramebuffer: (...a: Parameters<typeof blit>) => {
      if (to !== null || from === null) return blit(...a);
      if (from !== hidden) blit(...a);
      hidden = from;
    },
    enable: (what: number) => {
      if (what === gl.SCISSOR_TEST) scissor = true;
      enable(what);
    },
    disable: (what: number) => {
      if (what === gl.SCISSOR_TEST) scissor = false;
      disable(what);
    },
    getParameter: (what: number) => (what === gl.SCISSOR_TEST ? scissor : what === gl.FRAMEBUFFER_BINDING ? to : ask(what)),
  });
}
