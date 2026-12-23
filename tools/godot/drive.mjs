#!/usr/bin/env node
/**
 * Plays the web build with real input, as a phone's two thumbs or with mouse and keys, and checks that it answers:
 * start, sound, flying, mining, beating a Reaver, and turning the phone. Takes about a minute.
 *
 *   node tools/godot/drive.mjs [--touch] [--cpu=4] [--shots=folder] [--url=https://...]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openChrome, sleep } from './chrome.mjs';
import { option, serve } from './serve.mjs';

const touch = !!option('touch', false), shots = option('shots');
const local = await serve();
const page = await openChrome({ ...(touch ? { width: 844, height: 390, dpr: 3, touch: true } : { width: 1280, height: 720 }), cpu: Number(option('cpu', 1)) });
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
const game = () => page.evaluate('window.game');
const snap = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); writeFileSync(join(shots, `${touch ? 'touch' : 'mouse'}_${name}.png`), await page.screenshot()); } };
/** Calls `act` with the game's state every 60 ms until it returns true. */
async function until(seconds, act) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(60)) if (await act(await game())) return true;
  return false;
}

// ---- thumbs: which finger is where; the page is told only when something changed
const STEER = [120, 292], AIM = [738, 292], MINE = [628, 268];
const down = new Map();
async function thumbs(changes) {
  // A stick centres itself where the thumb lands, so a thumb lands in the middle first and leans after that.
  const landing = Object.entries(changes).filter(([id, at]) => at && !down.has(+id) && Math.hypot(at[0] - MINE[0], at[1] - MINE[1]) > 44);
  if (landing.length) await thumbsTo(Object.fromEntries(landing.map(([id, at]) => [id, at[0] < 422 ? STEER : AIM])));
  await thumbsTo(changes);
}
async function thumbsTo(changes) {
  if (Object.entries(changes).every(([id, at]) => (at ? `${down.get(+id)}` === `${at}` : !down.has(+id)))) return;
  const before = down.size;
  for (const [id, at] of Object.entries(changes)) at ? down.set(+id, at) : down.delete(+id);
  await page.send('Input.dispatchTouchEvent', { type: !down.size ? 'touchEnd' : down.size > before ? 'touchStart' : 'touchMove', touchPoints: [...down].map(([id, [x, y]]) => ({ id, x, y })) });
}
const lean = ([x, y], angle, far = 54) => [x + Math.cos(angle) * far, y + Math.sin(angle) * far];

// ---- keys and mouse
const held = new Set();
async function keys(want) {
  for (const k of new Set([...held, ...want])) {
    if (held.has(k) === want.includes(k)) continue;
    const isDown = want.includes(k);
    isDown ? held.add(k) : held.delete(k);
    await page.send('Input.dispatchKeyEvent', { type: isDown ? 'keyDown' : 'keyUp', code: `Key${k}`, key: k.toLowerCase(), windowsVirtualKeyCode: k.charCodeAt(0) });
  }
}
let button = 'none';
async function mouse(at, want = button) {
  const [x, y] = at, mask = { none: 0, left: 1, right: 2 };
  if (want !== button) {
    if (button !== 'none') await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
    button = want;
    if (want !== 'none') await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: mask[button], clickCount: 1 });
  } else await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button, buttons: mask[button] });
}
const onScreen = (g, [x, y]) => [Math.min(1270, Math.max(10, (x - g.cam[0]) * g.scale + 640)), Math.min(710, Math.max(10, (y - g.cam[1]) * g.scale + 360))];

// ---- the same moves either way
const toward = (g, [x, y]) => ({ angle: Math.atan2(y - g.y, x - g.x), far: Math.hypot(x - g.x, y - g.y) });
async function fly(g, angle, go = true) {
  if (touch) return thumbs({ 1: go ? lean(STEER, angle) : null });
  const off = Math.atan2(Math.sin(angle - g.angle), Math.cos(angle - g.angle));
  await keys(go ? [...(off > 0.12 ? ['D'] : off < -0.12 ? ['A'] : []), ...(Math.abs(off) < 0.7 ? ['W'] : [])] : []);
}

