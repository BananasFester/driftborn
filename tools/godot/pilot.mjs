/**
 * Plays the real game through the browser's own input: `look` is what a person sees on the screen and the radar, the
 * rest is what their hands do about it. Aim is a moment late and never quite right. Used by drive.mjs (does everything
 * answer?) and playthrough.mjs (chapters of the story).
 */
import { FINGERS, hands } from './hands.mjs';
import { sleep } from './chrome.mjs';

/** Runs in the page once the game is up. */
const EYES = `
  window.said = [];
  { const msg = game.msg.bind(game); game.msg = (t, c) => { said.push([game.time, t]); msg(t, c); }; }
  window.look = () => {
    const g = game, p = g.player, c = g.camera, now = said.splice(0);
    const state = { panel: g.panel, talk: g.ui.dialogue.active, started: g.started, said: now, w: c.w, h: c.h, zoom: c.zoom, cx: c.pos.x, cy: c.pos.y, stick: g.touch.aim.mag > 0.5 ? Math.atan2(g.touch.aim.y, g.touch.aim.x) : null };
    if (!p || !g.started) return state;
    const far = (o) => Math.hypot(o.pos.x - p.pos.x, o.pos.y - p.pos.y), q = g.quests.active()[0], s = p.stats;
    return Object.assign(state, {
      t: g.time, dead: p.dead, docked: g.dockedAt ? g.dockedAt.id : null, near: g.nearestDockable()?.id ?? null,
      x: p.pos.x, y: p.pos.y, a: p.angle, vx: p.vel.x, vy: p.vel.y, speed: Math.hypot(p.vel.x, p.vel.y), acc: s.accel, top: s.topSpeed,
      hull: p.hull / s.maxHull, shield: s.maxShield ? p.shield / s.maxShield : 1, out: p.offline.length, armed: s.dps > 0, range: s.weaponRange || 500, reach: s.miningRange, laser: p.modules.some((m) => m.type === 'miner'),
      cargo: { ...g.cargo }, free: g.cargoFree(), beam: !!(p.beam && p.beam.hot), mark: g.touch.active ? (g.reachable()?.id ?? null) : null, kills: window.__kills,
      quest: q ? { id: q.def.id, title: q.def.title, done: q.state.progress[0] } : null, danger: audio.debug().danger,
      foes: g.ships.filter((o) => o !== p && !o.dead && !o.routed && g.rep.hostile('player', o.faction) && far(o) < 1700)
        .map((o) => ({ id: o.id, x: o.pos.x, y: o.pos.y, vx: o.vel.x, vy: o.vel.y, hull: o.hull / o.stats.maxHull, d: far(o), armed: o.stats.dps > 0 || !!o.questTag || o.faction === 'rust', who: o.name, n: o.design.length })).sort((a, b) => a.d - b.d).slice(0, 5),
      // Red on the radar, but not what sits under the guns of Gallows Rock.
      blips: g.ships.filter((o) => o !== p && !o.dead && !o.routed && g.rep.hostile('player', o.faction) && far(o) < 3000 && Math.hypot(o.pos.x - 5200, o.pos.y - 3400) > 1200)
        .map((o) => ({ x: o.pos.x, y: o.pos.y, d: far(o) })).sort((a, b) => a.d - b.d).slice(0, 1),
      rocks: g.rocks.filter((r) => !r.dead && far(r) < 4000).map((r) => ({ id: r.id, x: r.pos.x, y: r.pos.y, r: r.radius, d: far(r) - r.radius, has: r.resource })).sort((a, b) => a.d - b.d).slice(0, 24),
      guns: g.stations.filter((o) => o.weapon && g.rep.hostile('player', o.faction) && far(o) < o.weapon.range + 250).map((o) => ({ who: o.name, x: o.pos.x, y: o.pos.y, d: far(o), reach: o.weapon.range }))[0] ?? null,
      stations: Object.fromEntries(g.stations.map((o) => [o.id, [o.pos.x, o.pos.y, o.radius]])),
    });
  };
  window.__kills = 0;
  game.bus.on?.((e) => { if (e.type === 'killed' && e.byPlayer) window.__kills++; });
  1`;

