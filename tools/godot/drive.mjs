#!/usr/bin/env node
/**
 * Plays the web build with real input, as a phone's two thumbs or with mouse and keys, and checks that it answers:
 * start, sound, flying, mining, zooming, beating a Reaver, and turning the phone. Takes about a minute.
 *
 *   node tools/godot/drive.mjs [--touch] [--iphone] [--cpu=4] [--shots=folder] [--url=https://...]
 *
 * --iphone is --touch with an iPhone's finger numbers (see hands.mjs).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openChrome, sleep } from './chrome.mjs';
import { CALL, CLOSER, hands, MINE, toward, WIDER } from './hands.mjs';
import { option, serve } from './serve.mjs';

const iphone = !!option('iphone', false), touch = iphone || !!option('touch', false), shots = option('shots');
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
const says = (words) => until(1.5, (g) => g.said.some(([, t]) => t.includes(words)));
const hand = hands(page, { touch, iphone });

try {
  await page.send('Page.navigate', { url: `${option('url', local.game)}?debug` });
  await page.until("window.started && !document.getElementById('load') && window.game", 90000, /\[exception\]|didn't start|SCRIPT ERROR/);
  check((await game()).state === 'title', 'the title screen is up');
  await snap('1_title');
  await hand.tap(touch ? [420, 200] : [640, 360], true);
  check(await until(2, (g) => g.state === 'fly'), `a ${touch ? 'tap' : 'click'} starts the game`);
  check(await page.until("sound.debug().state === 'running' && sound.debug().clips > 20 && sound.debug().layers", 15000).catch(() => false), 'and the sound, music included');

  let g = await game(), top = 0;
  if (touch && !g.marked) {
    await hand.put({ 3: MINE });
    check(await says('Nothing in mining range'), 'MINE with no rock in reach says so');
    await hand.put({ 3: null });
  }
  const from = [g.x, g.y];
  const near = await until(14, async (s) => { // up to the nearest rock, slowing down in time
    const r = toward(s, s.rock), gap = r.far - s.rock[2];
    top = Math.max(top, s.speed);
    await hand.fly(s, gap > 95 + s.speed * 0.8 ? r.angle : null);
    return gap < 150 && s.speed < 60;
  });
  g = await game();
  check(near && Math.hypot(g.x - from[0], g.y - from[1]) > 60, `flies to a rock (top speed ${top.toFixed(0)}, ${(toward(g, g.rock).far - g.rock[2]).toFixed(0)} away)`);
  await hand.fly(g, null);
  if (touch) check(g.marked, 'the rock is marked and MINE lights up');
  let beam = false;
  const mined = await until(12, async (s) => {
    await hand.mine(s, true);
    if (s.beam && !beam) { beam = true; setTimeout(() => snap('2_mining'), 900); }
    return s.cargo >= 3;
  });
  check(mined, `${touch ? 'holding MINE' : 'the right button'} mines (${(await game()).cargo} in the hold)`);
  await hand.rest();

  const normal = (await game()).scale;
  if (touch) { await hand.tap(WIDER); await sleep(120); await hand.tap(WIDER); } else await hand.wheel(5);
  await sleep(700);
  g = await game();
  check(g.scale < normal * 0.72, `${touch ? 'the − button' : 'the wheel'} zooms out (${(1 / g.scale * (touch ? 844 : 1280)).toFixed(0)} units across, was ${(1 / normal * (touch ? 844 : 1280)).toFixed(0)})`);
  await snap('3_wide');
  if (touch) {
    const wide = g.scale;
    await hand.pinch(1.5);
    await sleep(700);
    g = await game();
    check(g.scale > wide * 1.3 && !g.fire && g.thrust === 0, `spreading two fingers zooms in (${(1 / g.scale * 844).toFixed(0)} units across)`);
    await hand.tap(CLOSER); await sleep(120); await hand.tap(WIDER);
  } else { await hand.keys(['Equal']); await hand.keys([]); }
  await sleep(1300);
  check(await page.evaluate("Math.abs(localStorage.getItem('driftborn.preview.zoom') - game.zoom) < 0.02"), 'and the zoom is remembered');

  if (touch) {
    await hand.put({ 2: CALL });
    await sleep(120);
    await hand.put({ 2: [CALL[0] - 50, CALL[1] + 12] });
    await sleep(400);
    g = await game();
    await hand.put({ 2: null });
    await sleep(250);
    check(g.fire && (await game()).fights === 0, 'a thumb that lands on "call a Reaver" to aim only aims');
  }
  if (touch) await hand.tap(CALL); else { await hand.keys(['F3']); await hand.keys([]); }
  let fired = 0, worst = 1, seen = false, danger = 0, picture = false;
  const won = await until(40, async (s) => {
    danger = Math.max(danger, s.danger);
    worst = Math.min(worst, s.hull);
    fired = Math.max(fired, s.shots);
    if (s.kills > 0 || s.state !== 'fly') return true;
    if (!s.foe) return false;
    seen = true;
    const f = toward(s, s.foe);
    await hand.fly(s, f.far > 330 ? f.angle : f.angle + 1.4);
    await hand.shoot(s, f.far < 700 ? s.foe : null);
    if (!picture && s.foe[2] < 0.8) { picture = true; await snap('4_fight'); }
    return false;
  });
  g = await game();
  check(seen && fired > 0, `a Reaver comes when called and the guns answer (${fired} shots in the air at most)`);
  check(won && g.kills > 0, `the Reaver is beaten (${g.kills} kill${g.kills === 1 ? '' : 's'}, hull down to ${(worst * 100).toFixed(0)}%, music reached danger ${danger})`);
  check(await says('All clear') && (await game()).quiet, 'and then it\'s quiet');
  await snap('5_after');
  await hand.rest();
  await sleep(500);
  g = await game();
  check(g.state === 'fly' && !g.fire && g.thrust === 0, 'letting go stops the guns and the engines');

  if (touch) {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(700);
    const stood = (await game()).time;
    await snap('6_upright');
    await sleep(500);
    check((await game()).time === stood, 'the game waits while the phone is upright');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 3, mobile: true });
    await sleep(700);
    await snap('7_back');
    const size = await page.evaluate("[document.getElementById('canvas').width, document.getElementById('canvas').height].join('x')");
    const { sharp } = await game(); // on a busy machine the game may have lowered its resolution
    check(size === `${Math.floor(1688 * sharp)}x${Math.floor(780 * sharp)}`, `turning the phone and back leaves the picture at ${size}`);
  } else {
    await hand.keys(['M']); await hand.keys([]);
    await sleep(300);
    check(await page.evaluate('sound.debug().muted'), 'M turns the sound off');
  }
  await sleep(2500); // taking pictures costs frames
  g = await game();
  console.log(`     ${g.fps} fps at ${(g.sharp * 100).toFixed(0)}% resolution, ${g.busy.toFixed(1)} ms of script a frame`);
} catch (e) {
  check(false, e.message);
  await snap('error').catch(() => undefined);
}
const bad = page.logs.filter((l) => /^\[(error|exception|warning)\]/.test(l) && !/favicon/.test(l));
check(!bad.length, `no errors in the browser's console${bad.length ? `:\n${[...new Set(bad)].slice(0, 10).join('\n')}` : ''}`);
await page.close();
local.close();
process.exit(failed ? 1 : 0);
