#!/usr/bin/env node
/**
 * Opens the built Godot version in headless Chrome and takes pictures of it:
 *
 *   node tools/godot/look.mjs [--phone] [--cpu=4] [--out=folder] [--run=file.js] [--url=https://...] [--shaders]
 *
 * --run is a script for a list of pictures: `export default [{ name, seconds, set }]`, where `set` is code for the page
 * (it has window.game, show, link) that runs before the wait of so many seconds. Without it: the title, then a new game.
 * --shaders lists how long the browser took to build each of them.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openChrome, sleep } from './chrome.mjs';
import { option as opt, serve } from './serve.mjs';

const phone = !!opt('phone', false), out = opt('out', '.');
const local = await serve();
const [width, height] = String(opt('size', phone ? '844x390' : '1280x720')).split('x').map(Number);
const page = await openChrome({ width, height, dpr: phone ? 3 : Number(opt('dpr', 1)), touch: phone, cpu: Number(opt('cpu', 1)), sound: true });
const list = opt('run') ? (await import(pathToFileURL(resolve(opt('run'))).href)).default : [
  { name: 'title', seconds: 1 },
  { name: 'start', seconds: 3, set: "document.querySelector('[data-action=new]')?.click()" },
];

/** Runs in the page: times how long each shader program takes to build. They're told apart by the names in them. */
function timeShaders() {
  const get = HTMLCanvasElement.prototype.getContext, built = (window.__built = []);
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    const gl = get.call(this, type, options);
    if (type !== 'webgl2' || !gl || gl.__timed) return gl;
    gl.__timed = true;
    const source = new Map(), parts = new Map(), real = (f) => gl[f].bind(gl);
    const src = real('shaderSource'), attach = real('attachShader'), link = real('linkProgram'), ask = real('getProgramParameter');
    gl.shaderSource = (s, text) => { source.set(s, text); src(s, text); };
    gl.attachShader = (p, s) => { parts.set(p, `${parts.get(p) ?? ''}${source.get(s)}`); attach(p, s); };
    gl.linkProgram = (p) => {
      const names = [...new Set([...(parts.get(p) ?? '').matchAll(/\bm_([a-z_0-9]+)/g)].map((m) => m[1]))].slice(0, 9).join(' '), t = performance.now();
      console.debug(`building: ${names}`);
      link(p);
      ask(p, gl.LINK_STATUS); // waits until it's built
      built.push([performance.now() - t, names, (parts.get(p) ?? '').length]);
      console.debug(`built in ${(performance.now() - t).toFixed(0)} ms`);
    };
    return gl;
  };
}

let code = 0;
mkdirSync(out, { recursive: true });
try {
  if (opt('shaders')) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${timeShaders})()` });
  const t0 = Date.now();
  await page.send('Page.navigate', { url: opt('url', local.game) });
  await page.until("window.link && !document.getElementById('loading')", 60000, /\[exception\]|didn't start|SCRIPT ERROR/);
  console.log(`started after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  for (const { name, seconds = 1, set } of list) {
    if (set) {
      const said = await page.evaluate(`(async () => { ${set} })()`);
      if (said !== undefined && said !== null) console.log(`${name}:`, typeof said === 'string' ? said : JSON.stringify(said));
    }
    await sleep(seconds * 1000);
    const r = await page.evaluate('link.report()');
    console.log(`${name}: ${r.fps} fps, script ${r.busy.toFixed(2)} ms, ${r.hulls} hulls, ${r.rocks} rocks, ${r.lights} lights, ${r.ink} marks`);
    writeFileSync(join(out, `${name}.png`), await page.screenshot());
  }
  if (opt('shaders')) for (const [ms, names, size] of (await page.evaluate('__built')).sort((a, b) => b[0] - a[0]).slice(0, 24)) console.log(`${ms.toFixed(0).padStart(6)} ms  ${String(size).padStart(6)}  ${names}`);
} catch (e) {
  console.error(e.message);
  code = 1;
}
const loud = page.logs.filter((l) => !/Godot Engine|OpenGL API|Build configuration|^\[log\] $/.test(l) && (code || !l.startsWith('[debug]')));
if (loud.length) console.log([...new Set(loud)].slice(code ? -40 : 0).slice(0, 40).join('\n').slice(0, 5000));
await page.close();
local.close();
process.exit(code);
