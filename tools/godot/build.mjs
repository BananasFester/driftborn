#!/usr/bin/env node
/**
 * Exports the Godot version of the game to public/godot/ (gitignored), which Vite then serves and builds as /godot/:
 *
 *   node tools/godot/build.mjs [--debug]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { godot, ROOT } from './godot.mjs';

const OUT = join(ROOT, 'public/godot'), SRC = join(ROOT, 'godot');
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const run = (...args) => {
  const r = spawnSync(godot(), ['--headless', '--path', SRC, ...args], { encoding: 'utf8' });
  const bad = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => /ERROR|error:/i.test(l));
  if (r.status !== 0 || bad.length) {
    console.error(`${r.stdout}\n${r.stderr}`);
    process.exit(1);
  }
};
if (!existsSync(join(SRC, '.godot/imported'))) run('--import');
run(process.argv.includes('--debug') ? '--export-debug' : '--export-release', 'Web', join(OUT, 'index.html'));
const files = (dir) => readdirSync(dir, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => !f.endsWith('.gdignore') && statSync(join(dir, f)).isFile()).sort();
const hash = (...paths) => paths.reduce((h, p) => h.update(readFileSync(p)), createHash('sha256')).digest('hex').slice(0, 10);
const extra = files(join(SRC, 'web/public'));
cpSync(join(SRC, 'web/public'), OUT, { recursive: true, filter: (f) => !f.endsWith('.gdignore') });

// Browsers may keep a file for a while. A name that changes with the contents makes sure the parts always match.
const html = join(OUT, 'index.html');
let page = readFileSync(html, 'utf8');
for (const f of readdirSync(OUT)) {
  if (!/^index\.(js|pck)$/.test(f)) continue;
  const v = hash(join(OUT, f));
  page = page.replaceAll(`"${f}"`, `"${f}?v=${v}"`);
  if (f.endsWith('.pck')) page = page.replace('GODOT_CONFIG = {', `GODOT_CONFIG = {"mainPack":"${f}?v=${v}",`);
}
page = page.replace('"audio.js"', `"audio.js?v=${hash(...extra.map((f) => join(OUT, f)))}"`); // it asks for its own files the same way
writeFileSync(html, page);

let all = 0;
for (const f of files(OUT)) {
  const zip = gzipSync(readFileSync(join(OUT, f))).length;
  all += zip;
  console.log(f.padEnd(28), `${(statSync(join(OUT, f)).size / 1e6).toFixed(2)} MB`.padStart(10), `${(zip / 1e6).toFixed(2)} MB gzipped`.padStart(18));
}
console.log(`total ${(all / 1e6).toFixed(1)} MB to download`);
