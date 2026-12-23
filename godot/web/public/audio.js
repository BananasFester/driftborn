/**
 * Sound and music for the Godot version of Driftborn.
 *
 * Godot's web audio can't filter or echo single sounds, so the game says what happened once a frame (src/sound.gd)
 * and this file plays it through the browser's Web Audio:
 * - Every effect is placed: panned, and quieter, duller and more echoing with distance. Far blasts arrive late.
 * - Loops follow the ship: reactor, thrusters, mining beam, beam in rock, and the nearest enemy's engines.
 * - The score is five layers of one loop, playing in step. Danger decides which are heard; they come in on the beat.
 *
 * Built by audio/port_sfx.py (sfx.json) and audio/port_music.py (music/). Browsers only allow sound after a tap or a
 * key press, so everything is fetched and decoded early and starts with the first one.
 */
(() => {
'use strict';

const SELF = new URL(document.currentScript.src);
const file = (name) => new URL(name + SELF.search, SELF).href;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** gain; gap: shortest time between two, s; max: at once; far: distance at which it's half as loud; duck: how far the
 *  music steps back; late: the sound takes time to arrive; echo: share sent to the reverb. */
const EFFECTS = {
  blaster:      { gain: 0.66, gap: 0.035, max: 5, far: 420 },
  reaver:       { gain: 0.80, gap: 0.035, max: 5, far: 460 },
  cannon:       { gain: 0.95, gap: 0.05, max: 3, far: 620, duck: 0.85 },
  hit:          { gain: 0.80, gap: 0.03, max: 5, far: 420 },
  hit_heavy:    { gain: 0.95, gap: 0.05, max: 3, far: 600, duck: 0.85 },
  shield_hit:   { gain: 0.80, gap: 0.03, max: 4, far: 420 },
  shield_down:  { gain: 0.90, gap: 1.0, max: 1, far: 600, duck: 0.7 },
  bump:         { gain: 0.85, gap: 0.15, max: 2, far: 500 },
  module_break: { gain: 1.00, gap: 0.06, max: 4, far: 900, duck: 0.65, echo: 1.3 },
  explosion:    { gain: 1.15, gap: 0.1, max: 3, far: 1500, duck: 0.4, late: true, echo: 1.6 },
  rock_hit:     { gain: 0.85, gap: 0.04, max: 3, far: 420 },
  rock_crack:   { gain: 0.80, gap: 0.09, max: 3, far: 420 },
  rock_break:   { gain: 0.95, gap: 0.1, max: 2, far: 700, duck: 0.8, echo: 1.2 },
  pickup:       { gain: 0.70, gap: 0.06, max: 3, vary: 0.06 },
  deny:         { gain: 0.70, gap: 0.3, max: 1, vary: 0 },
  alarm:        { gain: 0.55, gap: 1.0, max: 1, vary: 0 },
  contact:      { gain: 0.75, gap: 2.0, max: 1, far: 3000, vary: 0, duck: 0.7, echo: 1.2 },
  launch:       { gain: 0.80, gap: 1.0, max: 1, vary: 0 },
  strike:       { gain: 1.10, gap: 0.5, max: 2, vary: 0, music: true },
};
const VOICES = 26;

/** How loud each layer of the score is at danger 0 (alone), 1 (someone's coming), 2 (fighting) and 3 (it's bad). */
const MIX = {
  bed:     [1.40, 1.35, 1.10, 0.90],
  song:    [1.30, 0.00, 0.00, 0.00],
  tension: [0.00, 1.45, 1.10, 0.85],
  fight:   [0.00, 0.00, 1.25, 1.20],
  fury:    [0.00, 0.00, 0.00, 1.15],
};
const DRUMS = new Set(['fight', 'fury']); // layers that start hard, on the beat

/** Stops automation where it is. */
function hold(param, now) {
  if (param.cancelAndHoldAtTime) return void param.cancelAndHoldAtTime(now);
  const v = param.value;
  param.cancelScheduledValues(now);
  param.setValueAtTime(v, now);
}

/** Moves a parameter towards a value that changes every frame, skipping changes too small to hear. */
class Follow {
  constructor(param, tau = 0.05) { this.param = param; this.tau = tau; this.last = param.value; }
  to(v, now, tau = this.tau) {
    if (Math.abs(v - this.last) <= 0.015 * Math.max(Math.abs(this.last), Math.abs(v)) + 1e-5) return;
    this.last = v;
    this.param.setTargetAtTime(v, now, tau);
  }
}

/** The mixing desk. Works on a live context or an offline one (see tools/godot/soundcheck.mjs). */
class Mixer {
  constructor(ctx, small) {
    this.ctx = ctx;
    this.clips = new Map();
    this.voices = [];
    this.last = new Map();
    this.lastVariant = new Map();
    this.loops = new Map();
    this.ear = [0, 0];
    this.score = null;
    this.alive = true;

    const gain = (v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const filter = (type, f, q = 0.5) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };

    // Out: volume, a limiter, then a soft ceiling for what slips past the limiter's attack.
    this.master = gain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const x = (i / 2048 - 1) * 2, a = Math.abs(x); // the curve covers -2..2, so its input is halved below
      return Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27));
    });
    const half = gain(0.5 * 0.72); // the limiter adds its own make-up gain: 0.72 takes it off again
    // A phone's speaker can't play the bottom octave, but it would still set off the limiter.
    const floor = filter('highpass', small ? 70 : 25);
    this.master.connect(floor).connect(limiter).connect(half).connect(ceiling).connect(ctx.destination);
    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 2048;
    ceiling.connect(this.meter);

    this.fxBus = gain();
    this.fxMuffle = filter('lowpass', 20000);
    this.fxMuffle.connect(this.fxBus).connect(this.master);
    this.musicBus = gain();
    this.musicMuffle = filter('lowpass', 20000);
    this.duck = gain();
    this.musicMuffle.connect(this.duck).connect(this.musicBus).connect(this.master);

    // The place: a long dark tail, and hard slaps off the rocks when there are rocks about.
    this.echo = gain();
    const tail = ctx.createConvolver();
    tail.normalize = false; // `impulse` does that
    tail.buffer = impulse(ctx, small ? 1.7 : 2.4);
    this.echo.connect(tail).connect(this.fxMuffle);
    this.slap = gain(0);
    const back = gain(0.32);
    const merge = ctx.createChannelMerger(2);
    [0.083, 0.131].forEach((t, side) => {
      const d = ctx.createDelay(0.5), lp = filter('lowpass', 1900);
      d.delayTime.value = t;
      this.echo.connect(d);
      d.connect(lp).connect(merge, 0, side);
      if (side) lp.connect(back).connect(d);
    });
    merge.connect(this.slap).connect(this.fxMuffle);

    this.follow = {
      slap: new Follow(this.slap.gain, 0.4),
      fx: new Follow(this.fxMuffle.frequency, 0.05),
      music: new Follow(this.musicMuffle.frequency, 0.2),
    };
  }

  volume(master, music, sfx) {
    const now = this.ctx.currentTime; // squared, so that a slider feels even along its travel
    this.master.gain.setTargetAtTime(master ** 2, now, 0.03);
    this.musicBus.gain.setTargetAtTime(music ** 2, now, 0.03);
    this.fxBus.gain.setTargetAtTime(sfx ** 2, now, 0.03);
  }

  /** Plays an effect. Without a position it's in the cockpit: dry and centred. */
  play(name, { x, y, level = 1, pitch = 1, at = 0 } = {}) {
    const spec = EFFECTS[name], set = this.clips.get(name), ctx = this.ctx, now = ctx.currentTime;
    if (!spec || !set) return;
    if (now - (this.last.get(name) ?? -9) < spec.gap && !at) return;
    const placed = x !== undefined;
    const dx = placed ? x - this.ear[0] : 0, dist = placed ? Math.hypot(dx, y - this.ear[1]) : 0;
    const off = Math.max(0, dist - 170);
    const loud = spec.gain * level / (1 + (off / (spec.far ?? 500)) ** 1.6);
    if (loud < 0.012) return;

    this.voices = this.voices.filter((v) => v.until > now);
    const same = this.voices.filter((v) => v.name === name);
    if (same.length >= spec.max) this.steal(same[0], now);
    else if (this.voices.length >= VOICES) {
      const faint = this.voices.reduce((a, b) => (b.loud < a.loud ? b : a));
      if (faint.loud > loud) return;
      this.steal(faint, now);
    }
    this.last.set(name, now);

    let i = Math.floor(Math.random() * set.length);
    if (set.length > 1 && i === this.lastVariant.get(name)) i = (i + 1) % set.length;
    this.lastVariant.set(name, i);
    const clip = set[i], vary = spec.vary ?? 0.04;
    const src = ctx.createBufferSource();
    src.buffer = clip.buffer;
    src.playbackRate.value = pitch * (1 + (Math.random() * 2 - 1) * vary);
    const when = Math.max(at || now, now) + (spec.late ? clamp((dist - 500) / 3000, 0, 0.35) : 0);
    const out = ctx.createGain();
    out.gain.value = loud * (vary ? 1 + (Math.random() - 0.5) * 0.2 : 1);
    let tip = src;
    if (off > 60) {
      const air = ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.Q.value = 0.4;
      air.frequency.value = 18000 * 0.035 ** clamp(off / 2300);
      tip = src.connect(air);
    }
    tip.connect(out);
    if (spec.music) out.connect(this.duck);
    else if (placed && ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = 0.85 * dx / (Math.abs(dx) + 330);
      out.connect(pan).connect(this.fxMuffle);
    } else out.connect(this.fxMuffle);
    if (placed) {
      const send = ctx.createGain();
      send.gain.value = (spec.echo ?? 1) * (0.16 + 0.5 * clamp(dist / 1200));
      out.connect(send).connect(this.echo);
    }
    src.start(when, clip.lead);
    this.voices.push({ name, src, out, loud, until: when + (clip.buffer.duration - clip.lead) / src.playbackRate.value });
    if (spec.duck) {
      const g = this.duck.gain, deep = 1 - (1 - spec.duck) * clamp(loud / spec.gain);
      hold(g, now);
      g.setTargetAtTime(Math.min(deep, g.value), when, 0.02);
      g.setTargetAtTime(1, when + 0.25 + 0.5 * (1 - deep), 0.35);
    }
  }

  steal(voice, now) {
    voice.until = 0;
    hold(voice.out.gain, now);
    voice.out.gain.setTargetAtTime(0, now, 0.012);
    voice.src.stop(now + 0.08);
  }

  /** The parts of a running loop. The clip repeats its start after its end, which hides the MP3's padding. */
  loop(name, clip = name) {
    let l = this.loops.get(name);
    if (l) return l;
    const c = this.clips.get(clip)?.[0], ctx = this.ctx, now = ctx.currentTime;
    if (!c) return null;
    const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), gain = ctx.createGain();
    src.buffer = c.buffer;
    src.loop = true;
    src.loopStart = 0.15;
    src.loopEnd = 0.15 + c.period;
    tone.type = 'lowpass';
    tone.frequency.value = 18000;
    gain.gain.value = 0;
    let tip = src.connect(tone).connect(gain);
    let pan = null;
    if (ctx.createStereoPanner) tip = tip.connect(pan = ctx.createStereoPanner());
    tip.connect(this.fxMuffle);
    src.start(now, 0.15 + Math.random() * c.period * 0.9);
    l = { gain: new Follow(gain.gain), rate: new Follow(src.playbackRate, 0.12), tone: new Follow(tone.frequency, 0.12), pan: pan && new Follow(pan.pan, 0.1) };
    this.loops.set(name, l);
    return l;
  }

  /** Everything that follows the state of the world, once a frame. */
  world(s) {
    const now = this.ctx.currentTime, on = s.alive ? 1 : 0;
    this.ear = s.ear;
    let l = this.loop('engine');
    l?.gain.to(on * 0.10, now, 0.3);
    if ((l = this.loop('thrust'))) {
      const t = clamp(Math.abs(s.thrust));
      l.gain.to(on * 0.48 * t, now, t > 0 ? 0.07 : 0.16);
      l.rate.to(0.88 + 0.2 * t, now);
      l.tone.to(500 + 9000 * t * t, now);
    }
    if ((l = this.loop('beam'))) {
      l.gain.to(s.beam ? (s.beam > 1 ? 0.20 : 0.26) : 0, now, s.beam ? 0.015 : 0.05);
      l.rate.to(s.beam > 1 ? 0.94 : 1.03, now, 0.05);
    }
    this.loop('bite')?.gain.to(s.beam > 1 ? 0.46 : 0, now, s.beam > 1 ? 0.03 : 0.07);
    if ((l = this.loop('foe', 'thrust'))) {
      const f = s.foe, dx = f ? f.x - s.ear[0] : 0, d = f ? Math.hypot(dx, f.y - s.ear[1]) : 9999;
      l.gain.to(f ? 0.30 * (0.35 + 0.65 * clamp(f.thrust)) / (1 + (d / 330) ** 1.8) : 0, now, 0.12);
      l.tone.to(7000 * 0.05 ** clamp(d / 1600), now);
      l.rate.to(0.74 * (1 + clamp((f?.closing ?? 0) / 1400, -0.3, 0.3)), now, 0.08); // higher as it comes at you
      l.pan?.to(f ? 0.85 * dx / (Math.abs(dx) + 330) : 0, now);
    }
    this.follow.slap.to(0.7 * clamp(s.rocks), now);
    // A bad hit leaves your ears ringing; losing the ship shuts the world out.
    const open = s.alive ? 20000 * 0.05 ** (clamp(s.jolt * 1.6 - 0.6) ** 2) : 480;
    this.follow.fx.to(open, now, open < this.follow.fx.last ? 0.03 : 0.3);
    this.follow.music.to(s.alive ? Math.max(1400, open) * (s.hull < 0.3 ? 0.45 : 1) : 420, now, open < 20000 ? 0.05 : 0.5);
    this.music(s.alive ? s.danger : 0, now);
  }

  // ---------------------------------------------------------------------------------------------- the score

  /** All layers start together and loop at the same points, so they never drift apart. */
  startScore(piece, buffers, now = this.ctx.currentTime) {
    const bar = 4 * 60 / piece.bpm, t0 = now + 0.12, layers = {};
    for (const [name, buffer] of Object.entries(buffers)) {
      const src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
      src.buffer = buffer;
      src.loop = true;
      src.loopStart = 0.1; // the file runs `lead` seconds past the loop at both ends
      src.loopEnd = 0.1 + piece.seconds;
      gain.gain.value = 0;
      src.connect(gain).connect(this.musicMuffle);
      src.start(t0, piece.lead);
      layers[name] = { gain, want: 0 };
    }
    this.score = { t0, bar, period: piece.seconds, layers, danger: 0, pass: 0, struck: -99 };
    this.plan(now, true);
  }

  music(danger, now) {
    const s = this.score;
    if (!s) return;
    const pass = Math.floor((now - s.t0 + 0.3) / s.period);
    if (danger === s.danger && pass === s.pass) return;
    const before = s.danger;
    s.danger = danger;
    s.pass = pass;
    this.plan(now, false, before);
  }

  /** The next beat line after `now`, in steps of `bars`. */
  line(now, bars) {
    const s = this.score, step = s.bar * bars;
    return s.t0 + Math.ceil((now + 0.06 - s.t0) / step) * step;
  }

  plan(now, first, before = 0) {
    const s = this.score, d = s.danger;
    const into = d >= 2 && before < 2, outOf = d < 2 && before >= 2;
    const t = this.line(now, 0.5);
    for (const [name, l] of Object.entries(s.layers)) {
      let want = MIX[name]?.[d] ?? 0;
      if (name === 'song' && Math.abs(s.pass) % 2) want = 0; // the melody rests every other time round
      if (want === l.want) continue;
      const g = l.gain.gain, up = want > l.want;
      hold(g, now);
      if (first) g.setTargetAtTime(want, now, 0.9);
      else if (DRUMS.has(name) && up && l.want === 0) {
        g.setValueAtTime(0, t - 0.03);
        g.linearRampToValueAtTime(want, t);
      } else g.setTargetAtTime(want, t, DRUMS.has(name) ? 0.14 : up ? 0.5 : 1.1);
      l.want = want;
    }
    // One big stroke as a fight breaks out, and another as it ends.
    if ((into || outOf) && t - s.struck > 3) {
      s.struck = t;
      this.play('strike', { at: t, level: outOf ? 1 : 0.7 });
    }
  }
}

