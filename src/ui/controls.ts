import { coarse } from '../core/platform';

/**
 * Which control scheme the player is using right now, and text that adapts to it.
 * Touch mode switches on with the first finger on the screen and off again with a keypress or a real mouse.
 */
export const device = {
  touch: coarse,
};

const HINTS: Record<string, [desktop: string, touch: string]> = {
  mineIntro: [
    'Point at that wreckage and hold [Right Mouse] to cut it down for scrap.',
    'Hold [MINE] and the laser locks onto the nearest wreckage and cuts it down for scrap.',
  ],
  buildIntro: [
    'Press [B] to open construction. New modules must attach to the existing frame.',
    'Tap [BUILD] to open construction. Pick a module, then tap a free cell next to the frame.',
  ],
  fly: [
    'We have propulsion! [W] to thrust, [A]/[D] to turn. Try not to fly into anything.',
    'We have propulsion! Push the left stick the way you want to go. Try not to fly into anything.',
  ],
  fire: ['Hold [Left Mouse] to fire. The turret tracks your cursor.', 'Push the right stick to aim and fire. It locks onto targets near your aim.'],
  dock: ['Press [E]', 'Tap [DOCK]'],
  // Plain text, for messages (they don't turn [keys] into key caps).
  commandMsg: ['press F', 'tap FLEET'],
  dockMsg: ['Press E', 'Tap DOCK'],
  mineHow: ['Hold right mouse.', 'Hold MINE.'],
  cargoFull: [
    'Cargo hold full. Press C to jettison some, or sell it at a station.',
    'Cargo hold full. Tap Cargo (top left) to jettison some, or sell it at a station.',
  ],
};

/** Replace {token}s in story text with the right control names for the current device. */
export function hints(text: string): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => {
    const h = HINTS[k];
    return h ? h[device.touch ? 1 : 0] : m;
  });
}

export function controlsHtml(): string {
  if (device.touch) {
    return `
  <div class="controls">
    <div><kbd>Left stick</kbd> fly</div>
    <div><kbd>Right stick</kbd> aim and fire</div>
    <div><kbd>MINE</kbd> mining laser (locks on)</div>
    <div><kbd>DOCK</kbd> appears near stations</div>
    <div><kbd>BUILD</kbd> build your ship</div>
    <div><kbd>FLEET</kbd> fleet orders and stations</div>
    <div><kbd>⏏ Cargo</kbd> jettison cargo</div>
    <div><kbd>Radar</kbd> star map</div>
    <div><kbd>− +</kbd> zoom</div>
  </div>`;
  }
  return `
  <div class="controls">
    <div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> fly</div>
    <div><kbd>Left Mouse</kbd> fire weapons</div>
    <div><kbd>Right Mouse</kbd> mining laser</div>
    <div><kbd>B</kbd> build your ship</div>
    <div><kbd>E</kbd> dock at stations</div>
    <div><kbd>J</kbd> journal and standings</div>
    <div><kbd>M</kbd> star map</div>
    <div><kbd>C</kbd> cargo hold, jettison</div>
    <div><kbd>F</kbd> fleet orders and stations</div>
    <div><kbd>Wheel</kbd> zoom</div>
    <div><kbd>Esc</kbd> pause / close</div>
  </div>`;
}

/** True on an iPhone/iPod, where Safari can't go fullscreen and Add to Home Screen is the way. */
export const isIPhone = typeof navigator !== 'undefined' && /iPhone|iPod/.test(navigator.userAgent);

export function isStandalone(): boolean {
  return (
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

type FsDoc = Document & { webkitFullscreenEnabled?: boolean; webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void };

export function canFullscreen(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled) && !isStandalone();
}

export function toggleFullscreen(): void {
  const d = document as FsDoc;
  const el = document.documentElement as FsEl;
  if (d.fullscreenElement || d.webkitFullscreenElement) {
    if (d.exitFullscreen) void d.exitFullscreen();
    else d.webkitExitFullscreen?.();
    return;
  }
  if (el.requestFullscreen) void el.requestFullscreen().catch(() => {});
  else el.webkitRequestFullscreen?.();
}
