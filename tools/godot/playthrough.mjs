#!/usr/bin/env node
/**
 * Plays the game for minutes, the way a person would, and tells how it went: what was said, every fight, the repairs
 * between them, whether everything answered, the frame rate. Look at the pictures too: they show what a log doesn't.
 * With --shots, each chapter's log is written there as it goes.
 *
 *   node tools/godot/playthrough.mjs [chapter ...] [--mouse] [--cpu=4] [--shots=folder] [--url=...] [--seed=1] [--minutes=5]
 *
 * Every chapter starts from its own save, in its own browser, all at the same time:
 *   start    a new game: scrap, thrusters, a blaster, the first two Reavers          (4 min)
 *   haven    the long way to Haven, trading, mining for the Guild, a better ship     (4 min)
 *   reavers  Clipping Wings: packs of Reavers in the Eastern Belt                    (4 min)
 *   hollow   the Hollow, the Rust, and back to report                                (3 min)
 *   deep     out beyond the Drift: sites, storms, what roams there, the star map     (4 min)
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openChrome, sleep } from './chrome.mjs';
import { pct, pilot } from './pilot.mjs';
import { option, serve } from './serve.mjs';

const touch = !option('mouse', false), shots = option('shots'), cpu = Number(option('cpu', 1));
/** Minutes a chapter may take. */
const LIMIT = Number(option('minutes', 5));
if (shots) mkdirSync(shots, { recursive: true });
const START = [[0, 0, 'core'], [1, 0, 'miner'], [-1, 0, 'cargo'], [0, -1, 'hull'], [0, 1, 'hull']];
const M4 = [...START, [-1, -1, 'thruster'], [-1, 1, 'thruster'], [1, -1, 'blaster']];
const M7 = [...M4, [-2, 0, 'reactor'], [1, 1, 'blaster'], [2, 0, 'armor'], [0, -2, 'armor']];
const ACT1 = [...M4, [1, 1, 'blaster'], [-2, 0, 'reactor'], [0, -2, 'shield'], [2, 0, 'cannon'], [0, 2, 'armor'], [2, -1, 'armor'], [2, 1, 'armor']];
const LATE = [...START, [-1, -1, 'thruster'], [-1, 1, 'thruster'], [-2, -1, 'thruster'], [-2, 1, 'thruster'], [1, -1, 'lance'], [1, 1, 'blaster'], [2, -1, 'blaster'], [2, 1, 'swarm'], [2, 0, 'gauss'],
  [3, 0, 'armor'], [-2, 0, 'reactor'], [-3, 0, 'reactor'], [-3, 1, 'reactor'], [0, -2, 'shield'], [0, 2, 'pointdef'], [-1, -2, 'armor'], [1, -2, 'armor'], [2, -2, 'armor'], [-1, 2, 'armor'], [1, 2, 'armor'], [2, 2, 'armor']];
const STORY = ['m1_wake', 'm2_thrusters', 'm3_arms', 'm4_scouts', 'm5_haven', 'm6_ore', 'm7_reavers', 'm8_hollow', 'm9_rust', 'm10_report', 'm11_alliance'];
const KNOWN = ['hull', 'thruster', 'miner', 'cargo', 'blaster'];

/** A save partway through the story. */
const save = ({ ship, at, quest = null, cargo = {}, known = [], rep = {}, flags = {} }) => {
  const upTo = quest ? STORY.indexOf(quest) : STORY.length;
  return {
    v: 3, savedAt: Date.now(), design: ship.map(([x, y, type]) => ({ x, y, type })), modules: ship.map(([x, y]) => ({ x, y, hp: 999 })), pos: { x: at[0], y: at[1] },
    cargo: { scrap: 0, ore: 0, crystal: 0, voidglass: 0, credits: 0, ...cargo }, unlocked: [...KNOWN, ...known], rep, flags, lastStation: upTo > 4 ? 'haven' : null, knownPois: ['graveyard', 'eastbelt'],
    quests: STORY.slice(0, upTo + (quest ? 1 : 0)).map((id, i) => ({ id, progress: [i < upTo ? 99 : 0], status: i < upTo ? 'complete' : 'active' })),
    explore: { charted: [], sites: {}, logs: [], rumored: [], regions: [], survey: 0 },
  };
};
const is = (id) => (g) => g.quest?.id !== id;

