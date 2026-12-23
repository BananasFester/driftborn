#!/usr/bin/env node
/**
 * Plays the web build for minutes, the way a person would: mines while it's quiet, fights what comes, zooms out for the
 * fights, and starts again when the ship is lost. Prints a log of what happened, and at the end how it played: the quiet
 * between fights, how much of the hull was mended by the next one, whether MINE always answered, and every stutter.
 *
 *   node tools/godot/playthrough.mjs [--minutes=4] [--mouse] [--reckless] [--cpu=4] [--shots=folder] [--url=...] [--seed=1]
 *
 * It plays with two thumbs, numbered like an iPhone's fingers (hands.mjs), or with mouse and keys. --reckless calls the
 * next Reaver the moment it's quiet, flies straight at it and shoots badly: that loses ships, and shows whether the game
 * recovers.
 *
 * Late frames can be another program's fault, so it also reports the processor time each frame used, which can't.
 * --why names what held up a stutter: slow graphics calls, and tasks outside the frame. --trace=file.json records the
 * browser until a frame takes 180 ms, for chrome://tracing.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openChrome, sleep } from './chrome.mjs';
import { CALL, hands, MINE, toward, WIDER } from './hands.mjs';
import { option, serve } from './serve.mjs';

const touch = !option('mouse', false), reckless = !!option('reckless', false), minutes = Number(option('minutes', 4)), shots = option('shots');
const local = await serve();
const page = await openChrome({ ...(touch ? { width: 844, height: 390, dpr: 3, touch: true } : { width: 1280, height: 720 }), cpu: Number(option('cpu', 1)) });
const hand = hands(page, { touch, iphone: true });
let dice = Number(option('seed', 1)) * 7919;
const random = () => ((dice = (dice * 48271) % 2147483647) / 2147483647);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const problems = [], pct = (v) => `${Math.round(v * 100)}%`;
let offset = 0, now = 0; // the game's clock starts over with every new ship
const log = (what) => console.log(`  ${clock(offset + now)}  ${what}`);
const problem = (what) => { problems.push(`${clock(offset + now)} ${what}`); log(`PROBLEM: ${what}`); };
const trace = option('trace'), events = [];
let pictures = 0;
const snap = async (name) => { if (!shots) return; mkdirSync(shots, { recursive: true }); writeFileSync(join(shots, `${touch ? 'touch' : 'mouse'}_${String(++pictures).padStart(2, '0')}_${name}.png`), await page.screenshot()); shot = performance.now(); };
let shot = -9e9;

await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__frames = [];
  { const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (f) => raf((t) => { const a = performance.now(); f(t); __frames.push([t, performance.now() - a]); }); }` });
if (option('why', false)) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__slow = [];
  { const note = (what, took) => __slow.push([window.clock?.at(-1) ?? 0, what, Math.round(took)]), P = WebGL2RenderingContext.prototype;
    for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(P))) if (typeof d.value === 'function') P[k] = function (...a) {
      const t = performance.now(), out = d.value.apply(this, a), took = performance.now() - t;
      if (took > 12) note(k + '(' + a.filter((v) => typeof v === 'number').join(',') + ')', took);
      return out;
    };
    new PerformanceObserver((l) => l.getEntries().forEach((e) => note('a task', e.duration))).observe({ type: 'longtask', buffered: true }); }` });
const quiets = [], hulls = [], fights = [], presses = { made: 0, answered: 0 };
let kills = 0, lost = 0, mined = 0, sold = 0, met = 0;
try {
  await page.send('Page.navigate', { url: `${option('url', local.game)}?debug` });
  await page.until("window.started && !document.getElementById('load') && window.game", 90000, /\[exception\]|didn't start|SCRIPT ERROR/);
  await sleep(1200);
  await hand.tap(touch ? [420, 200] : [640, 360], true);
  await sleep(400);
  await page.evaluate('__frames.length = 0; window.clock.length = 0; 1');
  console.log(`playing for ${minutes} min with ${touch ? 'two thumbs' : 'mouse and keys'}`);

  // MINE has to say why when it can't: out in the open, and later with the laser knocked out.
  async function deaf(why, words) {
    await hand.put({ 3: MINE });
    await sleep(700);
    await hand.put({ 3: null });
    const g = await page.evaluate('window.game');
    if (g.beam || !g.said.some(([at, t]) => at > g.time - 5 && t.includes(words))) problem(`MINE ${why} gave no reason`); else log(`MINE ${why} says why`);
    return g;
  }
  if (touch) {
    let g;
    for (const end = Date.now() + 14000; Date.now() < end; await sleep(80)) {
      g = await page.evaluate('window.game');
      if (!g.marked) break;
      await hand.fly(g, toward(g, g.rock).angle + Math.PI);
    }
    now = g.time;
    await hand.fly(g, null);
    if (g.marked) problem('couldn\'t get away from the rocks'); else await deaf('with no rock near', 'Nothing in mining range');
  }

  page.on('Tracing.dataCollected', (d) => events.push(...d.value));
  await page.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { recordMode: 'recordContinuously', traceBufferSizeInKb: 300000,
    includedCategories: trace ? ['toplevel', 'devtools.timeline', 'v8', 'disabled-by-default-v8.gc', 'v8.wasm', 'gpu', 'gpu.angle'] : ['devtools.timeline'] } });
  await page.evaluate('__frames.length = 0; window.clock.length = 0; 1');

  let explained = false;
  let was = null, heard = -1, fight = null, quietFrom = 0, dig = null, orbit = 1, turnAt = 0, shake = 0, zoomed = false, mending = 0, mendFrom = 0, sees = [], called = false;
  for (const end = Date.now() + minutes * 60000; Date.now() < end; await sleep(55)) {
    const g = await page.evaluate('window.game');
    now = g.time;
    if (trace && await page.evaluate('__frames.some((f, i) => i > 60 && f[0] - __frames[i - 1][0] > 180)')) {
      await sleep(300);
      log('a frame froze');
      break;
    }
    for (const [at, text] of g.said) if (at > heard) { heard = at; log(`"${text}"`); if (/^Hold (full|sold)/.test(text)) sold++; }
    if (was && g.cargo > was.cargo && g.beam) mined += g.cargo - was.cargo;
    if (was && g.kills > was.kills) kills += g.kills - was.kills;
    if (was && g.out !== was.out) log(`${g.out ? `${g.out} module${g.out > 1 ? 's' : ''} out` : 'every module works again'}, hull ${pct(g.hull)}${g.laser === was.laser ? '' : g.laser ? ', mining laser back' : ', mining laser gone'}`);
    if (g.mending && !mending) { mending = g.hull; mendFrom = now; }
    if (!g.mending && mending) { if (g.hull > 0.995) log(`mended from ${pct(mending)} in ${(now - mendFrom).toFixed(0)} s`); mending = 0; }

    if (g.state === 'lost') {
      if (fight) { fight = null; }
      lost++;
      log(`ship lost with ${g.kills} beaten; starting again`);
      await hand.rest();
      await sleep(1500);
      await snap('lost');
      await sleep(1800);
      await hand.tap(touch ? [420, 200] : [640, 360]);
      await sleep(500);
      offset += now; now = 0; heard = -1; was = null; quietFrom = 0; dig = null; mending = 0;
      const again = await page.evaluate('window.game');
      if (again.state !== 'fly') problem('a tap after losing the ship didn\'t start a new flight');
      else if (again.hull < 1 || again.out || again.kills || again.cargo || !again.quiet) problem(`the new flight didn't start fresh: ${JSON.stringify(again)}`);
      else log('flying again with a whole ship');
      called = false;
      continue;
    }

    if (touch && !g.laser && !explained) { explained = true; await deaf('with the laser out', 'mining laser is knocked out'); continue; }

    // Reavers: seen a moment late and never aimed at quite right, like a person.
    if (!g.quiet && !fight) {
      fight = { from: now, low: g.hull };
      quiets.push(now - quietFrom); hulls.push(g.hull);
      log(`fight ${++met}: ${(now - quietFrom).toFixed(0)} s of quiet before it, hull ${pct(g.hull)}`);
      if (now - quietFrom < 39 && !reckless) problem(`only ${(now - quietFrom).toFixed(0)} s of quiet`);
      if (g.hull < 0.985 && !reckless) problem(`a fight began with the hull at ${pct(g.hull)}`);
      orbit = random() < 0.5 ? 1 : -1;
    }
    if (g.quiet && fight) {
      fights.push(now - fight.from);
      log(`won after ${(now - fight.from).toFixed(0)} s, hull ${pct(g.hull)}, shield ${g.shield.toFixed(0)}`);
      fight = null; quietFrom = now; called = false;
      await hand.fly(g, null); await hand.shoot(g, null);
      await snap('won');
    }
    if (fight) {
      fight.low = Math.min(fight.low, g.hull);
      if (now - fight.from > (reckless ? 200 : 100)) { problem('a fight that won\'t end'); fight.from = now; }
      if (dig) { await hand.mine(g, false); dig = null; }
      sees.push(g.foe);
      const foe = sees.length > 3 ? sees.shift() : null; // about 200 ms ago
      if (!foe) { was = g; continue; }
      const f = toward(g, foe);
      if (touch && !zoomed && f.far < 1100) { zoomed = true; await hand.tap(WIDER); log(`zoomed out: ${(844 / (g.scale * 0.8)).toFixed(0)} x ${(390 / (g.scale * 0.8)).toFixed(0)} units on screen`); await sleep(500); await snap('zoomed'); }
      if (!touch && !zoomed && f.far < 1100) { zoomed = true; await hand.wheel(3); log('zoomed out with the wheel'); await sleep(500); await snap('zoomed'); }
      if (now > turnAt) { turnAt = now + 4 + random() * 5; if (random() < 0.35) orbit = -orbit; }
      shake += (random() - 0.5) * 0.09 - shake * 0.12;
      await hand.fly(g, f.angle + (reckless || f.far > 480 ? 0 : f.far < 260 ? orbit * 2.3 : orbit * 1.5));
      const aim = f.angle + (reckless ? 0.75 : shake);
      await hand.shoot(g, f.far < 780 ? [g.x + Math.cos(aim) * f.far, g.y + Math.sin(aim) * f.far] : null);
      if (!fight.shot && foe[2] < 0.75) { fight.shot = true; await snap('fight'); }
      was = g;
      continue;
    }
    sees = [];
    if (reckless && !called && now - quietFrom > 1.5) {
      called = true;
      if (dig) { await hand.mine(g, false); dig = null; }
      if (touch) await hand.tap(CALL); else { await hand.keys(['F3']); await hand.keys([]); }
      if (!(await page.until('!window.game.quiet', 1500).then(() => true, () => false))) problem('calling a Reaver did nothing');
      was = null;
      continue;
    }

    // Quiet: to the nearest rock, and MINE.
    if (!g.rock) { was = g; continue; }
    const r = toward(g, g.rock), gap = r.far - g.rock[2];
    if (dig) {
      await hand.mine(g, true);
      if (!dig.ok && g.beam) { dig.ok = true; presses.answered++; if (presses.answered === 1) { log('MINE works'); await sleep(500); await snap('mining'); } }
      if (!dig.ok && now - dig.from > 0.7) { problem(`MINE didn't answer (rock ${gap.toFixed(0)} away, ${touch ? (g.marked ? 'marked' : 'not marked') : 'under the cursor'}, laser ${g.laser ? 'works' : 'out'})`); dig = null; await hand.mine(g, false); }
      if (gap > 230 || now - (dig?.from ?? now) > 9) { await hand.mine(g, false); dig = null; }
    } else if (gap < 150 && g.speed < 60 && g.laser) {
      await hand.fly(g, null);
      presses.made++;
      dig = { from: now, ok: false };
      await hand.mine(g, true);
    } else await hand.fly(g, gap > 95 + g.speed * 0.8 ? r.angle : null);
    was = g;
  }
  await hand.rest();
  const all = new Promise((ok) => page.on('Tracing.tracingComplete', ok));
  await page.send('Tracing.end');
  await all;
  if (trace) writeFileSync(trace, JSON.stringify({ traceEvents: events }));
} catch (e) { problems.push(e.message); }

const { frames, times, zero } = await page.evaluate('({ frames: __frames, times: window.clock, zero: performance.timeOrigin })').catch(() => ({ frames: [], times: [], zero: 0 }));
const gaps = frames.slice(1).map((f, i) => f[0] - frames[i][0]), work = frames.map((f) => f[1]).sort((a, b) => a - b);
const n = Math.min(times.length, frames.length) - 1, uneven = [];
for (let i = 1; i < n; i++) { const d = (times[i] - times[i - 1]) * 1000, t = frames[i][0] - frames[i - 1][0]; if (d > t * 0.5 && d < 50) uneven.push(Math.abs(d - t)); }
uneven.sort((a, b) => a - b);
const at = (a, q) => (a.length ? a[Math.floor(q * (a.length - 1))] : 0), list = (a, f = (v) => v.toFixed(0)) => a.map(f).join(', ') || 'none';
console.log(`\nplayed ${clock(offset + now)}: ${fights.length} fights won in ${list(fights)} s, ${kills} Reavers beaten, ship lost ${lost} time${lost === 1 ? '' : 's'}`);
console.log(`quiet before each fight: ${list(quiets)} s; hull when it began: ${list(hulls, pct)}`);
console.log(`MINE pressed ${presses.made} times, answered ${presses.answered}; ${mined} units mined, a full hold sold ${sold} times`);
console.log(`${(1000 * gaps.length / gaps.reduce((a, b) => a + b, 1)).toFixed(1)} fps; ${(100 * gaps.filter((v) => v > 25).length / Math.max(1, gaps.length)).toFixed(2)}% of frames late, longest ${Math.max(0, ...gaps).toFixed(0)} ms; script ${at(work, 0.5).toFixed(1)} ms a frame, 99% under ${at(work, 0.99).toFixed(1)}, worst ${at(work, 1).toFixed(0)}; steps off by ${at(uneven, 0.5).toFixed(1)} ms, 95% under ${at(uneven, 0.95).toFixed(1)}${shots ? ' (taking pictures costs frames)' : ''}`);
const cost = events.filter((e) => e.name === 'FireAnimationFrame' && e.ph === 'X' && e.tdur !== undefined).map((e) => e.tdur / 1000).sort((a, b) => a - b);
console.log(`processor time a frame, at this computer's full speed: ${at(cost, 0.5).toFixed(1)} ms, 99% under ${at(cost, 0.99).toFixed(1)}, worst ${at(cost, 1).toFixed(1)} (${cost.length} frames)`);
const late = gaps.map((v, i) => [v, i]).filter(([v]) => v > 40);
if (late.length) console.log(`late frames, by the game's clock and this computer's: ${late.slice(0, 14).map(([v, i]) => `${clock(times[i] ?? 0)}.${Math.floor(((times[i] ?? 0) % 1) * 10)} ${v.toFixed(0)} ms (script ${frames[i][1].toFixed(0)}, then ${frames[i + 1][1].toFixed(0)}; at ${new Date(zero + frames[i][0]).toTimeString().slice(0, 8)})`).join('; ')}${late.length > 14 ? ` and ${late.length - 14} more` : ''}`);
const slow = await page.evaluate('window.__slow').catch(() => undefined);
if (slow) console.log(`held up by: ${slow.filter(([t]) => t > 0).slice(-30).map(([t, what, took]) => `${clock(t)}.${Math.floor((t % 1) * 10)} ${what} ${took} ms`).join('; ') || 'nothing'}`);
const bad = [...new Set(page.logs.filter((l) => /^\[(error|exception|warning)\]/.test(l) && !/favicon/.test(l)))];
if (bad.length) problems.push(`the browser's console: ${bad.slice(0, 5).join(' | ')}`);
console.log(problems.length ? `\n${problems.length} problem${problems.length > 1 ? 's' : ''}:\n  ${problems.join('\n  ')}` : '\nno problems');
await page.close();
local.close();
process.exit(problems.length ? 1 : 0);
