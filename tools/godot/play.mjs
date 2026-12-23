#!/usr/bin/env node
/**
 * Runs the web build in headless Chrome, takes a picture and measures how long its frames take:
 *
 *   node tools/godot/play.mjs <demo scene> [--phone] [--cpu=4] [--seconds=8] [--shot=file.png] [--url=https://...]
 *
 * --cpu slows scripts down to imitate a phone's processor. The graphics card can't be slowed, so only a real phone
 * can tell whether its GPU keeps up.
 */
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { openChrome, sleep } from './chrome.mjs';
import { ROOT } from './godot.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const a = args.find((x) => x === `--${k}` || x.startsWith(`--${k}=`)); return a === undefined ? d : a.includes('=') ? a.slice(a.indexOf('=') + 1) : true; };
const scene = args.find((a) => !a.startsWith('--')) ?? '';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const f = join(ROOT, 'public', decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!f.startsWith(join(ROOT, 'public')) || !existsSync(f) || !statSync(f).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
  createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = opt('url', `http://127.0.0.1:${server.address().port}/godot/index.html`);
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
server.close();
process.exit(code);
