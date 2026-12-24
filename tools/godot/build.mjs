#!/usr/bin/env node
/**
 * Builds the Godot version of the game into public/godot/ (gitignored), which Vite then serves and builds as /godot/:
 *
 *   node tools/godot/build.mjs [--page] [--debug] [--sizes]
 *
 * There are two halves, built side by side: the Godot project (godot/, exported by the editor), and the page around it,
 * which runs the game itself (src/godot/, bundled with vite.godot.config.ts). --page builds only the second, in a few
 * seconds. --sizes lists what a player downloads.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { godot, ROOT } from './godot.mjs';

const OUT = join(ROOT, 'public/godot'), SRC = join(ROOT, 'godot'), has = (flag) => process.argv.includes(flag);
/** Runs a program; stops everything, with what it said, if it fails. */
const run = (what, args, bad = () => false) =>
  new Promise((ok) => {
    const p = spawn(what, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d) => (said += d));
    p.on('close', (code) => {
      if (code === 0 && !said.split('\n').some(bad)) return ok();
      console.error(said);
      process.exit(1);
    });
  });

/** Godot keeps textures of its own from slot 8 on, among them the one with the clock: a shader with more than seven covers it. */
function countTextures() {
  const dir = join(SRC, 'shaders');
  const whole = (f) => readFileSync(join(dir, f), 'utf8').replace(/\/\/.*$/gm, '').replace(/#include "(.+?)"/g, (_, part) => whole(part));
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.gdshader'))) {
    const n = whole(f).match(/uniform sampler2D/g)?.length ?? 0;
    if (n > 7) throw new Error(`godot/shaders/${f} reads ${n} textures; seven is the most (see common.gdshaderinc)`);
  }
}

async function engine() {
  countTextures();
  const call = (...args) => run(godot(), ['--headless', '--path', SRC, ...args], (l) => /ERROR|error:/i.test(l));
  if (!existsSync(join(SRC, '.godot/imported'))) await call('--import');
  await call(has('--debug') ? '--export-debug' : '--export-release', 'Web', join(OUT, 'shell.html'));
  // The page starts the engine itself (src/godot/main.ts), from the settings Godot filled in. Browsers may keep a file
  // for a while: a name that changes with the contents makes sure the parts always match.
  const made = join(OUT, 'shell.html'), config = JSON.parse(readFileSync(made, 'utf8').match(/GODOT_CONFIG = (\{.*\});/)[1]);
  const named = (f) => `${f}?v=${createHash('sha256').update(readFileSync(join(OUT, f))).digest('hex').slice(0, 10)}`;
  writeFileSync(join(OUT, 'engine.json'), JSON.stringify({ script: named('shell.js'), config: { ...config, mainPack: named('shell.pck') } }));
  rmSync(made);
  rmSync(join(OUT, 'shell.png'), { force: true });
  cpSync(join(SRC, 'web/public'), OUT, { recursive: true, filter: (f) => !f.endsWith('.gdignore') });
}

const page = () => run(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.godot.config.ts']);
const timed = async (name, job) => {
  const t = Date.now();
  await job();
  console.log(`${name}: ${((Date.now() - t) / 1000).toFixed(1)} s`);
};

rmSync(has('--page') ? join(OUT, 'page') : OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
await Promise.all([timed('page', page), ...(has('--page') ? [] : [timed('engine and project', engine)])]);
if (!existsSync(join(OUT, 'engine.json'))) throw new Error('Build the Godot half first: node tools/godot/build.mjs');

if (has('--sizes')) {
  let all = 0;
  for (const f of readdirSync(OUT, { recursive: true }).map((f) => f.replaceAll('\\', '/')).sort()) {
    if (!statSync(join(OUT, f)).isFile()) continue;
    const zip = gzipSync(readFileSync(join(OUT, f))).length;
    all += zip;
    console.log(f.padEnd(34), `${(statSync(join(OUT, f)).size / 1e6).toFixed(2)} MB`.padStart(10), `${(zip / 1e6).toFixed(2)} MB gzipped`.padStart(18));
  }
  console.log(`total ${(all / 1e6).toFixed(1)} MB to download`);
}