const CHAPTERS = {
  start: {
    async play({ p, log }) {
      await p.gather('scrap', is('m1_wake'), 120);
      await afford(p, 'thruster', 2);
      await p.build([['thruster', -1, -1], ['thruster', -1, 1]]);
      await p.look();
      await p.gather('scrap', () => p.ev("game.cargo.scrap >= 40"), 60);
      await afford(p, 'blaster', 1);
      await p.build([['blaster', 1, -1]]);
      await p.run('the scouts', 100, async (g) => {
        if (p.trouble(g)) await p.fight();
        return g.quest?.id !== 'm4_scouts';
      });
      await p.mend();
      log('ready for Haven');
    },
  },
  haven: {
    save: () => save({ ship: M4, at: [-2900, 2100], quest: 'm5_haven', cargo: { scrap: 34, ore: 12, credits: 160 } }),
    async play({ p, log, snap }) {
      if (!(await p.dock('haven', 80))) return;
      const g = await p.look();
      log(`${g.cargo.credits} credits, ${g.cargo.scrap} scrap`);
      await p.press('[data-action=buy][data-arg=reactor]', 'buying the reactor schematic', "game.unlocked.has('reactor')");
      await p.press('[data-action=sell][data-arg="scrap:10"]', 'selling scrap');
      await p.press('[data-action=journal]', 'Journal', "game.panel === 'journal'");
      await sleep(400);
      await snap('journal');
      await p.press('[data-action=close-journal]', 'closing the journal', "game.panel === 'station'");
      await p.undock();
      for (let trip = 0; trip < 3 && (await p.look()).quest?.id === 'm6_ore'; trip++) {
        const out = await p.gather('ore', is('m6_ore'), 90);
        if (out !== 'full') break;
        log('the hold is full: back to Haven');
        if (!(await p.dock('haven', 60))) break;
        await p.press('[data-action=sell][data-arg="ore:all"]', 'selling the ore');
        await p.undock();
      }
      if (!(await p.dock('haven', 60))) return;
      await p.press('[data-action=sell][data-arg="ore:10"]', 'selling some ore');
      log(`now ${(await p.look()).cargo.credits} credits`);
      await p.undock();
    },
  },
  reavers: {
    save: () => save({ ship: M7, at: [2500, 500], quest: 'm7_reavers', cargo: { scrap: 10, credits: 120 }, known: ['reactor', 'armor'], rep: { guild: 15 }, flags: { reaverPressure: true } }),
    async play({ p }) {
      await p.run('five Reavers', 230, async (g) => {
        if (g.quest?.id !== 'm7_reavers') return true;
        if (p.trouble(g)) await p.fight();
        else if (g.hull < 0.8) await p.mend(0.95, 80);
        else {
          const c = p.course(g, g.blips[0] ?? { x: 3600 + 900 * Math.cos(g.t / 12), y: 1700 + 900 * Math.sin(g.t / 12) }, 500);
          await p.fly(g, ...(c ?? [null]));
        }
        return null;
      }, true); // how many come by in that time is chance
      await p.look();
      await p.rest();
      await p.mend(0.95, 60);
    },
  },
  hollow: {
    save: () => save({ ship: ACT1, at: [-3300, -2500], quest: 'm8_hollow', cargo: { scrap: 20, credits: 400 }, known: ['reactor', 'armor', 'shield'], rep: { guild: 35 }, flags: { reaverPressure: true } }),
    async play({ p, snap }) {
      const done = (g) => g.quest?.id !== 'm8_hollow' && g.quest?.id !== 'm9_rust';
      let there = false;
      await p.run('the Rust', 250, async (g) => { // long enough to lose the ship and come back
        if (done(g)) return true;
        if (p.trouble(g)) { await p.fight(done); return null; } // more of them wake for as long as anyone stays
        if (!there && Math.hypot(g.x + 4600, g.y + 4000) < 430) { there = true; await snap('hollow'); }
        await p.fly(g, ...(p.course(g, { x: -4600 + 420 * Math.cos(g.t / 6), y: -4000 + 420 * Math.sin(g.t / 6) }, 300) ?? [null]));
        return null;
      });
      await p.dock('haven', 170, true);
      await p.look();
    },
  },
  alliance: {
    save: () => save({ ship: ACT1, at: [900, 100], quest: 'm11_alliance', cargo: { scrap: 20, ore: 38, credits: 500 }, known: ['reactor', 'armor', 'shield'], rep: { guild: touch ? 49 : 47 }, flags: { reaverPressure: true, rustAwake: true, charters: 1 } }), // with thumbs by trading, with the mouse by hunting
    async play({ p, log, snap }) {
      const done = (g) => g.quest?.id !== 'm11_alliance', standing = () => p.ev('Math.round(game.rep.values.guild)');
      if (!(await p.dock('haven', 60))) return;
      await p.press('[data-action=sell][data-arg="ore:all"]', 'selling the ore');
      log(`standing with the Guild: ${await standing()}`);
      await p.look();
      await snap('sold');
      await p.undock();
      await p.run('an ally of the Guild', 200, async (g) => {
        if (done(g)) return true;
        if (p.trouble(g)) await p.fight(done);
        else await p.fly(g, ...(p.course(g, g.blips[0] ?? { x: 3300 + 900 * Math.cos(g.t / 12), y: 1300 + 900 * Math.sin(g.t / 12) }, 500) ?? [null]));
        return null;
      }, true);
      await p.look();
      await p.rest();
      await snap('ally');
      log((await p.ev('!!game.flags.act1Complete')) ? `Act I complete; standing ${await standing()}` : `not an ally yet: ${await standing()}`);
    },
  },
  deep: {
    save: () => save({ ship: LATE, at: [-13100, -12300], cargo: { scrap: 30, credits: 900 }, known: ['reactor', 'armor', 'shield', 'cannon'], rep: { guild: 55 }, flags: { reaverPressure: true, rustAwake: true, act1Complete: true } }),
    async play({ p, log, snap, page, touch }) {
      const been = new Set(), until = Date.now() + 165000;
      let goal = null;
      await p.run('a tour of the Deep', 260, async (g) => {
        if (been.size >= 5 || Date.now() > until) return true;
        if (p.trouble(g)) { await p.fight(); return null; }
        if (g.hull < 0.6) { await p.mend(0.9, 60); return null; }
        const sites = await p.ev(`sitesNear(game.player.pos, 6000).map((s) => ({ id: s.id, kind: s.kind, x: s.pos.x, y: s.pos.y, r: s.radius }))`);
        goal = sites.find((s) => s.id === goal?.id) ?? sites.filter((s) => !been.has(s.id)).sort((a, b) => Math.hypot(a.x - g.x, a.y - g.y) - Math.hypot(b.x - g.x, b.y - g.y))[0] ?? null;
        const to = goal ?? { x: g.x + 3000, y: g.y - 1500, r: 0 }, d = Math.hypot(to.x - g.x, to.y - g.y);
        if (goal && d < goal.r * 0.55 + 320) {
          been.add(goal.id);
          log(`reached a ${goal.kind}`);
          await sleep(500);
          await snap(goal.kind);
          goal = null;
          return null;
        }
        await p.fly(g, ...(p.course(g, to, d - 200) ?? [null]));
        return null;
      });
      await p.rest();
      log(been.size >= 3 ? `saw ${been.size} places` : `PROBLEM: saw only ${been.size} places`);
      if (touch) await p.hand.tap([784, 60]); else await p.hand.press('M');
      if (await page.until("game.panel === 'map'", 2000).then(() => true, () => false)) {
        await sleep(600);
        await snap('map');
        await p.press('[data-action=close-map]', 'closing the map', "game.panel === 'none'");
      } else log('PROBLEM: the star map didn\'t open');
      const before = await p.look();
      if (touch) await p.press('[data-t=pause]', 'Pause', "game.panel === 'pause'"); else { await p.hand.press('Escape'); await sleep(300); }
      await p.press('[data-action=quit]', 'Save and quit', "game.panel === 'title'");
      await sleep(900);
      await snap('title');
      await p.begin('continue');
      const after = await p.look();
      log(Math.hypot(before.x - after.x, before.y - after.y) < 60 && before.cargo.credits === after.cargo.credits ? 'quit, continued, and everything is where it was' : 'PROBLEM: the save came back different');
    },
  },
};