try {
  await page.send('Page.navigate', { url: `${option('url', local.game)}?debug` });
  await page.until("window.started && !document.getElementById('load') && window.game", 90000, /\[exception\]|didn't start|SCRIPT ERROR/);
  check((await game()).state === 'title', 'the title screen is up');
  await snap('1_title');
  if (touch) { await thumbs({ 1: [420, 200] }); await sleep(60); await thumbs({ 1: null }); }
  else { await mouse([640, 360], 'left'); await sleep(60); await mouse([640, 360], 'none'); }
  check(await until(2, (g) => g.state === 'fly'), `a ${touch ? 'tap' : 'click'} starts the game`);
  check(await page.until("sound.debug().state === 'running' && sound.debug().clips > 20 && sound.debug().layers", 15000).catch(() => false), 'and the sound, music included');

  let g = await game(), top = 0;
  const from = [g.x, g.y];
  let near = await until(14, async (s) => { // up to the nearest rock, slowing down in time
    const r = toward(s, s.rock), gap = r.far - s.rock[2];
    top = Math.max(top, s.speed);
    await fly(s, r.angle, gap > 95 + s.speed * 0.8);
    return gap < 150 && s.speed < 60;
  });
  g = await game();
  check(near && Math.hypot(g.x - from[0], g.y - from[1]) > 60, `flies to a rock (top speed ${top.toFixed(0)}, ${(toward(g, g.rock).far - g.rock[2]).toFixed(0)} away)`);
  await fly(g, 0, false);
  let beam = false;
  const mined = await until(12, async (s) => {
    if (touch) { if (!down.has(2)) await thumbs({ 2: MINE }); } else await mouse(onScreen(s, s.rock), 'right');
    if (s.beam && !beam) { beam = true; setTimeout(() => snap('2_mining'), 900); }
    return s.cargo >= 3;
  });
  check(mined, `mines ore (${(await game()).cargo} in the hold)`);
  if (touch) await thumbs({ 2: null }); else await mouse([640, 200], 'none');

  let fired = 0, worst = 1, seen = false, danger = 0, picture = false;
  const won = await until(50, async (s) => {
    danger = Math.max(danger, s.danger);
    worst = Math.min(worst, s.hull);
    fired = Math.max(fired, s.shots);
    if (s.kills > 0 || s.state !== 'fly') return true;
    if (!s.foe) return false;
    seen = true;
    const f = toward(s, s.foe);
    if (touch) await thumbs({ 1: f.far > 330 ? lean(STEER, f.angle) : lean(STEER, f.angle + 1.4), 2: f.far < 700 ? lean(AIM, f.angle) : null });
    else { await fly(s, f.far > 330 ? f.angle : f.angle + 1.4); await mouse(onScreen(s, s.foe), f.far < 700 ? 'left' : 'none'); }
    if (!picture && s.foe[2] < 0.8) { picture = true; await snap('3_fight'); }
    return false;
  });
  g = await game();
  check(seen && fired > 0, `a Reaver comes and the guns answer (${fired} shots in the air at most)`);
  check(won && g.kills > 0, `the Reaver is beaten (${g.kills} kill${g.kills === 1 ? '' : 's'}, hull down to ${(worst * 100).toFixed(0)}%, music reached danger ${danger})`);
  await snap('4_after');
  if (touch) await thumbs({ 1: null, 2: null }); else { await keys([]); await mouse([640, 300], 'none'); }
  await sleep(500);
  g = await game();
  check(g.state === 'fly' && !g.fire && g.thrust === 0, 'letting go stops the guns and the engines');

  if (touch) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(700);
    await snap('5_upright');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 3, mobile: true });
    await sleep(700);
    await snap('6_back');
    const size = await page.evaluate("[document.getElementById('canvas').width, document.getElementById('canvas').height].join('x')");
    const { sharp } = await game(); // on a busy machine the game may have lowered its resolution
    check(size === `${Math.floor(1688 * sharp)}x${Math.floor(780 * sharp)}`, `turning the phone and back leaves the picture at ${size}`);
  } else {
    await keys(['M']); await keys([]);
    await sleep(300);
    check(await page.evaluate('sound.debug().muted'), 'M turns the sound off');
  }
  await sleep(2500); // taking pictures costs frames
  g = await game();
  console.log(`     ${g.fps} fps at ${(g.sharp * 100).toFixed(0)}% resolution`);
} catch (e) {
  check(false, e.message);
  await snap('error').catch(() => undefined);
}
const bad = page.logs.filter((l) => /^\[(error|exception|warning)\]/.test(l) && !/favicon/.test(l));
check(!bad.length, `no errors in the browser's console${bad.length ? `:\n${[...new Set(bad)].slice(0, 10).join('\n')}` : ''}`);
await page.close();
local.close();
process.exit(failed ? 1 : 0);