export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** Where the thumbs land, on a phone 844 points wide. */
const LEFT = [112, 290], RIGHT = [742, 220];

export function pilot(page, { touch, log, problem, snap, random = Math.random }) {
  const hand = hands(page, { touch }), ev = (e) => page.evaluate(e);
  const stats = { fights: [], presses: 0, answered: 0, early: [], lost: 0, mended: [], quiet: [] };
  let halt = null, mineAt = null, flying = false, aiming = false, digging = false, shake = 0, lastFight = null, seen = null, wanted = null, askew = 0;

  /** Takes a look; reads what's said, taps through what people say, and starts again if the ship was lost. */
  async function look() {
    for (;;) {
      if (halt) throw new Error(halt);
      const g = await ev('look()');
      for (const [, text] of g.said) if (!/^\+/.test(text)) log(`"${text}"`);
      if (g.quest && g.quest.id !== seen) {
        seen = g.quest.id;
        log(`quest: ${g.quest.title}`);
      }
      if (g.talk) {
        await rest();
        await sleep(430);
        if (touch) await hand.use('#dialogue');
        else await hand.press('Space');
        continue;
      }
      if (g.panel === 'dead') {
        stats.lost++;
        log('ship lost; back from the backups');
        await rest();
        await sleep(700);
        await snap('lost');
        if (!(await hand.use('[data-action=respawn]'))) problem('the respawn button can\'t be pressed');
        await sleep(500);
        continue;
      }
      if (g.dead) { // it's coming apart: nothing to steer until the panel opens
        await rest();
        await sleep(150);
        continue;
      }
      return g;
    }
  }

  async function rest() {
    flying = aiming = digging = false;
    wanted = null;
    await hand.rest();
  }

  /** Runs `step` with a fresh look every 55 ms or so until it returns something. */
  /** Repeats a step until it returns something. `chance`: whether it comes to an end isn't up to the game or the pilot. */
  async function run(what, seconds, step, chance = false) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(50)) {
      const g = await look(), out = await step(g);
      if (out) return out;
    }
    (chance ? log : problem)(`${what}: not done after ${seconds} s`);
    await rest();
    await snap('stuck');
    return null;
  }

  // ---------------------------------------------------------------------------------------------- hands

  /** Flies that way: the left stick, or turning with A and D and pushing with W. Null lets go. */
  async function fly(g, angle, power = 1) {
    if (touch) {
      if (angle === null) {
        flying = false;
        return hand.put({ 1: null });
      }
      if (!flying) await hand.put({ 1: LEFT });
      flying = true;
      const r = 10 + 54 * power;
      return hand.put({ 1: [LEFT[0] + Math.cos(angle) * r, LEFT[1] + Math.sin(angle) * r] });
    }
    if (angle === null) return hand.keys([]);
    const off = wrap(angle - g.a);
    return hand.keys([...(off > 0.09 ? ['D'] : off < -0.09 ? ['A'] : []), ...(Math.abs(off) < 0.6 ? ['W'] : [])]);
  }

  const onScreen = (g, at) => [clamp((at.x - g.cx) * g.zoom + g.w / 2, 8, g.w - 8), clamp((at.y - g.cy) * g.zoom + g.h / 2, 8, g.h - 8)];

  /** Shoots there: the right stick, or the mouse. Null stops. */
  async function shoot(g, at) {
    if (!at) {
      if (!aiming) return;
      aiming = false;
      wanted = null;
      return touch ? hand.put({ 2: null }) : hand.mouse(undefined, 'none');
    }
    if (touch) {
      const a = Math.atan2(at.y - g.y, at.x - g.x);
      if (wanted !== null) askew = g.stick === null || Math.abs(wrap(g.stick - wanted)) > 0.35 ? askew + 1 : 0;
      if (askew === 8) problem(`the aiming stick doesn't follow the thumb: ${g.stick === null ? 'it stands still' : `off by ${Math.round(Math.abs(wrap(g.stick - wanted)) * 57)} degrees`}`);
      wanted = a;
      if (!aiming) await hand.put({ 2: RIGHT });
      aiming = true;
      return hand.put({ 2: [RIGHT[0] + Math.cos(a) * 50, RIGHT[1] + Math.sin(a) * 50] });
    }
    aiming = true;
    return hand.mouse(onScreen(g, at), 'left');
  }

  /** Holds the mining laser on a rock: the MINE button, or the right mouse button over the rock. */
  async function mine(g, rock) {
    if (!rock) {
      if (!digging) return;
      digging = false;
      return touch ? hand.put({ 3: null }) : hand.mouse(undefined, 'none');
    }
    digging = true;
    if (!touch) return hand.mouse(onScreen(g, rock), 'right');
    mineAt ??= (await hand.find('.t-mine')) ?? (await sleep(300), await hand.find('.t-mine')); // it comes back a moment after a talk
    if (!mineAt) return problem('there is no MINE button');
    return hand.put({ 3: mineAt });
  }

  /** The way to `to` with the present speed taken into account; null means let go. Bends around rocks (not `goal`). */
  function course(g, to, gap, goal = null) {
    const a = Math.atan2(to.y - g.y, to.x - g.x), want = Math.min(g.top * 0.97, Math.sqrt(Math.max(0, gap) * g.acc * 0.9));
    const ex = Math.cos(a) * want - g.vx, ey = Math.sin(a) * want - g.vy, e = Math.hypot(ex, ey);
    if (e < 16) return null;
    let way = Math.atan2(ey, ex);
    for (const r of g.rocks) {
      if (r.id === goal || r.d > 90 + g.speed * 0.9 || Math.hypot(to.x - g.x, to.y - g.y) < r.d) continue;
      const at = Math.atan2(r.y - g.y, r.x - g.x), wide = Math.asin(Math.min(1, (r.r + 48) / (r.d + r.r))), off = wrap(way - at);
      if (Math.abs(off) < wide) way = at + (off < 0 ? -wide : wide);
    }
    return [way, clamp(e / 70, 0.25, 1)];
  }

  // ---------------------------------------------------------------------------------------------- what to do

  const trouble = (g) => g.foes.find((f) => f.armed && f.d < 1200);
  /** Away from a hostile station, if its guns are close to reaching this far. */
  const clear = (g) => g.guns && Math.atan2(g.y - g.guns.y, g.x - g.guns.x);

  /** Fights until nobody armed is near, or `enough` says to leave it. */
  async function fight(enough = () => false) {
    let g = await look();
    if (!trouble(g)) return;
    await mine(g, null);
    const from = g.t, hull = g.hull, who = new Set(), late = [], before = stats.lost;
    let orbit = random() < 0.5 ? 1 : -1, turn = g.t + 5, calm = 0, low = hull, pictured = false, drums = false, warned = false;
    if (lastFight !== null) stats.quiet.push(Math.round(from - lastFight));
    log(`fight: ${g.foes.filter((f) => f.d < 1700).map((f) => f.who).join(', ')}; hull ${pct(hull)}`);
    const over = await run('a fight', 150, async (s) => {
      g = s;
      if (stats.lost > before) return 'lost'; // rebuilt at a station
      if (enough(s)) return 'left it';
      low = Math.min(low, s.hull);
      drums ||= s.danger >= 2;
      const foe = s.foes.find((f) => f.armed) ?? s.foes[0];
      if (!foe || foe.d > 1500 || !foe.armed) {
        await shoot(s, null);
        calm ||= s.t;
        if (s.t - calm > 1.2) return 'won';
        await fly(s, null);
        return null;
      }
      calm = 0;
      s.foes.forEach((f) => who.add(f.who));
      late.push(foe);
      const old = late.length > 3 ? late.shift() : late[0]; // about 200 ms ago
      const a = Math.atan2(foe.y - s.y, foe.x - s.x), like = clamp(s.range * 0.62, 240, 430);
      if (s.t > turn) { turn = s.t + 4 + random() * 5; if (random() < 0.35) orbit = -orbit; }
      if (s.guns && !warned) { warned = true; log(`too close to ${s.guns.who} (${s.guns.d.toFixed(0)}): pulling away`); }
      await fly(s, clear(s) ?? a + (foe.d > like + 130 ? 0 : foe.d < like - 110 ? orbit * 2.3 : orbit * 1.5));
      shake += (random() - 0.5) * 0.09 - shake * 0.12;
      const lead = touch ? 0 : (old.d / 900) * 0.75, d = old.d, tx = old.x + (old.vx - s.vx * 0.5) * lead - s.x, ty = old.y + (old.vy - s.vy * 0.5) * lead - s.y, aim = Math.atan2(ty, tx) + shake;
      await shoot(s, foe.d < s.range * 1.05 ? { x: s.x + Math.cos(aim) * d, y: s.y + Math.sin(aim) * d } : null);
      if (!pictured && foe.d < 520 && s.t - from > 3) { pictured = true; await snap('fight'); }
      return null;
    });
    await rest();
    lastFight = g.t;
    stats.fights.push({ seconds: Math.round(g.t - from), low, end: g.hull, how: over ?? 'never ended' });
    if (!drums && low < hull) problem('the music never noticed a fight');
    log(over === 'lost' ? 'lost it' : `${over ?? 'gave up'} after ${(g.t - from).toFixed(0)} s: ${[...who].join(', ')}; hull ${pct(g.hull)}, lowest ${pct(low)}`);
  }

  /** Flies there, fighting whatever comes. In a hurry it only shoots on the way. */
  async function go(to, within, what, seconds = 90, hurry = false) {
    let stuck = 0, last = null;
    const there = await run(`flying to ${what}`, seconds, async (g) => {
      const foe = trouble(g);
      if (foe && !hurry) { await fight(); return null; }
      if (hurry) await shoot(g, foe && foe.d < g.range ? foe : null);
      const d = Math.hypot(to.x - g.x, to.y - g.y);
      if (d < within) return g;
      const c = course(g, to, d - within * 0.6);
      await fly(g, ...(c ?? [null]));
      if (last && c && g.speed < 15 && g.t - last.t < 1) stuck += g.t - last.t; else stuck = 0;
      last = g;
      if (stuck > 5) { stuck = 0; problem(`stuck on the way to ${what}`); await snap('stuck'); }
      return null;
    });
    if (hurry) await shoot(there ?? {}, null);
    await fly(there ?? {}, null);
    return there;
  }

  /** Mines rocks that hold `what` until `done` says so, or the hold is full. */
  async function gather(what, done, seconds = 150) {
    let goal = null, since = null, ok = false, pictured = false; // a new game's clock starts at 0, so 0 is a time
    const spent = new Set();
    const release = (g) => { // a press that ends before the laser was seen isn't an unanswered one, but say how long it was
      if (since !== null && !ok) stats.early.push(g.t - since);
      since = null;
    };
    const out = await run(`gathering ${what}`, seconds, async (g) => {
      if (done(g)) { release(g); return 'done'; }
      if (g.free <= 0) { release(g); return 'full'; }
      if (trouble(g)) { release(g); await mine(g, null); await fight(); goal = null; return null; }
      const rock = g.rocks.find((r) => r.id === goal) ?? g.rocks.find((r) => r.has === what && !spent.has(r.id));
      if (!rock) { problem(`no ${what} to be found`); return 'none'; }
      if (rock.id !== goal) { release(g); goal = rock.id; }
      const right = touch ? g.mark !== null && g.rocks.find((r) => r.id === g.mark)?.has === what : rock.d < g.reach * 0.7;
      if (right && g.speed < 90) {
        await fly(g, null);
        await mine(g, rock);
        if (since === null) { since = g.t; ok = false; stats.presses++; }
        if (g.beam && !ok) { ok = true; stats.answered++; }
        if (g.beam && !pictured && g.t - since > 1.2) { pictured = true; await snap(`mining_${what}`); }
        if (!ok && g.t - since > 1.2) {
          problem(`the mining laser didn't answer (rock ${rock.d.toFixed(0)} away, reach ${g.reach}, laser ${g.laser ? 'works' : 'out'})`);
          await mine(g, null);
          spent.add(goal);
          goal = since = null;
        }
        return null;
      }
      if (digging && rock.d < g.reach) return null; // drifting past: keep at it
      await mine(g, null);
      release(g);
      await fly(g, ...(course(g, rock, rock.d - g.reach * 0.35, rock.id) ?? [null]));
      return null;
    });
    await rest();
    return out;
  }

  /** Waits for MOTH's repairs, away from trouble. */
  async function mend(to = 0.97, seconds = 100) {
    const g0 = await look();
    if (g0.hull >= to) return;
    await run('repairs', seconds, async (g) => {
      if (trouble(g)) { await fight(); return null; }
      await fly(g, clear(g));
      return g.hull >= to && !g.guns;
    });
    const g = await look();
    stats.mended.push(`${pct(g0.hull)} to ${pct(g.hull)} in ${(g.t - g0.t).toFixed(0)} s`);
    log(`mended from ${pct(g0.hull)} to ${pct(g.hull)} in ${(g.t - g0.t).toFixed(0)} s`);
  }

  /** Presses something in the interface, and says so if that fails. */
  async function press(selector, what, then = null) {
    if (!(await hand.use(selector))) { problem(`${what}: can't be pressed`); await snap('no_button'); return false; }
    if (then && !(await page.until(then, 2500).then(() => true, () => false))) { problem(`${what}: pressed, but nothing happened`); await snap('nothing'); return false; }
    return true;
  }

  const cell = (x, y) => ev(`(() => { const o = game.ui.build['origin'](); return [o.cx + ${x} * o.cs, o.cy + ${y} * o.cs]; })()`);

  /** Opens the shipyard and fits parts: [type, x, y], ... */
  async function build(parts) {
    await rest();
    const docked = (await look()).docked;
    if (docked) await press('[data-action=shipyard]', 'Shipyard', "game.panel === 'build'");
    else {
      touch ? await hand.use('[data-t=build]') : await hand.press('B');
      if (!(await page.until("game.panel === 'build'", 2500).then(() => true, () => false))) return problem('build mode didn\'t open');
    }
    await sleep(350);
    for (const [type, x, y] of parts) {
      if (!(await press(`.mod[data-arg=${type}]`, `the ${type} in the list`))) continue;
      await sleep(120);
      await hand.tap(await cell(x, y));
      if (!(await page.until(`game.player.partAt(${x}, ${y})?.type === '${type}'`, 1500).then(() => true, () => false))) { problem(`couldn't fit a ${type} at ${x}, ${y}`); await snap('not_fitted'); }
      else log(`fitted a ${type}`);
      await sleep(250);
      await look(); // a finished quest may have somebody talking
    }
    await snap('built');
    touch ? await hand.use('.build-panel > .btn.primary') : await hand.press('Escape');
    await sleep(300);
    if ((await ev('game.panel')) === 'build') problem('build mode didn\'t close');
  }

  /** Flies to a station and docks. */
  async function dock(id, seconds = 90, hurry = false) {
    for (let tries = 0; tries < 3; tries++) {
      const [x, y, r] = (await look()).stations[id];
      if (!(await go({ x, y }, r + 105, id, seconds, hurry))) return false;
      await rest();
      touch ? await hand.use('.t-dock') : await hand.press('E');
      if (await page.until("game.panel === 'station'", 1500).then(() => true, () => false)) {
        log(`docked at ${id}`);
        await look();
        await sleep(400);
        await snap(id);
        return true;
      }
    }
    problem(`couldn't dock at ${id}`);
    return false;
  }

  const undock = () => press('[data-action=undock]', 'Undock', "game.panel === 'none'");

  /** Starts the game from the title. */
  async function begin(how) {
    await press(`[data-action=${how}]`, how === 'new' ? 'New Game' : 'Continue');
    if (how === 'new' && !(await ev('game.started'))) await press('[data-action=new]', 'Overwrite');
    if (!(await page.until('game.started', 3000).then(() => true, () => false))) throw new Error('the game didn\'t start');
  }

  return { stop: (why) => { halt = why; }, hand, stats, ev, eyes: async () => { if (touch) await ev(FINGERS); return ev(EYES); }, look, rest, run, fly, shoot, mine, course, trouble, fight, go, gather, mend, press, cell, build, dock, undock, begin };
}

export const pct = (v) => `${Math.round(v * 100)}%`;