/** Mines what a module costs, if it isn't in the hold yet. */
async function afford(p, type, n) {
  for (let i = 0; i < 4; i++) {
    const short = await p.ev(`Object.entries(modules.${type}.cost).map(([r, v]) => [r, v * ${n} - game.cargo[r]]).filter(([, v]) => v > 0)`);
    if (!short.length) return;
    const [what, need] = short[0], had = (await p.look()).cargo[what];
    await p.gather(what, (g) => g.cargo[what] >= had + need, 110);
  }
}

async function chapter(name, index) {
  const { save: made, play } = CHAPTERS[name], lines = [], problems = [], t0 = Date.now(), local = await serve();
  const page = await openChrome({ ...(touch ? { width: 844, height: 390, dpr: 3, touch: true } : { width: 1280, height: 720 }), cpu });
  const clock = () => { const s = (Date.now() - t0) / 1000; return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
  const log = (what) => { lines.push(`  ${clock()}  ${what}`); if (shots) appendFileSync(join(shots, `${name}_${touch ? 'touch' : 'mouse'}.log`), `${lines.at(-1)}\n`); if (what.startsWith('PROBLEM: ')) problems.push(`${clock()} ${what.slice(9)}`); };
  const problem = (what) => log(`PROBLEM: ${what}`);
  let pictures = 0, dice = (Number(option('seed', 1)) + index) * 7919;
  const random = () => ((dice = (dice * 48271) % 2147483647) / 2147483647);
  const snap = async (what) => {
    if (shots) writeFileSync(join(shots, `${name}_${touch ? 'touch' : 'mouse'}_${String(++pictures).padStart(2, '0')}_${what}.png`), await page.screenshot());
  };
  const p = pilot(page, { touch, log, problem, snap, random }), marks = [];
  try {
    if (made) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `if (!localStorage.getItem('driftborn.preview.save')) localStorage.setItem('driftborn.preview.save', ${JSON.stringify(JSON.stringify(made()))});` });
    await page.send('Page.navigate', { url: option('url', local.game) });
    await page.until("window.link && !document.getElementById('loading')", 90000, /\[exception\]|SCRIPT ERROR/);
    await p.eyes();
    await sleep(500);
    await p.begin(made ? 'continue' : 'new');
    // The frame rate and the script's time, once a second. Not behind menus: only a third of the frames are drawn there.
    await p.ev("window.pulse = []; let calm = 0; setInterval(() => { const r = link.report(); calm = game.paused ? 0 : calm + 1; if (calm > 2) pulse.push([r.fps, r.busy, r.quality, Date.now()]); }, 1000); 1");
    const late = setTimeout(() => p.stop(`out of time after ${LIMIT} minutes`), LIMIT * 60000);
    await play({ p, page, log, snap, touch }).finally(() => clearTimeout(late));
    await p.rest();
    await snap('end');
  } catch (e) { problem(e.message); await snap('error').catch(() => undefined); }
  marks.push(...await p.ev('window.pulse ?? []').catch(() => []));
  const sorted = (i) => marks.map((m) => m[i]).sort((a, b) => a - b), at = (a, q) => (a.length ? a[Math.floor(q * (a.length - 1))] : 0);
  const slow = marks.reduce((a, b) => (b[0] < a[0] ? b : a), marks[0] ?? [0, 0, 0, t0]), when = Math.max(0, (slow[3] - t0) / 1000);
  const odd = [...new Set(page.logs.filter((l) => /^\[(error|exception|warning)\]/.test(l) && !/favicon/.test(l)))];
  if (odd.length) problem(`the browser's console: ${odd.slice(0, 4).join(' | ')}`);
  await page.close();
  local.close();
  const s = p.stats;
  return [
    `== ${name} (${touch ? 'two thumbs' : 'mouse and keys'}), ${clock()}`, ...lines,
    `  ${s.fights.length} fights: ${s.fights.map((f) => `${f.how} in ${f.seconds} s, hull down to ${pct(f.low)}`).join('; ') || 'none'}; ship lost ${s.lost} times`,
    `  quiet between them: ${s.quiet.join(', ') || '-'} s; mended: ${s.mended.join(', ') || '-'}; mining laser pressed ${s.presses} times, answered ${s.answered}${s.early.length ? `, let go too soon to tell after ${s.early.map((t) => t.toFixed(1)).join(', ')} s` : ''}`,
    `  ${at(sorted(0), 0.5)} fps, slowest second ${slow[0]} (at ${Math.floor(when / 60)}:${String(Math.floor(when % 60)).padStart(2, '0')}); script ${at(sorted(1), 0.5).toFixed(1)} ms a frame, ${at(sorted(1), 0.95).toFixed(1)} at worst; picture quality step ${Math.max(0, ...sorted(2))}`,
    problems.length ? `  ${problems.length} PROBLEMS:\n    ${problems.join('\n    ')}` : '  no problems', '',
  ].join('\n');
}

const names = process.argv.slice(2).filter((a) => !a.startsWith('--')), list = names.length ? names : Object.keys(CHAPTERS);
let bad = false;
await Promise.all(list.map(async (n, i) => { const text = await chapter(n, i); bad ||= text.includes('PROBLEMS:'); console.log(text); }));
process.exit(bad ? 1 : 0);
