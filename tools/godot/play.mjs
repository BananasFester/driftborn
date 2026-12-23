#!/usr/bin/env node
/**
 * Runs the web build in headless Chrome, takes a picture and measures how long its frames take:
 *
 *   node tools/godot/play.mjs <demo scene> [--phone] [--cpu=4] [--seconds=8] [--shot=file.png] [--url=https://...]
 *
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
const page = await openChrome({ ...(phone ? { width: 844, height: 390, dpr: 3, touch: true } : { width: 1280, height: 720 }), cpu: Number(opt('cpu', 1)), sound: true });
let code = 0;
try {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__frames = [];
    { const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (f) => raf((t) => { const a = performance.now(); f(t); __frames.push([t, performance.now() - a]); }); }` });
  const t0 = Date.now();
  await page.send('Page.navigate', { url: `${base}?demo=${scene}` });
  await page.until("window.started && !document.getElementById('load')", 60000, /\[exception\]|didn't start|SCRIPT ERROR/);
  console.log(`started after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await page.evaluate('__frames.length = 0');
  await sleep(1000 * Number(opt('seconds', 8)));
  const f = await page.evaluate('__frames');
  const at = (a, q) => [...a].sort((x, y) => x - y)[Math.floor(q * (a.length - 1))].toFixed(1);
  const gaps = f.slice(1).map((x, i) => x[0] - f[i][0]), work = f.map((x) => x[1]);
  console.log(`${f.length} frames, ${(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)).toFixed(0)} fps; frame gap median ${at(gaps, 0.5)} ms, 95% ${at(gaps, 0.95)} ms; script time median ${at(work, 0.5)} ms, 95% ${at(work, 0.95)} ms, worst ${at(work, 1)} ms`);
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
