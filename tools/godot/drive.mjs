#!/usr/bin/env node
/**
 * Does everything answer? Real input, as a phone's two thumbs and with mouse and keys, against the built page. Four
 * browsers side by side, about a minute:
 *
 *   node tools/godot/drive.mjs [flight] [yard] [--touch] [--mouse] [--shots=folder] [--url=https://...]
 *
 *   flight   starting, sound, flying, mining, zoom, a fight and its music, turning the phone, pause and options
 *   yard     build mode, paint, a station and what's built on it, a fleet ship, docking, music by place, saving
 *
 * For longer stretches, played like a person would, see playthrough.mjs.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openChrome, sleep } from './chrome.mjs';
import { pilot } from './pilot.mjs';
import { option, serve } from './serve.mjs';

const shots = option('shots');

const PARTS = {
  async flight({ page, p, ev, check, soon, snap, touch }) {
    touch ? await p.hand.tap([620, 40]) : await p.hand.tap([900, 300]);
    check(await soon("audio.debug().ctx === 'running' && audio.debug().clips > 40"), 'the first tap wakes the sound up');
    check(await soon("audio.nowPlaying() === 'Driftborn' && audio.debug().level > -75"), 'the title theme plays');
    await ev("window.heard = []; { const m = audio.mixer, play = m.play.bind(m); m.play = (n, o) => { heard.push(n); play(n, o); }; } 1");
    await snap('title');
    await p.begin('new');
    await p.look();
    check(await ev("heard.includes('quest_start') && heard.includes('comm')"), 'New Game starts, and MOTH has their say');
    // Out in the open first: MINE has to say why it can't.
    await ev('for (const r of game.rocks) if (Math.hypot(r.pos.x - game.player.pos.x, r.pos.y - game.player.pos.y) < 420) r.dead = true; 1');
    if (touch) {
      await soon("!document.querySelector('.t-mine').classList.contains('hidden')"); // it comes back a moment after the talk
      await p.hand.put({ 3: await p.hand.find('.t-mine') });
      await sleep(400);
      const said = await ev('said.map((s) => s[1]).join()');
      await p.hand.put({ 3: null });
      check(/Nothing in mining range/.test(said), 'MINE with no rock near says so');
    }
    const from = await p.look();
    await ev("setInterval(() => { for (const [k, v] of Object.entries(audio.debug().loops)) if (v > 0.05) heard.push(k); }, 200); 1");
    await p.gather('scrap', (g) => g.cargo.scrap >= from.cargo.scrap + 3, 25);
    const now = await p.look();
    check(now.cargo.scrap >= from.cargo.scrap + 3 && Math.hypot(now.x - from.x, now.y - from.y) > 30, `flies to a wreck and mines it (${now.cargo.scrap - from.cargo.scrap} scrap)`);
    check(await ev("['engine', 'beam', 'bite'].every((n) => heard.includes(n))"), 'which can be heard: engine, laser and rock');

    const normal = (await p.look()).zoom;
    if (touch) for (let i = 0; i < 2; i++) { await p.hand.use('[data-t=zoomOut]'); await sleep(120); } else await p.hand.wheel(5);
    await sleep(600);
    const wide = (await p.look()).zoom;
    check(wide < normal * 0.75, `${touch ? 'the − button' : 'the wheel'} zooms out`);
    if (touch) await p.hand.pinch(1.5); else { await p.hand.press('Equal'); await p.hand.press('Equal'); }
    await sleep(1500);
    const g = await p.look();
    check(g.zoom > wide * 1.2, `${touch ? 'spreading two fingers' : 'the + key'} zooms in`);
    check(await ev("Math.abs(Number(localStorage.getItem('driftborn.preview.zoom')) - game.defaultZoom() / game.base()) < 0.02"), 'and the zoom is remembered');

    await ev("{ const q = game.player; for (const [x, y, type] of [[1, 1, 'blaster'], [1, -1, 'blaster'], [-1, 1, 'thruster'], [-1, -1, 'thruster'], [-2, 0, 'reactor'], [0, 2, 'shield']]) if (!q.partAt(x, y)) q.fit({ x, y, type }); q.restore(); heard.length = 0; spawnShip(game, 'reaver_scout', 'reavers', { x: q.pos.x + 700, y: q.pos.y - 80 }, 'raider'); } 1");
    check(await soon('audio.debug().danger >= 2', 9000), 'a Reaver close by counts as a fight');
    await p.fight();
    check(p.stats.fights[0]?.how === 'won', 'and is beaten');
    check(await ev("['contact', 'strike', 'blaster', 'reaver'].every((n) => heard.includes(n)) && (heard.includes('explosion') || heard.includes('module_break'))"), 'with its horn, the drums\' stroke, guns and a blast');
    check(await soon('audio.debug().danger === 0 && audio.debug().music.layers.fight < 0.15', 14000), 'after which the drums stop');

    if (touch) {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
      await sleep(700);
      const t1 = await ev('game.time');
      await sleep(500);
      check((await ev("getComputedStyle(document.querySelector('.t-rotate')).display !== 'none'")) && (await ev('game.time')) === t1, 'held upright, the game waits and says so');
      await snap('upright');
      await page.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 3, mobile: true });
      await sleep(600);
      check((await ev('game.time')) > t1, 'and goes on when it\'s turned back');
    }
    touch ? await p.press('[data-t=pause]', 'Pause') : await p.hand.press('Escape');
    check(await soon("game.panel === 'pause'"), 'the pause menu opens');
    await p.press('[data-action=options]', 'Options', "game.panel === 'options'");
    const bar = await ev("(() => { const e = document.querySelector('input[type=range]'), r = e.getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width]; })()"), loud = await ev('({ ...audio.volume })');
    await p.hand.tap([bar[0] + bar[2] * 0.25, bar[1]]);
    await sleep(200);
    check(await ev(`Object.entries(${JSON.stringify(loud)}).some(([k, v]) => Math.abs(audio.volume[k] - v) > 0.05)`), 'a volume slider answers');
    await snap('options');
    await p.press('[data-action=options-reset]', 'Restore defaults');
    await p.press('[data-action=options-back]', 'Back', "game.panel === 'pause'");
    await p.press('[data-action=resume]', 'Resume', "game.panel === 'none'");
  },

  async yard({ page, p, ev, check, soon, snap, touch }) {
    const { hand } = p, close = async () => { touch ? await hand.use('.build-panel > .btn.primary') : await hand.press('Escape'); await sleep(300); };
    await p.begin('new');
    await p.look();
    await ev("Object.assign(game.cargo, { scrap: 40, ore: 10, crystal: 5, voidglass: 1, credits: 9000 }); for (const s of game.ships) if (!s.isPlayer) s.dead = true; game.unlocked.add('blaster'); game.unlocked.add('armor'); game.player.fit({ x: 0, y: 2, type: 'cargo' }); 1");
    touch ? await hand.use('[data-t=build]') : await hand.press('B');
    check(await soon("game.panel === 'build'"), 'build mode opens');
    await sleep(300);
    check(await hand.use('.mod[data-arg=hull]'), 'a module can be picked from the list');
    const at = await p.cell(1, 1);
    if (!touch) { await hand.mouse(at, 'none'); await sleep(200); }
    await hand.tap(at);
    check(await soon("game.player.partAt(1, 1)?.type === 'hull'"), 'and fitted');
    await snap('fitted');
    await sleep(400);
    await hand.tap(at, 'right');
    await sleep(120);
    if (touch) await hand.tap(at);
    check(await soon('!game.player.partAt(1, 1)'), 'and taken off again');
    await hand.use('[data-action=build-tab][data-arg=paint]');
    await sleep(200);
    await hand.use('.paint[data-arg="hull:oxblood"]');
    check(await soon("game.livery.hull === 'oxblood'"), 'the ship can be painted');
    await snap('paint');
    await close();
    check(await ev("game.panel === 'none'"), 'build mode closes');

    // Bad rocks cleared away, a charter in hand: a station of one's own.
    await ev("game.flags.charters = 1; { const at = { x: -1200, y: 4600 }; Object.assign(game.player, { pos: { ...at }, vel: { x: 0, y: 0 } }); game.camera.pos = { ...at }; for (const r of game.rocks) if (Math.hypot(r.pos.x - at.x, r.pos.y - at.y) < 700) r.dead = true; } 1");
    await sleep(300);
    touch ? await hand.use('[data-t=fleet]') : await hand.press('F');
    await sleep(300);
    check(await hand.use('[data-action=found]') && (await soon('game.bases.length === 1')), 'a station can be founded');
    await ev("{ const b = game.bases[0]; for (const [x, y, type] of [[1, 0, 'truss'], [2, 0, 'yard'], [-1, 0, 'refinery'], [0, 1, 'silo'], [0, -1, 'solar'], [1, 1, 'dronebay'], [1, -1, 'repairbay'], [-1, 1, 'cannon'], [-1, -1, 'market']]) if (!b.hulk.partAt(x, y)) b.hulk.fit({ x, y, type }); Object.assign(game.cargo, { scrap: 200, ore: 60, crystal: 30, voidglass: 9, credits: 9000 }); game.player.pos = { x: b.hulk.pos.x + 60, y: b.hulk.pos.y + 150 }; game.camera.pos = { ...game.player.pos }; } 1");
    await sleep(700);
    await snap('station');
    touch ? await hand.use('.t-dock') : await hand.press('E');
    check(await soon("game.panel === 'station'"), 'and docked at');
    await ev("document.querySelector('.station-panel').scrollTop = 1e4; 1");
    await sleep(150);
    check(await hand.use('[data-action=commission]') && (await soon('game.fleet.ships.length === 1')), 'a fleet ship can be commissioned');
    await sleep(300);
    await snap('fleet_ship');
    await close();
    check(await hand.use('[data-action=build-station]') && (await soon("game.panel === 'build'")), 'the station can be built on');
    await sleep(400);
    await snap('station_build');
    await close();
    await p.undock();

    await ev("{ const h = game.station('haven'), q = game.player; Object.assign(q, { pos: { x: h.pos.x, y: h.pos.y + h.radius + 80 }, vel: { x: 0, y: 0 } }); game.camera.pos = { ...q.pos }; } 1");
    await sleep(500);
    touch ? await hand.use('.t-dock') : await hand.press('E');
    await soon("game.panel === 'station'");
    await p.look();
    check(await soon("audio.nowPlaying() === 'Haven' && audio.debug().room === 'hangar'", 9000), 'Haven has a hangar\'s echo and its waltz');
    await p.undock();
    const go = (x, y) => ev(`Object.assign(game.player, { pos: { x: ${x}, y: ${y} }, vel: { x: 0, y: 0 } }); game.camera.pos = { x: ${x}, y: ${y} }; for (const s of game.ships) if (s.faction !== 'player') s.dead = true; 1`);
    await go(26000, 9000);
    await p.look();
    check(await soon("audio.nowPlaying() === 'The Long Dark'", 12000), 'the Deep opens with its own piece');
    await go(-4600, -3700);
    await sleep(300);
    await p.look();
    check(await soon("audio.nowPlaying() === 'The Hollow' && audio.debug().room === 'cavern'", 14000), 'and so does the Hollow');
    await go(-3000, 2500);
    await p.look();
    await ev('game.save(); 1');
    const kept = await ev('({ n: game.player.design.length, paint: game.livery.hull, bases: game.bases.length, fleet: game.fleet.ships.length })');
    await page.send('Page.reload');
    await page.until("window.link && !document.getElementById('loading')", 60000);
    await p.eyes();
    await sleep(300);
    await p.begin('continue');
    await p.look();
    check(JSON.stringify(await ev('({ n: game.player.design.length, paint: game.livery.hull, bases: game.bases.length, fleet: game.fleet.ships.length })')) === JSON.stringify(kept), 'reloaded: the ship, its paint, the station and the fleet are back');
    await snap('reloaded');
  },
};

async function drive(name, touch) {
  const local = await serve(), lines = [], problem = (what) => { lines.push(`FAIL ${what}`); };
  const page = await openChrome(touch ? { width: 844, height: 390, dpr: 3, touch: true } : { width: 1280, height: 720 });
  let n = 0;
  const snap = async (what) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    writeFileSync(join(shots, `${name}_${touch ? 'touch' : 'mouse'}_${String(++n).padStart(2, '0')}_${what}.png`), await page.screenshot());
  };
  const check = (ok, what) => lines.push(`${ok ? 'ok  ' : 'FAIL'} ${what}`), soon = (e, ms = 4000) => page.until(e, ms).then(() => true, () => false);
  const p = pilot(page, { touch, log: () => undefined, problem, snap });
  try {
    await page.send('Page.navigate', { url: option('url', local.game) });
    await page.until("window.link && !document.getElementById('loading')", 90000, /\[exception\]|SCRIPT ERROR/);
    await p.eyes();
    await sleep(400);
    await PARTS[name]({ page, p, ev: p.ev, check, soon, snap, touch });
  } catch (e) { problem(e.message); await snap('error').catch(() => undefined); }
  const odd = [...new Set(page.logs.filter((l) => /^\[(error|exception|warning)\]/.test(l) && !/favicon/.test(l)))];
  check(!odd.length, `no errors on the console${odd.length ? `:\n${odd.slice(0, 6).join('\n')}` : ''}`);
  await page.close();
  local.close();
  console.log(`== ${name}, ${touch ? 'two thumbs' : 'mouse and keys'}\n${lines.join('\n')}`);
  return !lines.some((l) => l.startsWith('FAIL'));
}

const named = process.argv.slice(2).filter((a) => !a.startsWith('--')), both = !option('touch', false) === !option('mouse', false);
const jobs = (named.length ? named : Object.keys(PARTS)).flatMap((n) => [...(both || option('touch', false) ? [[n, true]] : []), ...(both || option('mouse', false) ? [[n, false]] : [])]);
const fine = await Promise.all(jobs.map(([n, t]) => drive(n, t)));
console.log(fine.every(Boolean) ? 'everything answers' : 'something is broken');
process.exit(fine.every(Boolean) ? 0 : 1);
