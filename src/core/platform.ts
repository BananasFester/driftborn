/**
 * What kind of device we're on, decided once at startup.
 *
 * Phones draw the world small (a low default zoom on a small screen) and Safari caps how much
 * canvas memory a page may use, so phones get lower-resolution sprites and smaller sprite caches.
 * Tablets have the screen to show detail, so they keep full resolution.
 */

/** Dev only: `?coarse` makes a desktop browser behave like a phone (see tools/device.html). */
const forced = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).has('coarse');

/** A touchscreen is the main input (phones, tablets). */
export const coarse = forced || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);

const dpr = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
const diag = forced ? Math.hypot(innerWidth, innerHeight) : typeof screen === 'undefined' ? 2000 : Math.hypot(screen.width, screen.height);
/** Device pixels per world unit at the default zoom (see Game.defaultZoom). */
const ppu = dpr * Math.min(2, Math.max(0.7, diag / 1200));

/**
 * Multiplier for procedural sprite resolution. Desktop art is drawn at 3 sprite pixels per world
 * unit; a phone shows about 1.5 device pixels per world unit, so it gets a little headroom over that.
 */
export const ART_SCALE = coarse ? Math.min(1, Math.max(0.6, (ppu * 1.4) / 3)) : 1;

/** Release a canvas's pixel memory now. Safari otherwise holds it until garbage collection. */
export function freeCanvas(cv: HTMLCanvasElement | null | undefined): void {
  if (cv) cv.width = cv.height = 0;
}