/** A made-up place to echo in: a few early returns, then noise that dies away, highs first. */
function impulse(ctx, seconds) {
  const sr = ctx.sampleRate, n = Math.floor(seconds * sr), buf = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0, power = 0;
    const from = Math.floor(0.02 * sr);
    for (let i = from; i < n; i++) {
      const t = i / n, k = 0.5 * 0.05 ** t; // the filter closes along the tail
      lp += k * ((Math.random() * 2 - 1) * 0.001 ** t - lp);
      d[i] = lp;
    }
    for (let e = 0; e < 7; e++) d[Math.floor((0.011 + 0.013 * e * (1 + 0.13 * ch) + 0.004 * Math.random()) * sr)] += (0.5 - e * 0.05) * (e % 2 ? -1 : 1) * 0.25;
    for (let i = 0; i < n; i++) power += d[i] * d[i];
    const g = 1 / Math.sqrt(power);
    for (let i = 0; i < n; i++) d[i] *= g;
  }
  return buf;
}

// ------------------------------------------------------------------------------------------------ loading

const Live = window.AudioContext || window.webkitAudioContext;
const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;

const decode = (ctx, data) => new Promise((ok, fail) => {
  const p = ctx.decodeAudioData(data, ok, fail); // old Safari only has the callback form
  if (p && p.catch) p.catch(() => {});
});

