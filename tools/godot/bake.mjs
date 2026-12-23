#!/usr/bin/env node
/**
 * Bakes the game's procedural art into godot/art/ (PNG textures and art.json) by running it in headless Chrome, and
 * copies its rules (module stats, ship layouts, balance, faction colours) to godot/data/rules.json:
 *
 *   node tools/godot/bake.mjs            everything
 *   node tools/godot/bake.mjs modules    only some parts: rules, modules, kit, icons, rocks, plating, wear, smoke, sky
 *
 * The parts run side by side, each in its own page. Run it after changing module or rock art, or any of those numbers.
 */
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { createServer } from 'vite';
import { openChrome } from './chrome.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'godot/art');
const ALL = ['rules', 'modules', 'kit', 'icons', 'rocks', 'plating', 'wear', 'smoke', 'sky'];
const parts = process.argv.slice(2).length ? process.argv.slice(2) : ALL;

/** Helpers in shipArt.ts whose painted-on shading the baker replaces with real shape (Recorder in sculpt.ts). */
const SWAPS = {
  metalGrad: 'function metalGrad(g: any, x0: number, y0: number, x1: number, y1: number, c: RGB, ..._: number[]): any { return g.tagged("metal", [x0, y0, x1, y1], rgb(c)); }',
  cylGrad: 'function cylGrad(g: any, x0: number, y0: number, x1: number, y1: number, c: RGB): any { return g.tagged("cyl", [x0, y0, x1, y1], rgb(c)); }',
  raisedPlate: 'function raisedPlate(g: any, x: number, y: number, w: number, h: number, k: number, c: RGB): void { g.part("plate", [x, y, w, h, k], rgb(c)); }',
  windows: 'function windows(_e: any, g: any, _pal: Palette, pts: [number, number][], w = 1.1, h = 0.8): void { for (const [x, y] of pts) g.part("window", [x, y, w, h], "#05070a"); }',
  pipe: 'function pipe(g: any, x0: number, y0: number, x1: number, y1: number, w: number, c: RGB): void { g.part("pipe", [x0, y0, x1, y1, w], rgb(c)); }',
  rivet: 'function rivet(g: any, x: number, y: number, r: number): void { g.part("rivet", [x, y, r]); }',
};
const shipArt = {
  name: 'ship-art-for-baking',
  enforce: 'pre',
  transform(code, id) {
    if (!id.includes('shipArt.ts') || !id.includes('bake')) return;
    code = code.replace(/\r\n/g, '\n');
    for (const [name, body] of Object.entries(SWAPS)) {
      const re = new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`);
      if (!re.test(code)) throw new Error(`shipArt.ts no longer has ${name}(): update SWAPS in tools/godot/bake.mjs`);
      code = code.replace(re, `${body}\n`);
    }
    const head = 'const [cv, g] = makeCanvas(W * PX, Hh * PX);';
    if (!code.includes(head)) throw new Error('turretHead() in shipArt.ts has changed: update tools/godot/bake.mjs');
    code = code.replace(head, 'void W; void Hh; const cv = null as any; const g = (globalThis as any).__head;');
    return `${code}\nexport { MODULE_ART, turretHead, headCache, ${Object.keys(SWAPS).join(', ')} };\n`;
  },
};

function crc(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    // Up filter: these textures are smooth, so differences from the row above compress well.
    raw[y * (w * 4 + 1)] = y ? 2 : 0;
    for (let i = 0; i < w * 4; i++) raw[y * (w * 4 + 1) + 1 + i] = y ? (rgba[y * w * 4 + i] - rgba[(y - 1) * w * 4 + i]) & 255 : rgba[i];
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

mkdirSync(OUT, { recursive: true });
const saver = {
  name: 'save-textures',
  configureServer(server) {
    server.middlewares.use('/__save', (req, res) => {
      const q = new URL(req.url, 'http://x').searchParams;
      const body = [];
      req.on('data', (d) => body.push(d));
      req.on('end', () => {
        const file = png(Number(q.get('w')), Number(q.get('h')), Buffer.concat(body));
        writeFileSync(join(OUT, `${q.get('name')}.png`), file);
        console.log(`  ${q.get('name')}.png  ${q.get('w')}x${q.get('h')}  ${(file.length / 1e6).toFixed(2)} MB`);
        res.end('ok');
      });
    });
  },
};
const server = await createServer({ root: ROOT, configFile: false, base: '/', logLevel: 'error', plugins: [shipArt, saver], server: { port: 5231 }, optimizeDeps: { noDiscovery: true } });
await server.listen();
const url = `${server.resolvedUrls.local[0]}tools/godot/bake.html`;
const jsonFile = join(OUT, 'art.json');
const art = existsSync(jsonFile) ? JSON.parse(readFileSync(jsonFile, 'utf8')) : {};
let failed = false;
const bake = async (part) => {
  const page = await openChrome({ url });
  try {
    await page.until('window.ready === true', 20000, /500 \(Internal|\[exception\]/);
    const t = Date.now();
    const r = await page.evaluate(`bake(${JSON.stringify(part)})`, 60000);
    if (r.failed?.length) console.log(`  not baked: ${r.failed.join('; ')}`);
    delete r.failed;
    if (r.rules) {
      mkdirSync(join(ROOT, 'godot/data'), { recursive: true });
      writeFileSync(join(ROOT, 'godot/data/rules.json'), `${JSON.stringify(r.rules, null, 1)}\n`);
      delete r.rules;
    }
    for (const [file, data] of Object.entries(r.files ?? {})) writeFileSync(join(ROOT, file), Buffer.from(data, 'base64'));
    delete r.files;
    Object.assign(art, r);
    console.log(`${part}: ${((Date.now() - t) / 1000).toFixed(1)} s`);
  } catch (e) {
    failed = true;
    console.error(`${part}: ${e.message}\n${page.logs.slice(-40).join('\n')}`);
  } finally {
    await page.close();
  }
};
const keep = () => writeFileSync(jsonFile, `${JSON.stringify(art)}\n`);
await Promise.all(parts.filter((p) => p !== 'icons').map(bake));
keep();
// The icons are made from the finished module atlas.
if (parts.includes('icons') || parts.includes('modules')) await bake('icons');
keep();
await server.close();
process.exit(failed ? 1 : 0);
