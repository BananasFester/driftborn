/** Input as a person gives it, through the browser's own input handling: thumbs on a phone, or mouse and keys. */
import { sleep } from './chrome.mjs';

const CODES = { Escape: 27, Space: 32, Enter: 13, Minus: 189, Equal: 187 }, NAMES = { Space: ' ', Minus: '-', Equal: '=' };

export function hands(page, { touch }) {
  // ---- thumbs: which finger is where. Chrome wants the whole hand each time, and fingers that land or lift apart from
  // ones that move.
  const down = new Map();
  async function put(changes) {
    const now = Object.entries(changes).map(([id, at]) => [Number(id), at]).filter(([id, at]) => (at ? `${down.get(id)}` !== `${at}` : down.has(id)));
    const send = (type) => page.send('Input.dispatchTouchEvent', { type, touchPoints: [...down].map(([id, [x, y]]) => ({ id, x, y })) });
    const moved = now.filter(([id, at]) => at && down.has(id));
    for (const [id, at] of moved) down.set(id, at);
    if (moved.length) await send('touchMove');
    for (const [id, at] of now) {
      if (moved.some(([m]) => m === id)) continue;
      at ? down.set(id, at) : down.delete(id);
      await send(at ? 'touchStart' : 'touchEnd');
    }
  }

  // ---- keys and mouse
  const held = new Set();
  const key = (code, type) => page.send('Input.dispatchKeyEvent', {
    type, code: code.length > 1 ? code : `Key${code}`, key: NAMES[code] ?? (code.length > 1 ? code : code.toLowerCase()), windowsVirtualKeyCode: CODES[code] ?? code.charCodeAt(0),
  });
  let button = 'none', spot = [640, 300];
  async function mouse(at = spot, want = button) {
    const [x, y] = (spot = at), mask = { none: 0, left: 1, right: 2 };
    if (want === button) return page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button, buttons: mask[button] });
    if (button !== 'none') await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
    button = want;
    if (want !== 'none') await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: mask[button], clickCount: 1 });
  }

  /** The middle of an element, scrolled into view first; null if it isn't there, can't be used or something covers it. */
  const find = (selector) => page.evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e || e.disabled || !e.checkVisibility({ visibilityProperty: true })) return null;
    e.scrollIntoView({ block: 'nearest' });
    let r = e.getBoundingClientRect();
    const hit = () => { const h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!h && (e.contains(h) || h.contains(e)); };
    if (!hit()) { e.scrollIntoView({ block: 'center' }); r = e.getBoundingClientRect(); }
    return hit() ? [r.x + r.width / 2, r.y + r.height / 2] : null;
  })()`);

  async function tap(at, which = 'left') {
    if (touch) {
      await put({ 9: at });
      await sleep(60);
      return put({ 9: null });
    }
    await mouse(at, 'none');
    await mouse(at, which);
    await sleep(60);
    await mouse(at, 'none');
  }
  return {
    touch, put, mouse, tap, find,
    /** Holds exactly these keys: letters, or codes such as Space. */
    async keys(want) {
      for (const k of new Set([...held, ...want])) {
        if (held.has(k) === want.includes(k)) continue;
        want.includes(k) ? held.add(k) : held.delete(k);
        await key(k, held.has(k) ? 'keyDown' : 'keyUp');
      }
    },
    async press(code) {
      await key(code, 'keyDown');
      await sleep(50);
      await key(code, 'keyUp');
    },
    /** Taps or clicks an element, the way it's found on screen. Says whether that worked. */
    async use(selector) {
      const at = await find(selector);
      if (at) await tap(at);
      return !!at;
    },
    /** Two fingers on the right half, moved apart (`by` over 1) or together. */
    async pinch(by) {
      const mid = [560, 170], reach = (r) => ({ 7: [mid[0] - r, mid[1]], 8: [mid[0] + r, mid[1]] }), from = by > 1 ? 40 : 90;
      await put(reach(from));
      for (let i = 1; i <= 8; i++) {
        await put(reach(from * by ** (i / 8)));
        await sleep(25);
      }
      await put({ 7: null, 8: null });
    },
    async wheel(notches) {
      for (let i = 0; i < Math.abs(notches); i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: spot[0], y: spot[1], deltaX: 0, deltaY: Math.sign(notches) * 100 });
    },
    /** Lets go of everything. */
    async rest() {
      await put(Object.fromEntries([...down.keys()].map((id) => [id, null])));
      await this.keys([]);
      if (!touch && button !== 'none') await mouse(spot, 'none');
    },
  };
}