function decoder(rate) {
  try { return new Offline(1, 1, rate); } catch { return new Offline(1, 1, 44100); }
}

/** Seconds of near silence (the encoder's padding) before a clip begins. */
function lead(buf) {
  const d = buf.getChannelData(0), n = Math.min(d.length, buf.sampleRate * 0.12);
  for (let i = 0; i < n; i++) if (Math.abs(d[i]) > 0.004) return Math.max(0, i / buf.sampleRate - 0.001);
  return 0;
}

async function get(name) {
  const r = await fetch(file(name));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r;
}

async function loadClips() {
  const pack = await (await get('sfx.json')).json(), dec = decoder(44100), clips = new Map();
  await Promise.all(Object.entries(pack.clips).map(async ([key, b64]) => {
    const [name, variant] = key.split('.');
    const buffer = await decode(dec, Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer);
    if (!clips.has(name)) clips.set(name, []);
    clips.get(name)[+variant] = { buffer, lead: name in pack.loops ? 0 : lead(buffer), period: pack.loops[name] };
  }));
  return clips;
}

async function loadScore(small) {
  const piece = (await (await get('music/music.json')).json()).reach;
  const dec = decoder(small ? 32000 : 44100), buffers = {}; // 32 kHz keeps the layers near 50 MB on a phone
  await Promise.all(piece.layers.map(async (f) => {
    buffers[f.replace(/^.*_|\.mp3$/g, '')] = await decode(dec, await (await get('music/' + f)).arrayBuffer());
  }));
  return { piece, buffers };
}

