/**
 * Do both versions still play the same? node tools/godot/same.mjs [fights]
 *
 * Runs the live game and the Godot version's page (without the engine) side by side, compares the world they make, down to
 * every rock and some places in the Deep, and lets the fight simulator (tools/fightsim.ts) fight the same fights in both,
 * 200 of each kind. Win rates may differ by chance: more than 3 standard deviations (sd) apart is a reason to look closer.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, normalizePath } from 'vite';
import { openChrome } from './chrome.mjs';

const ROOT = normalizePath(join(dirname(fileURLToPath(import.meta.url)), '../..')), EACH = Number(process.argv[2] ?? 200), AT_ONCE = 20;
const FIGHTS = [
  ['two scouts, the first fight', "{ build: sim.BUILDS.m4, foes: 'scouts', style: 'circle', skill: 'ok' }"],
  ['Reaver packs, Clipping Wings', "{ build: sim.BUILDS.m7, foes: 'pairs', style: 'circle', skill: 'ok' }"],
  ['four husks, end of Act I', "{ build: sim.BUILDS.act1, foes: Array(4).fill('rust_husk'), faction: 'rust', style: 'circle', skill: 'ok' }"],
  ['the Deep, danger III', "{ build: sim.BUILDS.late, foes: 'deep', tier: 3, rust: 0.4, style: 'kite', skill: 'ok' }"],
];
const WORLD = `import('/@fs/${ROOT}/src/game/universe.ts').then((u) => {
  game.newGame();
  const near = (v) => Math.round(v * 100) / 100;
  return JSON.stringify([
    game.rocks.map((r) => [r.kind, near(r.pos.x), near(r.pos.y), near(r.baseRadius), r.amount, r.resource, r.blueprint]),
    game.stations.map((s) => [s.id, s.pos, s.faction]),
    [[-13100, -12300], [21000, 4000], [-3000, 30000], [45000, -40000]].map(([x, y]) => [u.regionAt({ x, y }), u.sitesNear({ x, y }, 9000).map((s) => [s.id, s.kind, s.name, near(s.pos.x), near(s.pos.y)])]),
  ]);
})`;

async function version(config, port) {
  const server = await createServer({ ...config, server: { port, hmr: false, fs: { allow: [ROOT] } }, logLevel: 'silent' });
  await server.listen();
  const page = await openChrome({ url: server.resolvedUrls.local[0], width: 900, height: 600 });
  try {
    await page.until('window.game && !(game instanceof HTMLElement) && !!game.update', 40000);
    await page.evaluate(`import('/@fs/${ROOT}/tools/fightsim.ts').then((m) => { window.sim = m; return 1; })`);
    const world = await page.evaluate(WORLD), fights = [];
    for (const [, how] of FIGHTS) {
      const sum = { n: 0, wins: 0, hull: 0 };
      while (sum.n < EACH) { // a page has to answer within twelve seconds
        const r = JSON.parse(await page.evaluate(`JSON.stringify(sim.batch(${how}, ${AT_ONCE}))`)), wins = Math.round(r.winRate * r.n);
        sum.n += r.n;
        sum.wins += wins;
        sum.hull += (r.hullLeft ?? 0) * wins;
      }
      fights.push({ rate: sum.wins / sum.n, hull: sum.wins ? sum.hull / sum.wins : 0, n: sum.n });
    }
    return { world, fights };
  } finally {
    await page.close();
    await server.close();
  }
}

const [live, godot] = await Promise.all([version({ root: ROOT }, 5241), version({ configFile: `${ROOT}/vite.godot.config.ts` }, 5242)]);
let bad = live.world !== godot.world;
console.log(`the world: ${bad ? 'DIFFERENT' : 'the same'} (${live.world.length} characters of it)`);
const pct = (v) => `${(v * 100).toFixed(1)}%`;
FIGHTS.forEach(([what], i) => {
  const a = live.fights[i], b = godot.fights[i], p = (a.rate + b.rate) / 2, sd = Math.sqrt((p * (1 - p) * 2) / a.n), off = sd ? Math.abs(a.rate - b.rate) / sd : 0;
  bad ||= off > 3;
  console.log(`${what.padEnd(30)} won: live ${pct(a.rate)}, Godot ${pct(b.rate)} (${off.toFixed(1)} sd${off > 3 ? ': TOO FAR APART' : ''}); hull left after a win: ${pct(a.hull)}, ${pct(b.hull)}`);
});
process.exit(bad ? 1 : 0);
