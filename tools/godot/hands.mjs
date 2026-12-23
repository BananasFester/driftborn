/** Input as a person gives it: two thumbs on a phone lying on its side (844x390), or mouse and keys (1280x720). */
export const STEER = [120, 292], AIM = [738, 292], MINE = [628, 268], CLOSER = [694, 34], WIDER = [694, 84], CALL = [800, 192];
const lean = ([x, y], angle, far = 54) => [x + Math.cos(angle) * far, y + Math.sin(angle) * far];
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * `iphone` sends the touch events with finger numbers like an iPhone's: huge, negative, and never used twice. Without it
 * they go through Chrome's own input handling, which counts from 0.
 */
export function hands(page, { touch, iphone }) {
  // ---- thumbs: which finger is where; the page is told only when something changed
  const down = new Map(), number = new Map();
  let next = -1508425417;
  async function put(changes) {
    const now = Object.entries(changes).map(([id, at]) => [Number(id), at]).filter(([id, at]) => (at ? `${down.get(id)}` !== `${at}` : down.has(id)));
    if (!now.length) return;
    if (iphone) {
      const events = now.map(([id, at]) => {
        const type = !at ? 'touchend' : down.has(id) ? 'touchmove' : 'touchstart';
        if (type === 'touchstart') number.set(id, next++);
        return [type, number.get(id), ...(at ?? down.get(id))];
      });
      await page.evaluate(`{ const c = document.getElementById('canvas'), held = (window.__held ??= new Map());
        for (const [type, identifier, clientX, clientY] of ${JSON.stringify(events)}) {
          const t = new Touch({ identifier, target: c, clientX, clientY });
          type === 'touchend' ? held.delete(identifier) : held.set(identifier, t);
          const all = [...held.values()];
          c.dispatchEvent(new TouchEvent(type, { changedTouches: [t], touches: all, targetTouches: all, bubbles: true, cancelable: true }));
        } } 0`);
      for (const [id, at] of now) at ? down.set(id, at) : down.delete(id);
      return;
    }
    // Chrome wants the whole hand each time, and fingers that land or lift apart from ones that move.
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
  /** A stick centres itself where the thumb lands, so a thumb lands in the middle first and leans after that. */
  async function thumb(id, home, at) {
    if (at && !down.has(id)) await put({ [id]: home });
    await put({ [id]: at });
  }

  // ---- keys and mouse
  const held = new Set();
  async function keys(want) {
    for (const k of new Set([...held, ...want])) {
      if (held.has(k) === want.includes(k)) continue;
      const isDown = want.includes(k);
      isDown ? held.add(k) : held.delete(k);
      await page.send('Input.dispatchKeyEvent', { type: isDown ? 'keyDown' : 'keyUp', code: k.length > 1 ? k : `Key${k}`, key: k.length > 1 ? k : k.toLowerCase(), windowsVirtualKeyCode: { F3: 114, Minus: 189, Equal: 187 }[k] ?? k.charCodeAt(0) });
    }
  }
  let button = 'none', spot = [640, 300];
  async function mouse(at, want = button) {
    const [x, y] = (spot = at), mask = { none: 0, left: 1, right: 2 };
    if (want !== button) {
      if (button !== 'none') await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
      button = want;
      if (want !== 'none') await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: mask[button], clickCount: 1 });
    } else await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button, buttons: mask[button] });
  }
  const onScreen = (g, [x, y]) => [Math.min(1270, Math.max(10, (x - g.cam[0]) * g.scale + 640)), Math.min(710, Math.max(10, (y - g.cam[1]) * g.scale + 360))];

  let digging = false;
  return {
    put, keys, mouse,
    /** `real` goes through Chrome's own input: browsers only allow sound after one of those. */
    async tap(at, real = false) {
      if (touch && real) {
        await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at[0], y: at[1], id: 0 }] });
        await new Promise((r) => setTimeout(r, 70));
        await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else if (touch) { await put({ 9: at }); await new Promise((r) => setTimeout(r, 70)); await put({ 9: null }); }
      else { await mouse(at, 'left'); await new Promise((r) => setTimeout(r, 70)); await mouse(at, 'none'); }
    },
    /** Steers towards an angle; null lets go. */
    async fly(g, angle) {
      if (touch) return thumb(1, STEER, angle === null ? null : lean(STEER, angle));
      const off = angle === null ? 0 : wrap(angle - g.angle), turn = off > 0.12 ? ['D'] : off < -0.12 ? ['A'] : [];
      await keys(angle === null ? [] : [...turn, ...(Math.abs(off) < 0.7 ? ['W'] : [])]);
    },
    /** Aims and fires at a place in the world; null holds fire. */
    async shoot(g, at) {
      if (digging) { digging = false; if (touch) await put({ 3: null }); }
      if (touch) return thumb(2, AIM, at && lean(AIM, Math.atan2(at[1] - g.y, at[0] - g.x)));
      await mouse(at ? onScreen(g, at) : spot, at ? 'left' : 'none');
    },
    /** Holds MINE (or the right button on the nearest rock), or lets go. */
    async mine(g, on) {
      if (touch) { if (on) await thumb(2, AIM, null); await put({ 3: on ? MINE : null }); } else await mouse(on ? onScreen(g, g.rock) : spot, on ? 'right' : 'none');
      digging = on;
    },
    /** Two fingers on the right half, moved apart (`by` over 1) or together. */
    async pinch(by) {
      const mid = [560, 170], reach = (r) => ({ 7: [mid[0] - r, mid[1]], 8: [mid[0] + r, mid[1]] }), from = by > 1 ? 40 : 90;
      await put(reach(from));
      for (let i = 1; i <= 8; i++) { await put(reach(from * by ** (i / 8))); await new Promise((r) => setTimeout(r, 25)); }
      await put({ 7: null, 8: null });
    },
    async wheel(notches) {
      for (let i = 0; i < Math.abs(notches); i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: spot[0], y: spot[1], deltaX: 0, deltaY: Math.sign(notches) * 100 });
    },
    async rest() {
      digging = false;
      if (touch) await put({ 1: null, 2: null, 3: null }); else { await keys([]); await mouse(spot, 'none'); }
    },
  };
}
export const toward = (g, [x, y]) => ({ angle: Math.atan2(y - g.y, x - g.x), far: Math.hypot(x - g.x, y - g.y) });
