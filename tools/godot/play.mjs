#!/usr/bin/env node
/**
 * Runs the web build in headless Chrome, takes a picture and measures how long its frames take:
 *
 *   node tools/godot/play.mjs <demo scene> [--phone] [--cpu=4] [--seconds=8] [--shot=file.png] [--url=https://...]
 *
 * --gpu times every render pass on the graphics card. Only big differences mean something: a card this fast lowers its
 * clock until it's busy, and the last pass includes waiting for the screen.
 * A pass is also charged for waiting on the one before it: the engine's last copy (one draw) mostly is the screen shader.
 * --cap=30 runs the page at a fixed frame rate, as an iPhone's low-power mode does. --software draws without a
 * graphics card, which is slow in the way a weak one is: fewer pixels help.
 * --cpu slows scripts down to imitate a phone's processor. The graphics card can't be slowed, so only a real phone
 * can tell whether its GPU keeps up.
 */
import { writeFileSync } from 'node:fs';
import { openChrome, sleep } from './chrome.mjs';
import { option as opt, serve } from './serve.mjs';

const scene = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? '';
const local = await serve();
const base = opt('url', local.game);
const phone = !!opt('phone', false);

/** Runs in the page: puts a GPU timer around everything drawn between two changes of render target. */
function timePasses() {
  const get = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    const gl = get.call(this, type, options);
    if (type !== 'webgl2' || !gl || this.id !== 'canvas' || window.__gpu) return gl; // not the page's test for WebGL
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'), gpu = (window.__gpu = { ok: !!ext, sums: {} });
    if (!ext) return gl;
    let query = null, name = '', draws = 0, pass = 0, target = null, view = [0, 0];
    const waiting = [];
    const end = () => { if (query) { gl.endQuery(ext.TIME_ELAPSED_EXT); waiting.push([name, query, draws]); query = null; draws = 0; } };
    const wrap = (f, before) => { const real = gl[f].bind(gl); gl[f] = (...a) => { before(...a); return real(...a); }; };
    wrap('bindFramebuffer', (_, fb) => { if (fb !== target) end(); target = fb; });
    wrap('viewport', (x, y, w, h) => { view = [w, h]; });
    for (const f of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear', 'blitFramebuffer']) wrap(f, () => {
      if (!query) { query = gl.createQuery(); name = `${++pass}. ${view.join('x')}${target ? '' : ' to the canvas'}${/^d/.test(f) ? '' : ` (${f})`}`; gl.beginQuery(ext.TIME_ELAPSED_EXT, query); }
      draws++;
    });
    const tick = () => {
      end();
      pass = 0;
      while (waiting.length && gl.getQueryParameter(waiting[0][1], gl.QUERY_RESULT_AVAILABLE)) {
        const [n, q, d] = waiting.shift(), s = (gpu.sums[n] ??= [0, 0, 0]);
        s[0] += gl.getQueryParameter(q, gl.QUERY_RESULT); s[1]++; s[2] += d;
        gl.deleteQuery(q);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return gl;
  };
}

const [wide, high] = String(opt('size', phone ? '844x390' : '1280x720')).split('x').map(Number);
const page = await openChrome({ width: wide, height: high, dpr: phone ? 3 : Number(opt('dpr', 1)), touch: phone, cpu: Number(opt('cpu', 1)), sound: true, software: !!opt('software', false) });
let code = 0;
try {
  const skip = Math.max(1, Math.round(60 / Number(opt('cap', 60))));
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__frames = [];
    { const raf = window.requestAnimationFrame.bind(window);
      const wait = (f, n) => raf((t) => (n > 1 ? wait(f, n - 1) : f(t)));
      window.requestAnimationFrame = (f) => wait((t) => { const a = performance.now(); f(t); __frames.push([t, performance.now() - a]); }, ${skip}); }` });
  if (opt('gpu')) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${timePasses})()` });
  const t0 = Date.now();
  await page.send('Page.navigate', { url: `${base}?demo=${scene}&debug` });
  await page.until("window.started && !document.getElementById('load')", 60000, /\[exception\]|didn't start|SCRIPT ERROR/);
  console.log(`started after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await page.evaluate('__frames.length = 0; if (window.__gpu) __gpu.sums = {}');
  const course = [];
  for (const end = Date.now() + 1000 * Number(opt('seconds', 8)); Date.now() < end; await sleep(500)) course.push(await page.evaluate('`${game.fps}@${Math.round(game.sharp * 100)}`'));
  const f = await page.evaluate('__frames');
  const at = (a, q) => [...a].sort((x, y) => x - y)[Math.floor(q * (a.length - 1))].toFixed(1);
  const gaps = f.slice(1).map((x, i) => x[0] - f[i][0]), work = f.map((x) => x[1]);
  console.log(`${f.length} frames, ${(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)).toFixed(0)} fps; frame gap median ${at(gaps, 0.5)} ms, 95% ${at(gaps, 0.95)} ms; script time median ${at(work, 0.5)} ms, 95% ${at(work, 0.95)} ms, worst ${at(work, 1)} ms`);
  console.log(`frame rate @ resolution every half second: ${course.join(' ')}`);
  if (opt('gpu')) {
    const { sums, ok } = await page.evaluate('__gpu');
    if (!ok) console.log('this browser has no GPU timer');
    const rows = Object.entries(sums).sort(([a], [b]) => parseInt(a) - parseInt(b)), all = rows.reduce((t, [, [ns, n]]) => t + ns / n, 0);
    for (const [name, [ns, n, draws]] of rows) console.log(`  ${name.padEnd(28)} ${(ns / n / 1e6).toFixed(3).padStart(7)} ms ${(100 * ns / n / all).toFixed(0).padStart(3)}%  ${(draws / n).toFixed(0)} draws`);
    console.log(`  ${'together'.padEnd(28)} ${(all / 1e6).toFixed(3).padStart(7)} ms`);
  }
  if (opt('shot')) writeFileSync(opt('shot'), await page.screenshot());
  if (opt('eval')) console.log(await page.evaluate(opt('eval')));
} catch (e) {
  console.error(e.message);
  code = 1;
}
const loud = page.logs.filter((l) => !/Godot Engine|OpenGL API|^\[log\] $/.test(l));
if (loud.length) console.log([...new Set(loud)].slice(0, 20).join('\n').slice(0, 3000));
await page.close();
local.close();
process.exit(code);
