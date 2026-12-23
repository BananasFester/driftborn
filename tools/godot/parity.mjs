#!/usr/bin/env node
/**
 * Runs the same scripted fights in both versions of the game, the TypeScript one (tools/fightsim.ts, in headless
 * Chrome) and the Godot one (godot/test/fights.gd), and prints them side by side:
 *
 *   node tools/godot/parity.mjs [fights per row, default 160]
 */
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { openChrome } from './chrome.mjs';
import { godot } from './godot.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const N = Number(process.argv[2] ?? 160);
const ROWS = [['raider', 'circle', 'good'], ['raider', 'circle', 'poor'], ['raider', 'charge', 'ok'], ['pair', 'circle', 'ok']];
const FOES = { raider: ['reaver_raider'], pair: ['reaver_raider', 'reaver_raider'] };

function runGodot(row) {
  return new Promise((ok, fail) => {
    const p = spawn(godot(), ['--headless', '--path', `${ROOT}/godot`, '-s', 'test/fights.gd', '--', ...row, String(N)]);
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', () => { const line = out.split('\n').find((l) => l.startsWith('{')); if (line) ok(JSON.parse(line)); else fail(new Error(out)); });
  });
}
const server = await createServer({ root: ROOT, configFile: false, base: '/', logLevel: 'error', server: { port: 5232 } });
await server.listen();
async function runOld([foes, style, skill]) {
  const page = await openChrome({ url: server.resolvedUrls.local[0] });
  try {
    await page.until("window.game && window.game.constructor.name !== 'HTMLCanvasElement' && !!window.game.newGame", 20000);
    // An empty field and no newcomers, as in the Godot test.
    await page.evaluate('{ const start = game.newGame; game.newGame = function () { start.call(this); this.rocks = []; this.spawner.update = () => {}; }; } 0');
    return await page.evaluate(`import('/tools/fightsim.ts').then((s) => s.batch({ build: s.BUILDS.act1, foes: ${JSON.stringify(FOES[foes])}, style: '${style}', skill: '${skill}' }, ${N}))`);
  } finally {
    await page.close();
  }
}
const [old, now] = await Promise.all([Promise.all(ROWS.map(runOld)), Promise.all(ROWS.map(runGodot))]);
await server.close();
console.log(`${N} fights per row, act1 ship`.padEnd(30), 'win rate      hull left     lowest hull   seconds');
ROWS.forEach((r, i) => {
  const pair = (k) => `${String(old[i][k]).padStart(5)} ${String(now[i][k]).padStart(5)}  `;
  console.log(r.join(' ').padEnd(30), pair('winRate'), pair('hullLeft'), pair('lowest'), pair('time'));
});
console.log(' '.repeat(31) + 'old   new     '.repeat(4));
process.exit(0);