// ------------------------------------------------------------------------------------------------ the game's side

const small = matchMedia('(pointer: coarse)').matches;
let ctx = null, mixer = null, clips = null, score = null, muted = false, held = null;

function volumes() {
  let v = {};
  try { v = JSON.parse(localStorage.getItem('driftborn.audio') ?? 'null') ?? {}; } catch { /* unreadable: use the defaults */ }
  const num = (x, d) => (typeof x === 'number' && x >= 0 && x <= 1 ? x : d);
  return [muted ? 0 : num(v.master, 1), num(v.music, 0.4), num(v.sfx, 0.8)]; // set in the current game's Options
}

function ready() {
  if (!mixer) return;
  if (clips) mixer.clips = clips;
  if (score && !mixer.score) mixer.startScore(score.piece, score.buffers);
}

function unlock(e) {
  // A finger going down doesn't count as a gesture, only lifting it does. A mouse button counts at once.
  if (!Live || (e.type === 'pointerdown' && e.pointerType !== 'mouse')) return;
  if (!ctx) {
    // Counts as playback on an iPhone, as the current game's music does. Otherwise the silent switch mutes everything.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    ctx = new Live({ latencyHint: 'interactive' });
    mixer = new Mixer(ctx, small);
    mixer.volume(...volumes());
    ready();
  }
  if (ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {});
}
for (const e of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(e, unlock, { capture: true, passive: true });
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  (document.hidden ? ctx.suspend() : ctx.resume()).catch(() => {});
});

