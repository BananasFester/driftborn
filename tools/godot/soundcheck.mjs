#!/usr/bin/env node
/**
 * Renders the Godot version's mixer (src/godot/sound/, as built into the page) without playing it, so that the mix can
 * be measured with audio/check_mix.py:
 *
 *   node tools/godot/soundcheck.mjs out.wav [--parade] [--piece=ember] [--only=music|sfx] [--phone] [--log]
 *
 * The scene is a scripted 72 seconds: alone, a fight, mining, losing the ship, single shots from further and further
 * away. --parade plays every effect and loop by itself instead. A list of what is where goes into out.wav.json.
 */
import { writeFileSync } from 'node:fs';
import { openChrome } from './chrome.mjs';
import { option, serve } from './serve.mjs';

const out = process.argv.slice(2).find((a) => !a.startsWith('--'));
const only = option('only', ''), phone = !!option('phone', false), slug = option('piece', 'reach');

/** These run in the page. Each returns what it played, and sends the sound over in base64 pieces. */
const common = `
  const RATE = 44100, FPS = 30, { Mixer, Score, EFFECTS, PIECES, loadClips, loadLayer } = audio.parts;
  const send = async (buf) => {
    const n = buf.length, pcm = new Float32Array(n * 2), l = buf.getChannelData(0), r = buf.getChannelData(1);
    for (let i = 0; i < n; i++) { pcm[2 * i] = l[i]; pcm[2 * i + 1] = r[i]; }
    const bytes = new Uint8Array(pcm.buffer), parts = [];
    for (let i = 0; i < bytes.length; i += 0x6000) parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 0x6000))));
    window.rendered = parts;
    return parts.length;
  };
  const run = (ctx, seconds, step) => {
    for (let i = 0; i < seconds * FPS; i++) ctx.suspend(i / FPS).then(() => { step(i / FPS); ctx.resume(); });
    return ctx.startRendering();
  };
  const every = (t, from, to, gap, shift = 0) => t >= from && t < to && Math.floor((t - shift) / gap) !== Math.floor((t - shift - 1 / FPS) / gap);
  const once = (t, when) => t >= when && t - 1 / FPS < when;
`;

async function scene(only, phone, slug) {
  const LENGTH = 72, layers = PIECES[slug].layers.filter((l) => l !== 'song2');
  const [clips, ...got] = await Promise.all([loadClips(phone), ...layers.map((l) => loadLayer(slug, l, phone))]);
  const ctx = new OfflineAudioContext(2, LENGTH * RATE, RATE), m = new Mixer(ctx, phone);
  m.clips = clips;
  m.volume(1, only === 'sfx' ? 0 : 0.4, only === 'music' ? 0 : 0.8);
  const music = new Score(m, slug, new Map(layers.map((l, i) => [l, got[i]])));
  const seen = [], at = (x, y) => ({ x, y });
  let jolt = 0, hull = 1;
  const buf = await run(ctx, LENGTH, (t) => {
    jolt = Math.max(0, jolt - 0.1);
    // 0-8 flying alone; 8-14 a Reaver closes in; 14-26 fighting; 26-34 badly; 34 it blows up
    const on = (t > 1 && t < 6) || (t > 9 && t < 34 && Math.sin(t * 1.7) > -0.2) || (t > 57 && t < 61) ? 1 : 0;
    if (once(t, 8)) m.play('contact', { at: at(1000, -400) });
    const foe = t >= 8 && t < 34 ? at(Math.max(330, 1050 - (t - 8) * 120) * Math.cos(t * 0.3), 260 * Math.sin(t * 0.5)) : null;
    const danger = t < 8 ? 0 : t < 14 ? 1 : t < 26 ? 2 : t < 34.5 ? 3 : t < 46 ? 0 : t < 50 ? 2 : 0;
    for (const side of [0, 0.03]) if (every(t, 14, 34, 0.42, side)) m.play('blaster', { at: at(20, side * 900 - 14) });
    if (every(t, 14, 34, 1.7)) m.play('cannon', { at: at(24, 0) });
    if (foe && every(t, 15, 34, 0.55)) m.play('reaver', { at: foe, level: 0.92 });
    if (foe && every(t, 14.5, 34, 0.6)) m.play(t < 19 ? 'shield_hit' : 'hit', { at: foe, level: 0.7 });
    if (every(t, 16, 22, 1.1)) m.play('shield_hit', { at: at(14, 10), level: 0.8 });
    if (once(t, 22)) m.play('shield_down');
    if (every(t, 22.5, 34, 1.3)) { m.play(t > 27 ? 'hit_heavy' : 'hit', { at: at(-10, 14), level: 1 }); jolt = 0.6; }
    if (once(t, 28) || once(t, 31.5)) { m.play('module_break', { at: at(30, 20), level: 1.1 }); jolt = 1; hull -= 0.25; }
    if (once(t, 34)) m.play('explosion', { at: at(330, 120), level: 0.9 });
    for (const k of [34.4, 34.8, 35.1]) if (once(t, k)) m.play('blast', { at: at(300, 150), level: 0.5 });
    // 38-43 mining among rocks
    const beam = t >= 38 && t < 43 ? (t >= 38.6 ? 2 : 1) : 0;
    if (every(t, 38.8, 43, 0.45)) m.play('rock_crack', { at: at(120, 40), level: 0.6 });
    if (every(t, 38.8, 43, 0.9)) m.play('pickup_ore', { level: 0.35 });
    if (once(t, 43)) m.play('rock_break', { at: at(130, 40) });
    if (every(t, 43.6, 45, 0.22)) m.play('pickup');
    // 46-50 a losing fight, then the ship goes; 56 a new one
    if (t >= 46 && t < 56) hull = 0.2;
    if (once(t, 46.5)) m.play('alarm');
    if (every(t, 46, 50, 0.5)) { m.play('hit', { at: at(0, 10), level: 1 }); m.play('reaver', { at: at(-350, 100) }); jolt = 0.5; }
    if (once(t, 50)) { m.play('explosion', { at: at(0, 0) }); m.play('death'); jolt = 1; }
    if (once(t, 56)) { hull = 1; m.play('launch'); }
    // 62-71 one cannon, from further and further away, then left and right
    [0, 400, 800, 1600, 2400].forEach((d, i) => { if (once(t, 62 + i * 1.3)) m.play('cannon', { at: at(0, d) }); });
    if (once(t, 68.5)) m.play('hit_heavy', { at: at(-500, 0) });
    if (once(t, 70)) m.play('hit_heavy', { at: at(500, 0) });
    if (t < 50 || t >= 56) {
      m.loop('engine', 'engine', { gain: 0.1, tau: 0.3 });
      m.loop('thrust', 'thrust', { gain: 0.48 * on, rate: 0.87 + 0.2 * on, tone: 500 + 9000 * on, tau: on ? 0.07 : 0.16 });
      m.loop('beam', 'beam', { gain: beam ? (beam > 1 ? 0.2 : 0.26) : 0, tau: beam ? 0.015 : 0.05 });
      m.loop('bite', 'bite', { gain: beam > 1 ? 0.46 : 0, tau: 0.05 });
      if (foe) m.loop('foe', 'thrust', { gain: 0.24 / (1 + (Math.hypot(foe.x, foe.y) / 330) ** 1.8), rate: 0.8, tone: 7000 * 0.05 ** (Math.hypot(foe.x, foe.y) / 1600), dx: foe.x });
    }
    m.settle({ jolt, rocks: t > 36 && t < 46 ? 0.8 : 0, hull, alive: t < 50 || t >= 56 });
    music.follow(t >= 50 && t < 56 ? 0 : danger);
    if (every(t, 0, LENGTH, 1)) seen.push(`${t.toFixed(0).padStart(2)} s  voices ${m.playing().voices.length}  ${[...music.layers].map(([k, l]) => `${k} ${l.gain.gain.value.toFixed(2)}`).join('  ')}`);
  });
  return { parts: await send(buf), list: [], log: seen.join('\n') };
}

