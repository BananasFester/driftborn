#!/usr/bin/env node
/**
 * Plays a scripted minute through the Godot version's mixer (godot/web/public/audio.js) in an offline context and
 * writes what comes out, so that the mix can be measured with audio/check_mix.py:
 *
 *   node tools/godot/soundcheck.mjs out.wav [--only=music|sfx] [--phone]
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { openChrome } from './chrome.mjs';
import { ROOT } from './godot.mjs';

const args = process.argv.slice(2), out = args.find((a) => !a.startsWith('--'));
const only = args.find((a) => a.startsWith('--only='))?.slice(7) ?? '', phone = args.includes('--phone');
const DIR = join(ROOT, 'godot/web/public');
let wav = null;
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname).slice(1);
  if (req.method === 'POST') {
    const parts = [];
    req.on('data', (d) => parts.push(d)).on('end', () => { wav = Buffer.concat(parts); res.end(); });
  } else if (!path) res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><script src="audio.js"></script>');
  else if (path.includes('..') || !existsSync(join(DIR, path))) res.writeHead(404).end();
  else res.writeHead(200, { 'content-type': path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }).end(readFileSync(join(DIR, path)));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

/** The scene, in seconds. Runs in the page. */
async function scene(only, phone) {
  const LENGTH = 72, RATE = 44100, FPS = 30;
  const clips = await sound.loadClips(), { piece, buffers } = await sound.loadScore(phone);
  const ctx = new OfflineAudioContext(2, LENGTH * RATE, RATE), m = new sound.Mixer(ctx, phone);
  m.clips = clips;
  m.volume(1, only === 'sfx' ? 0 : 0.4, only === 'music' ? 0 : 0.8);
  m.startScore(piece, buffers, 0);
  const s = { ear: [0, 0], thrust: 0, beam: 0, danger: 0, hull: 1, jolt: 0, rocks: 0, alive: true, foe: null };
  const every = (t, from, to, gap, shift = 0) => t >= from && t < to && Math.floor((t - shift) / gap) !== Math.floor((t - shift - 1 / FPS) / gap);
  const once = (t, when) => t >= when && t - 1 / FPS < when;
  const seen = [];
  const step = (t) => {
    s.jolt = Math.max(0, s.jolt - 0.1);
    // 0-8 flying alone; 8-14 a Reaver closes in; 14-26 fighting; 26-34 badly; 34 it blows up
    s.thrust = (t > 1 && t < 6) || (t > 9 && t < 34 && Math.sin(t * 1.7) > -0.2) || (t > 57 && t < 61) ? 1 : 0;
    if (once(t, 8)) m.play('contact', { x: 1000, y: -400 });
    if (t >= 8 && t < 34) s.foe = { x: Math.max(330, 1050 - (t - 8) * 120) * Math.cos(t * 0.3), y: 260 * Math.sin(t * 0.5), thrust: 0.8, closing: t < 14 ? 120 : 60 * Math.sin(t) };
    else s.foe = null;
    s.danger = t < 8 ? 0 : t < 14 ? 1 : t < 26 ? 2 : t < 34.5 ? 3 : t < 46 ? 0 : t < 50 ? 2 : 0;
    for (const side of [0, 0.03]) if (every(t, 14, 34, 0.42, side)) m.play('blaster', { x: 20, y: side * 900 - 14 });
    if (every(t, 14, 34, 1.7)) m.play('cannon', { x: 24, y: 0 });
    if (s.foe && every(t, 15, 34, 0.55)) m.play('reaver', { x: s.foe.x, y: s.foe.y, level: 0.85 });
    if (s.foe && every(t, 14.5, 34, 0.6)) m.play(t < 19 ? 'shield_hit' : 'hit', { x: s.foe.x, y: s.foe.y, level: 0.8 });
    if (every(t, 16, 22, 1.1)) m.play('shield_hit', { x: 14, y: 10 });
    if (once(t, 22)) m.play('shield_down');
    if (every(t, 22.5, 34, 1.3)) { m.play(t > 27 ? 'hit_heavy' : 'hit', { x: -10, y: 14, level: 1.1 }); s.jolt = 0.6; }
    if (once(t, 28) || once(t, 31.5)) { m.play('module_break', { x: 30, y: 20 }); s.jolt = 1; s.hull -= 0.25; }
    if (once(t, 34)) m.play('explosion', { x: 330, y: 120 });
    for (const [k, a] of [[34.4, 0.5], [34.8, 0.6], [35.1, 0.45]]) if (once(t, k)) m.play('module_break', { x: 300, y: 150, level: a });
    // 37-44 mining among rocks
    s.rocks = t > 36 && t < 46 ? 0.8 : 0;
    s.beam = t >= 38 && t < 43 ? (t >= 38.6 ? 2 : 1) : 0;
    if (every(t, 38.8, 43, 0.45)) m.play('rock_crack', { x: 120, y: 40, level: 0.55 });
    if (once(t, 43)) m.play('rock_break', { x: 130, y: 40, level: 0.9 });
    if (every(t, 43.6, 45, 0.22)) m.play('pickup', { level: 1 });
    // 46-50 a losing fight, then the ship goes; 56 a new one
    if (t >= 46 && t < 56) s.hull = 0.2;
    if (once(t, 46.5)) m.play('alarm');
    if (every(t, 46, 50, 0.5)) { m.play('hit', { x: 0, y: 10, level: 1.1 }); m.play('reaver', { x: -350, y: 100 }); s.jolt = 0.5; }
    if (once(t, 50)) { m.play('explosion', { x: 0, y: 0 }); s.jolt = 1; }
    s.alive = !(t >= 50 && t < 56);
    if (once(t, 56)) { s.hull = 1; m.play('launch'); }
    // 62-71 one cannon, from further and further away, then left and right
    [0, 400, 800, 1600, 2400].forEach((d, i) => { if (once(t, 62 + i * 1.3)) m.play('cannon', { x: 0, y: d }); });
    if (once(t, 68.5)) m.play('hit_heavy', { x: -500, y: 0 });
    if (once(t, 70)) m.play('hit_heavy', { x: 500, y: 0 });
    m.world(s);
    if (every(t, 0, LENGTH, 1)) seen.push(`${t.toFixed(0).padStart(2)} s  voices ${m.voices.filter((v) => v.until > t).length}  ${Object.entries(m.score.layers).map(([k, l]) => `${k} ${l.gain.gain.value.toFixed(2)}`).join('  ')}`);
  };
  for (let i = 0; i < LENGTH * FPS; i++) ctx.suspend(i / FPS).then(() => { step(i / FPS); ctx.resume(); });
  const buf = await ctx.startRendering(), n = buf.length, pcm = new Float32Array(n * 2);
  const [l, r] = [buf.getChannelData(0), buf.getChannelData(1)];
  for (let i = 0; i < n; i++) { pcm[2 * i] = l[i]; pcm[2 * i + 1] = r[i]; }
  await fetch('/', { method: 'POST', body: pcm.buffer });
  return seen.join('\n');
}

const page = await openChrome({ sound: true });
let code = 0;
try {
  await page.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
  await page.until('!!window.sound', 10000);
  const log = await page.evaluate(`(${scene})(${JSON.stringify(only)}, ${phone})`);
  if (args.includes('--log')) console.log(log);
  const head = Buffer.alloc(44); // a float WAV
  head.write('RIFF', 0); head.writeUInt32LE(36 + wav.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(3, 20); head.writeUInt16LE(2, 22);
  head.writeUInt32LE(44100, 24); head.writeUInt32LE(44100 * 8, 28); head.writeUInt16LE(8, 32); head.writeUInt16LE(32, 34); head.write('data', 36); head.writeUInt32LE(wav.length, 40);
  writeFileSync(out, Buffer.concat([head, wav]));
} catch (e) {
  console.error(e.message);
  code = 1;
}
if (page.logs.length) console.log(page.logs.slice(0, 20).join('\n'));
await page.close();
server.close();
process.exit(code);