window.sound = {
  /** Called by the game each frame. `events` is "name x y level pitch;..."; x is "-" for sounds in the cockpit. */
  frame(events, ex, ey, thrust, beam, danger, hull, jolt, rocks, alive, fx, fy, foeThrust, closing) {
    if (!mixer || ctx.state !== 'running' || !clips) {
      // The tap that starts the game also wakes the sound up, which takes a moment. Only that sound is worth keeping.
      if (events.includes('launch')) held = performance.now();
      return;
    }
    if (held !== null && performance.now() - held < 2000) mixer.play('launch');
    held = null;
    mixer.world({ ear: [ex, ey], thrust, beam, danger, hull, jolt, rocks, alive, foe: foeThrust < 0 ? null : { x: fx, y: fy, thrust: foeThrust, closing } });
    if (!events) return;
    for (const e of events.split(';')) {
      const [name, x, y, level, pitch] = e.split(' ');
      mixer.play(name, x === '-' ? { level: +level, pitch: +pitch } : { x: +x, y: +y, level: +level, pitch: +pitch });
    }
  },
  /** Turns all sound off or on; returns whether it's on. */
  toggle() {
    muted = !muted;
    mixer?.volume(...volumes());
    return !muted;
  },
  /** Fetches the score. Called once the game itself is up, so that it doesn't slow the start. */
  music() {
    if (!Offline || score) return;
    loadScore(small).then((s) => { score = s; ready(); }, (e) => console.warn('No music:', e));
  },
  debug() {
    const s = mixer?.score, d = new Float32Array(2048);
    mixer?.meter.getFloatTimeDomainData(d);
    return {
      state: ctx?.state ?? 'none', muted, clips: clips?.size ?? 0, voices: mixer?.voices.filter((v) => v.until > ctx.currentTime).map((v) => v.name) ?? [],
      level: Math.round(200 * Math.log10(Math.hypot(...d) / Math.sqrt(d.length) + 1e-9)) / 10, danger: s?.danger ?? -1,
      layers: s ? Object.fromEntries(Object.entries(s.layers).map(([k, l]) => [k, Math.round(l.gain.gain.value * 100) / 100])) : null,
    };
  },
  Mixer, loadClips, loadScore, // for tools/godot/soundcheck.mjs
};

if (Offline) loadClips().then((c) => { clips = c; ready(); }, (e) => console.warn('No sound effects:', e));
})();