async function parade(only, phone) {
  const clips = await loadClips(phone), list = [];
  let t0 = 0.2;
  for (const [name, spec] of Object.entries(EFFECTS)) {
    const seconds = Math.min(3, clips.get(spec.clip ?? name)[0].buffer.duration + 0.3);
    list.push({ name, at: t0, seconds });
    t0 += seconds + 1.2;
  }
  for (const name of ['engine', 'thrust', 'beam', 'bite', 'station', 'storm', 'well', 'beacon']) {
    list.push({ name: `(${name})`, at: t0, seconds: 3, loop: name });
    t0 += 5;
  }
  const ctx = new OfflineAudioContext(2, Math.ceil(t0) * RATE, RATE), m = new Mixer(ctx, phone);
  m.clips = clips;
  m.volume(1, 0.4, 0.8);
  /** As loud as the game ever plays them (ears.ts). */
  const LOUD = { engine: 0.1, thrust: 0.48, beam: 0.26, bite: 0.46, station: 0.26, storm: 0.5, well: 0.75, beacon: 0.34 };
  const buf = await run(ctx, Math.floor(t0), (t) => {
    for (const e of list) {
      if (e.loop) { if (t >= e.at && t < e.at + 3) m.loop(e.loop, e.loop, { gain: LOUD[e.loop], tau: 0.05 }); }
      else if (once(t, e.at)) m.play(e.name, { at: { x: 0, y: 0 } });
    }
    m.settle({ jolt: 0, rocks: 0, hull: 1, alive: true });
  });
  return { parts: await send(buf), list, log: '' };
}

const local = await serve({ without: /engine\.json$/ }), page = await openChrome({ sound: true });
let code = 0;
try {
  await page.send('Page.navigate', { url: local.game });
  await page.until('!!window.audio', 10000);
  const job = option('parade', false) ? parade : scene;
  const made = await page.evaluate(`(async () => { ${common} return (${job})(${JSON.stringify(only)}, ${phone}, ${JSON.stringify(slug)}); })()`, 90000);
  if (option('log', false)) console.log(made.log);
  const parts = [];
  for (let i = 0; i < made.parts; i += 400) parts.push(...(await page.evaluate(`window.rendered.slice(${i}, ${i + 400})`)));
  const wav = Buffer.concat(parts.map((p) => Buffer.from(p, 'base64')));
  const head = Buffer.alloc(44); // a float WAV
  head.write('RIFF', 0); head.writeUInt32LE(36 + wav.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22);
  head.writeUInt32LE(44100, 24); head.writeUInt32LE(44100 * 8, 28); head.writeUInt16LE(8, 32); head.writeUInt16LE(32, 34); head.write('data', 36); head.writeUInt32LE(wav.length, 40);
  writeFileSync(out, Buffer.concat([head, wav]));
  writeFileSync(`${out}.json`, JSON.stringify(made.list));
} catch (e) {
  console.error(e.message);
  code = 1;
}
const odd = page.logs.filter((l) => !/engine\.json|didn't start|404/.test(l));
if (odd.length) console.log(odd.slice(0, 20).join('\n'));
await page.close();
local.close();
process.exit(code);
