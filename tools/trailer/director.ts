/**
 * The Driftborn trailer, shot by shot. index.html loads the game with a hand-cranked clock and this director, which
 * sets up each shot, flies the ships, points the camera, lays titles over the frame and hands every frame to an H.264
 * encoder. record.mjs drives it from headless Chrome and writes the MP4 (see the README there); /tools/trailer/?play
 * plays the cut live in a browser, without sound, for checking shots (?play&from=642 starts at a frame).
 *
 * Shot lengths are whole bars of the music under them: cut.json holds the edit, in bars of the score and in seconds,
 * and mix.py builds the soundtrack from the same file plus the log of every sound the game played while rendering.
 */
import cut from './cut.json';
import { audio } from '../../src/audio/audio';
import { add, angleTo, clamp, dist, fromAngle, lerp, sub, wrapAngle, type Vec } from '../../src/core/vec';
import { rng } from '../../src/core/rng';
import { burst, explosion, flash, smoke } from '../../src/game/fx';
import type { Game } from '../../src/game/game';
import { MODULES } from '../../src/game/modules';
import type { ModuleCell, Ship } from '../../src/game/ship';
import { spawnShip } from '../../src/game/spawner';
import type { TemplateId } from '../../src/game/templates';
import { ART_BUDGET } from '../../src/render/rockArt';
import { BIOMES, SITE_INFO, regionAt, siteById, type Site } from '../../src/game/universe';

// ------------------------------------------------------------------------------------------------ the clock

interface Clock {
  realRaf: (cb: FrameRequestCallback) => number;
  now: number;
  tick(ms: number): void;
}
const w = window as unknown as { __clock: Clock; __reseed(s: number): void; game?: Game; trailer?: unknown };
const clock = w.__clock;
const FPS = cut.fps;
const FRAME_MS = 1000 / FPS;
const TOTAL = Math.round(cut.seconds * FPS);

/** A section's first and last-plus-one frame. */
const SEC = Object.fromEntries(cut.sections.map((s) => [s.id, { from: Math.round(s.start * FPS), to: Math.round(s.end * FPS) }])) as Record<
  string,
  { from: number; to: number }
>;
const frameAt = (seconds: number) => Math.round(seconds * FPS);
/** Bar lengths in seconds (cut.json's pieces are 66 and 140 BPM in 4/4). */
const TITLE_BAR = (60 / 66) * 4;
const COMBAT_BAR = (60 / 140) * 4;
const sectionStart = (id: string) => cut.sections.find((s) => s.id === id)!.start;

// ------------------------------------------------------------------------------------------------ game access

let game: Game;
// Private members of Game the director drives.
interface GameInternals {
  update(dt: number): void;
  controlPlayer(dt: number): void;
  fire(at: Vec): void;
  playerMine(dt: number, aim: Vec): void;
  mineHit: boolean;
  spawner: { update(dt: number): void };
}
const inner = () => game as unknown as GameInternals;

/** Where the shot being drawn is: which shot, its own time in seconds, and the frame being rendered. */
let shot: Shot | null = null;
let shotT = 0;
let frameIndex = 0;
/** Time runs this fast in the shot right now (slow motion < 1). */
let speed = 1;
/** Simulation only, camera held: warming the art at the places a shot will visit. */
let warming = false;
/** Sounds are logged only for frames that go into the trailer. */
let logging = false;

// ------------------------------------------------------------------------------------------------ helpers

const C = (x: number, y: number, type: ModuleCell['type']): ModuleCell => ({ x, y, type });
const START: ModuleCell[] = [C(0, 0, 'core'), C(1, 0, 'miner'), C(-1, 0, 'cargo'), C(0, -1, 'hull'), C(0, 1, 'hull')];
/** What the build montage adds to the starting hull, a beat at a time: the "late" ship of tools/fightsim.ts. */
const BUILD_STEPS: ModuleCell[][] = [
  [C(-1, -1, 'thruster'), C(-1, 1, 'thruster')],
  [C(1, -1, 'blaster'), C(1, 1, 'blaster')],
  [C(-2, 0, 'reactor')],
  [C(0, -2, 'shield'), C(0, 2, 'shield')],
  [C(2, 0, 'cannon')],
  [C(-2, -1, 'thruster'), C(-2, 1, 'thruster')],
  [C(-3, 0, 'reactor')],
  [C(2, -1, 'blaster'), C(2, 1, 'blaster')],
  [C(3, 0, 'cannon')],
  [C(-3, 1, 'reactor')],
  [C(-1, -2, 'armor'), C(-1, 2, 'armor')],
  [C(1, -2, 'armor'), C(1, 2, 'armor')],
  [C(2, -2, 'armor'), C(2, 2, 'armor')],
];
const WARSHIP: ModuleCell[] = [...START, ...BUILD_STEPS.flat()];

const ease = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a), 0, 1);

/** A fresh world for a shot: the Drift as generated, no story running, nobody spawning but the director. */
function fresh(seed: number): Ship {
  w.__reseed(seed);
  (rng as unknown as { s: number }).s = (seed * 2654435761) >>> 0;
  game.newGame();
  for (let i = 0; i < 200 && game.ui.dialogue.active; i++) game.ui.dialogue.advance();
  const done = ['m1_wake', 'm2_thrusters', 'm3_arms', 'm4_scouts', 'm5_haven', 'm6_ore', 'm7_reavers'];
  game.quests.load(done.map((id) => ({ id, progress: [99], status: 'complete' as const })));
  for (let i = 0; i < 200 && game.ui.dialogue.active; i++) game.ui.dialogue.advance();
  game.ui.show('none');
  game.flags.reaverPressure = true;
  return game.player;
}

function place(p: Ship, at: Vec, angle: number, vel: Vec = { x: 0, y: 0 }): void {
  p.pos = { ...at };
  p.vel = { ...vel };
  p.angle = angle;
  game.camera.pos = { ...at };
}

function foe(template: TemplateId, faction: 'reavers' | 'rust', at: Vec, angle: number): Ship {
  const s = spawnShip(game, template, faction, at, faction === 'rust' ? 'husk' : 'raider');
  s.angle = angle;
  s.ai!.target = game.player;
  s.ai!.aggroRange = 2400;
  s.ai!.holdFor = null;
  return s;
}

function steer(s: Ship, angle: number, thrust: number): void {
  const diff = wrapAngle(angle - s.angle);
  s.control.turn = clamp(diff * 3, -1, 1);
  s.control.thrust = Math.abs(diff) < 0.8 ? thrust : thrust * 0.2;
}

function fireAt(at: Vec): void {
  const p = game.player;
  p.aim = at;
  p.aimAt = game.time;
  inner().fire(at);
}

/** Where to shoot to hit a ship moving the way it is now (a sharp-eyed pilot). */
function lead(target: Ship): Vec {
  const p = game.player;
  const t = dist(target.pos, p.pos) / 900;
  return { x: target.pos.x + (target.vel.x - p.vel.x * 0.5) * t * 0.9, y: target.pos.y + (target.vel.y - p.vel.y * 0.5) * t * 0.9 };
}

function hostiles(): Ship[] {
  return game.ships.filter((s) => !s.dead && !s.isPlayer && game.rep.hostile('player', s.faction));
}

function nearestFoe(): Ship | null {
  let best: Ship | null = null;
  let bd = Infinity;
  for (const s of hostiles()) {
    const d = dist(s.pos, game.player.pos);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

function look(at: Vec, zoom: number): void {
  game.camera.pos = { ...at };
  game.camera.zoom = zoom;
}

/** Destroy a ship now, by its core (it breaks up and explodes the way it would in a fight). */
function kill(s: Ship): void {
  const core = s.modules.find((m) => m.type === 'core');
  game.damageShip(s, 99999, game.player, core ?? s.pos);
}

/** Lightning in an ion storm, the way the storm itself throws it (explore.ts), on cue. */
function strike(at: Vec): void {
  game.explore.bolts.push({ from: add(at, fromAngle(Math.random() * Math.PI * 2, 300 + Math.random() * 200)), to: at, life: 0.35 });
  burst(game, at, '#fff3b0', 14, 160, 0.4, 2);
  // Louder than the storm's own strikes (0.5): in the trailer they have to cut through the theme.
  audio.sfxAt('explode_small', at, 1.3);
}

/** A module joining the ship, with the build mode's sound and a weld flash. */
function weld(cells: ModuleCell[]): void {
  const p = game.player;
  for (const c of cells) {
    p.fit(c);
    const at = p.moduleWorldPos(c);
    flash(game, at, '#9ff3ff', 40, 0.18);
    burst(game, at, '#ffd9a0', 10, 140, 0.45, 2);
  }
  audio.sfx('build_place');
}

// ------------------------------------------------------------------------------------------------ titles

let ctx: CanvasRenderingContext2D;
/** Title sizes are for 1080 lines; the canvas may be another size in ?play. */
let K = 1;
const FONT = '"Segoe UI", system-ui, sans-serif';

function fade(t: number, t0: number, t1: number, fin = 0.25, fout = 0.35): number {
  if (t < t0 || t > t1) return 0;
  return Math.min(1, (t - t0) / fin, (t1 - t) / fout);
}

/** A word across the middle of the screen: thin, wide-spaced, with a dark halo so it reads over anything. */
function card(text: string, t: number, t0: number, t1: number, size = 92, at = 0.76): void {
  const a = fade(t, t0, t1, 0.22, 0.4);
  if (a <= 0) return;
  const { width: W, height: H } = ctx.canvas;
  const grow = 1 + 0.04 * (1 - ease(span(t, t0, t1)));
  ctx.save();
  ctx.globalAlpha = a;
  const cy = H * at;
  const halo = ctx.createRadialGradient(W / 2, cy, 0, W / 2, cy, W * 0.36);
  halo.addColorStop(0, 'rgba(2,4,9,0.5)');
  halo.addColorStop(1, 'rgba(2,4,9,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);
  ctx.translate(W / 2, cy);
  ctx.scale(grow, grow);
  ctx.font = `200 ${size * K}px ${FONT}`;
  ctx.letterSpacing = `${size * K * 0.42}px`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(94,224,255,0.65)';
  ctx.shadowBlur = 36 * K;
  ctx.fillStyle = '#eef6ff';
  // letterSpacing pads after every letter, the last too: nudge left by half a space to centre the word.
  ctx.fillText(text, (size * K * 0.42) / 2, 0);
  ctx.shadowBlur = 0;
  const half = Math.min(W * 0.3, ctx.measureText(text).width * 0.5 + 60 * K) * ease(span(t, t0, t0 + 0.6));
  ctx.strokeStyle = 'rgba(143,227,255,0.55)';
  ctx.lineWidth = 1.5 * K;
  ctx.beginPath();
  ctx.moveTo(-half, size * K * 0.78);
  ctx.lineTo(half, size * K * 0.78);
  ctx.stroke();
  ctx.restore();
}

/** Someone speaking, bottom centre, typed on like MOTH's comms. */
function subtitle(speaker: string, text: string, t: number, t0: number, t1: number, color = '#8fe3ff'): void {
  const a = fade(t, t0, t1, 0.2, 0.3);
  if (a <= 0) return;
  const { width: W, height: H } = ctx.canvas;
  const shown = text.slice(0, Math.ceil(text.length * ease(span(t, t0, t0 + Math.min(1.3, 0.035 * text.length)))));
  ctx.save();
  ctx.globalAlpha = a;
  const band = ctx.createLinearGradient(0, H * 0.72, 0, H);
  band.addColorStop(0, 'rgba(2,4,9,0)');
  band.addColorStop(1, 'rgba(2,4,9,0.7)');
  ctx.fillStyle = band;
  ctx.fillRect(0, H * 0.72, W, H * 0.28);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${20 * K}px ${FONT}`;
  ctx.letterSpacing = `${20 * K * 0.35}px`;
  ctx.fillStyle = color;
  ctx.fillText(speaker.toUpperCase(), W / 2 + (20 * K * 0.35) / 2, H - 150 * K);
  ctx.font = `300 ${40 * K}px ${FONT}`;
  ctx.letterSpacing = '0px';
  ctx.shadowColor = 'rgba(0,0,0,0.9)';
  ctx.shadowBlur = 10 * K;
  ctx.fillStyle = '#e6eef6';
  // Typed on from the left, so measure the whole line and start from its left edge.
  const full = ctx.measureText(text).width;
  ctx.textAlign = 'left';
  ctx.fillText(shown, W / 2 - full / 2, H - 96 * K);
  ctx.restore();
}

/** A lower-left caption like the game's own messages: a small label over a name. */
function caption(label: string, name: string, detail: string, color: string, t: number, t0: number, t1: number): void {
  const a = fade(t, t0, t1, 0.25, 0.35);
  if (a <= 0) return;
  const { height: H } = ctx.canvas;
  const x = 110 * K + 24 * K * (1 - ease(span(t, t0, t0 + 0.5)));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.textAlign = 'left';
  ctx.shadowColor = 'rgba(0,0,0,0.95)';
  ctx.shadowBlur = 12 * K;
  ctx.fillStyle = color;
  ctx.fillRect(x - 22 * K, H - 236 * K, 3 * K, 118 * K);
  ctx.font = `600 ${18 * K}px ${FONT}`;
  ctx.letterSpacing = `${18 * K * 0.4}px`;
  ctx.fillStyle = 'rgba(220,230,240,0.75)';
  ctx.fillText(label.toUpperCase(), x, H - 210 * K);
  ctx.font = `300 ${54 * K}px ${FONT}`;
  ctx.letterSpacing = `${54 * K * 0.06}px`;
  ctx.fillStyle = color;
  ctx.fillText(name, x, H - 158 * K);
  ctx.font = `400 ${24 * K}px ${FONT}`;
  ctx.letterSpacing = `${24 * K * 0.12}px`;
  ctx.fillStyle = 'rgba(220,230,240,0.8)';
  ctx.fillText(detail, x, H - 124 * K);
  ctx.restore();
}

/** The title, as on the game's title screen. */
function logo(t: number): void {
  const { width: W, height: H } = ctx.canvas;
  const a = ease(span(t, 0, 0.9));
  if (a <= 0) return;
  ctx.save();
  const veil = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.55);
  veil.addColorStop(0, `rgba(2,4,9,${0.6 * a})`);
  veil.addColorStop(1, `rgba(2,4,9,${0.25 * a})`);
  ctx.fillStyle = veil;
  ctx.fillRect(0, 0, W, H);
  const size = 150 * K;
  const spacing = size * 0.25;
  ctx.font = `800 ${size}px ${FONT}`;
  ctx.letterSpacing = `${spacing}px`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const y = H / 2 - 30 * K;
  const grow = 1.06 - 0.06 * ease(span(t, 0, 2.2));
  ctx.translate(W / 2, y);
  ctx.scale(grow, grow);
  ctx.globalAlpha = a;
  ctx.shadowColor = 'rgba(94,224,255,0.45)';
  ctx.shadowBlur = 60 * K;
  const g = ctx.createLinearGradient(0, -size * 0.55, 0, size * 0.55);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.6, '#5ee0ff');
  g.addColorStop(1, '#2a7fb0');
  ctx.fillStyle = g;
  ctx.fillText('DRIFTBORN', spacing / 2, 0);
  ctx.shadowBlur = 0;
  ctx.globalAlpha = ease(span(t, 0.7, 1.6));
  ctx.font = `300 ${30 * K}px ${FONT}`;
  ctx.letterSpacing = `${30 * K * 0.4}px`;
  ctx.fillStyle = '#a9b6c4';
  ctx.fillText('SALVAGE  ·  BUILD  ·  SURVIVE', (30 * K * 0.4) / 2, size * 0.75);
  ctx.restore();
}

function black(alpha: number): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

// ------------------------------------------------------------------------------------------------ shots

interface Shot {
  id: string;
  /** Frames [from, to) of the trailer. */
  from: number;
  to: number;
  setup(): void;
  /** Seconds of simulation before the first frame, so the action is already under way at the cut. */
  preroll?: number;
  /** Fly the player (shot time, step). */
  pilot?(t: number, dt: number): void;
  /** Point the camera (after the world has moved this frame). */
  camera?(t: number): void;
  /** How fast time runs at shot time t (slow motion below 1). */
  speed?(t: number): number;
  /** Titles over the frame at shot time t. */
  overlay?(t: number): void;
  /** Cues on frames: sounds or events that aren't the simulation's own. */
  cues?: [number, () => void][];
  /** The player's engine and mining laser are heard (they're in shot). Default true. */
  engine?: boolean;
}

const shots: Shot[] = [];
// Things the shots share with their own callbacks.
let target: Ship | null = null;
let site: Site | null = null;
let anchor: Vec = { x: 0, y: 0 };
let extra: Ship[] = [];

// 1. Cold open: MOTH wakes the captain in what's left of the Lantern.
shots.push({
  id: 'open',
  ...SEC.open,
  engine: false,
  setup() {
    const p = fresh(11);
    p.setHealth(0.55);
    place(p, { x: -3200, y: 2400 }, -0.4, { x: 9, y: -5 });
  },
  pilot(_t, dt) {
    const p = game.player;
    p.angle += dt * 0.05;
    const hurt = p.modules.filter((m) => m.type !== 'core');
    for (const m of hurt) {
      const at = p.moduleWorldPos(m);
      if (Math.random() < dt * 1.6) smoke(game, at, 9, 2.2, p.vel);
      if (Math.random() < dt * 0.5) burst(game, at, '#ffc27a', 5, 70, 0.35, 1.6, p.vel);
    }
  },
  camera(t) {
    const z = t < 2.8 ? lerp(3.4, 3.05, t / 2.8) : lerp(3.05, 1.12, ease(span(t, 2.8, 7.27)));
    look(add(game.player.pos, { x: 0, y: 6 }), z);
  },
  overlay(t) {
    subtitle('MOTH', '...reboot complete. Good morning, Captain.', t, 0.75, 3.55);
    subtitle('MOTH', 'Our ship, the Lantern, is now mostly a debris field.', t, 3.75, 7.15);
    black(1 - ease(span(t, 0, 1.8)));
  },
  cues: [
    [frameAt(0.75), () => audio.sfx('comm')],
    [frameAt(3.75), () => audio.sfx('comm')],
  ],
});

// 2. Salvage: cutting scrap out of the wreckage, then ore out of a rock.
function mineShot(id: string, from: number, to: number, pick: (p: Ship) => void, zoom: [number, number], title?: boolean): Shot {
  return {
    id,
    from,
    to,
    preroll: 0.7,
    setup() {
      const p = fresh(id.length * 7);
      pick(p);
    },
    pilot(_t, dt) {
      const p = game.player;
      if (!target) return;
      steer(p, angleTo(p.pos, target.pos), 0);
      inner().playerMine(dt, target.pos);
    },
    camera(t) {
      const p = game.player;
      look({ x: lerp(p.pos.x, target!.pos.x, 0.42), y: lerp(p.pos.y, target!.pos.y, 0.42) }, lerp(zoom[0], zoom[1], ease(t / ((to - from) / FPS))));
    },
    overlay: title ? (t) => card('SALVAGE', t, 0, 1.45) : undefined,
  };
}
const salvageMid = SEC.salvage.from + Math.round(TITLE_BAR * FPS);
shots.push(
  mineShot(
    'salvage-wreck',
    SEC.salvage.from,
    salvageMid,
    (p) => {
      const wreck = game.rocks.filter((r) => r.kind === 'wreck').sort((a, b) => dist(a.pos, { x: -3700, y: 2820 }) - dist(b.pos, { x: -3700, y: 2820 }))[0];
      target = wreck as unknown as Ship;
      const from = add(wreck.pos, fromAngle(-0.35, wreck.radius + 62));
      place(p, from, angleTo(from, wreck.pos) + Math.PI * 0.08);
    },
    [2.7, 2.35],
    true,
  ),
  mineShot(
    'salvage-ore',
    salvageMid,
    SEC.salvage.to,
    (p) => {
      const near = { x: -2250, y: 2150 };
      const rock = game.rocks.filter((r) => r.kind === 'asteroid' && r.radius > 52).sort((a, b) => dist(a.pos, near) - dist(b.pos, near))[0];
      target = rock as unknown as Ship;
      const from = add(rock.pos, fromAngle(2.6, rock.radius + 70));
      place(p, from, angleTo(from, rock.pos));
    },
    [2.4, 2.75],
  ),
);

// 3. Build: the starting hull becomes a warship, a module or two on every beat of the drums.
shots.push({
  id: 'build',
  ...SEC.build,
  engine: false,
  setup() {
    const p = fresh(5);
    p.setModules(START);
    place(p, { x: 1600 - 330, y: -600 + 40 }, -0.55);
  },
  pilot() {
    const p = game.player;
    p.control.thrust = 0;
    p.control.turn = 0;
    p.vel = { x: 0, y: 0 };
    p.angle += 0.0016;
  },
  camera(t) {
    const p = game.player;
    const haven = game.stations.find((st) => st.id === 'haven')!;
    look({ x: lerp(p.pos.x, haven.pos.x, 0.3), y: lerp(p.pos.y, haven.pos.y, 0.3) + 10 }, lerp(3.0, 2.3, ease(span(t, 0.2, 6.4))));
  },
  overlay: (t) => card('BUILD', t, 0, 1.45),
  cues: BUILD_STEPS.map((cells, k) => [SEC.build.from + frameAt(k * (COMBAT_BAR / 4)) + 1, () => weld(cells)] as [number, () => void]),
});

// 4. Fight: four two-bar cuts against a Reaver pack.
const fightBar = (k: number) => SEC.fight.from + Math.round(k * COMBAT_BAR * FPS);
function warship(seed: number, at: Vec, angle: number, health = 1): Ship {
  const p = fresh(seed);
  p.setModules(WARSHIP);
  p.setHealth(health);
  place(p, at, angle);
  return p;
}
/** Circle the nearest foe at mid range and shoot it: the fight simulator's pilot with a good eye. */
function duel(orbit: number, range = 330): (t: number, dt: number) => void {
  return () => {
    const p = game.player;
    const f = target && !target.dead ? target : nearestFoe();
    if (!f) {
      p.control.thrust = 0;
      return;
    }
    const d = dist(f.pos, p.pos);
    const to = angleTo(p.pos, f.pos);
    if (d > range + 160) steer(p, to, 1);
    else if (d < range - 120) steer(p, to + orbit * Math.PI * 0.7, 1);
    else steer(p, to + orbit * Math.PI * 0.5, 0.75);
    if (d < 700) fireAt(lead(f));
  };
}
const belt = { x: 3350, y: 1500 };
shots.push(
  {
    id: 'fight-pack',
    from: SEC.fight.from,
    to: fightBar(2),
    preroll: 1.6,
    setup() {
      warship(21, belt, 0);
      target = null;
      extra = [
        foe('reaver_brute', 'reavers', add(belt, { x: 620, y: -60 }), Math.PI),
        foe('reaver_raider', 'reavers', add(belt, { x: 560, y: 180 }), Math.PI),
        foe('reaver_raider', 'reavers', add(belt, { x: 700, y: -260 }), Math.PI),
        foe('reaver_scout', 'reavers', add(belt, { x: 470, y: 320 }), Math.PI),
      ];
    },
    pilot: duel(1, 360),
    camera() {
      const p = game.player;
      const f = nearestFoe();
      const mid = f ? { x: lerp(p.pos.x, f.pos.x, 0.38), y: lerp(p.pos.y, f.pos.y, 0.38) } : p.pos;
      look(mid, 1.5);
    },
    overlay: (t) => card('FIGHT', t, 0, 1.4),
  },
  {
    id: 'fight-brute',
    from: fightBar(2),
    to: fightBar(4),
    preroll: 0.5,
    setup() {
      warship(33, belt, 0.2);
      target = foe('reaver_brute', 'reavers', add(belt, { x: 390, y: 40 }), Math.PI);
      target.setHealth(0.6);
      extra = [foe('reaver_raider', 'reavers', add(belt, { x: 520, y: 300 }), Math.PI)];
    },
    pilot: duel(-1, 300),
    camera(t) {
      const p = game.player;
      const f = target!.dead ? p : target!;
      look({ x: lerp(f.pos.x, p.pos.x, 0.22), y: lerp(f.pos.y, p.pos.y, 0.22) }, lerp(2.15, 2.45, ease(t / 3.4)));
    },
  },
  {
    id: 'fight-hit',
    from: fightBar(4),
    to: fightBar(6),
    preroll: 0.4,
    setup() {
      const p = warship(47, belt, -0.3, 0.45);
      p.shield = p.stats.maxShield * 0.15;
      target = null;
      extra = [
        foe('reaver_raider', 'reavers', add(belt, { x: 330, y: -150 }), Math.PI * 0.9),
        foe('reaver_raider', 'reavers', add(belt, { x: 300, y: 220 }), -Math.PI * 0.9),
        foe('reaver_brute', 'reavers', add(belt, { x: -320, y: 120 }), 0),
      ];
    },
    pilot: duel(1, 280),
    camera() {
      look(add(game.player.pos, { x: 30, y: 0 }), 2.05);
    },
  },
  {
    id: 'fight-kill',
    from: fightBar(6),
    to: SEC.fight.to,
    preroll: 0.3,
    setup() {
      warship(59, belt, 0);
      target = foe('reaver_brute', 'reavers', add(belt, { x: 340, y: -40 }), Math.PI);
      target.setHealth(0.45);
      anchor = { ...target.pos };
      extra = [];
    },
    pilot: duel(1, 300),
    camera(t) {
      const f = target!.dead ? anchor : (anchor = { ...target!.pos });
      const p = game.player;
      look({ x: lerp(f.x, p.pos.x, 0.25), y: lerp(f.y, p.pos.y, 0.25) }, lerp(2.0, 2.6, ease(span(t, 0.9, 3.4))));
    },
    speed: (t) => (t < 0.95 ? 1 : t < 2.4 ? 0.28 : lerp(0.28, 1, ease(span(t, 2.4, 3.2)))),
    cues: [[frameAt(sectionStart('fight') + 6 * COMBAT_BAR + 0.95) - 0, () => target && !target.dead && kill(target)]],
  },
);

// 5. Beyond the Drift: an outpost, a gravity well, an ion storm, a derelict's last log. One bar of the theme each.
const deepBar = (k: number) => SEC.deep.from + Math.round(k * TITLE_BAR * FPS);
function deepShip(seed: number, siteId: string, offset: Vec, angle: number, vel: Vec = { x: 0, y: 0 }): Ship {
  const p = fresh(seed);
  game.flags.rustAwake = false;
  p.setModules(WARSHIP);
  p.setHealth(1);
  site = siteById(siteId)!;
  place(p, add(site.pos, offset), angle, vel);
  return p;
}
shots.push(
  {
    id: 'deep-outpost',
    from: SEC.deep.from,
    to: deepBar(1),
    preroll: 1.2,
    setup() {
      deepShip(71, 'site:2,1', { x: -560, y: 330 }, -0.5, { x: 120, y: -70 });
    },
    pilot() {
      steer(game.player, angleTo(game.player.pos, add(site!.pos, { x: 420, y: -260 })), 0.55);
    },
    camera(t) {
      const p = game.player;
      look({ x: lerp(p.pos.x, site!.pos.x, 0.45), y: lerp(p.pos.y, site!.pos.y, 0.45) }, lerp(1.85, 1.65, ease(t / 3.6)));
    },
    overlay(t) {
      card('BEYOND THE DRIFT', t, 0, 1.75, 78, 0.5);
      const r = regionAt(site!.pos);
      if (r) caption('Entering', r.name, `${BIOMES[r.biome].label} · Danger I`, BIOMES[r.biome].color, t, 1.85, 3.62);
    },
  },
  {
    id: 'deep-well',
    from: deepBar(1),
    to: deepBar(2),
    preroll: 1.0,
    setup() {
      const p = deepShip(83, 'site:0,2', { x: 0, y: 0 }, 0);
      const R = site!.radius;
      place(p, add(site!.pos, fromAngle(-2.3, R * 0.46)), -2.3 + Math.PI / 2, fromAngle(-2.3 + Math.PI / 2, 230));
    },
    pilot() {
      const p = game.player;
      const out = angleTo(site!.pos, p.pos);
      const d = dist(p.pos, site!.pos);
      // Skim the rim: along the tangent, leaning out when the well drags us in.
      steer(p, out + Math.PI / 2 - clamp((site!.radius * 0.5 - d) / 200, -0.6, 1.1), 1);
    },
    camera(t) {
      const p = game.player;
      look({ x: lerp(site!.pos.x, p.pos.x, 0.5), y: lerp(site!.pos.y, p.pos.y, 0.5) }, lerp(1.3, 1.15, ease(t / 3.6)));
    },
    overlay: (t) => caption('Discovered', site!.name, 'gravity well', SITE_INFO.well.color, t, 0.35, 3.5),
  },
  {
    id: 'deep-storm',
    from: deepBar(2),
    to: deepBar(3),
    preroll: 0.8,
    setup() {
      deepShip(97, 'site:-1,-5', { x: 160, y: 120 }, -0.3, { x: 90, y: -30 });
    },
    pilot() {
      steer(game.player, -0.3, 0.35);
    },
    camera(t) {
      look(add(game.player.pos, { x: 50, y: -10 }), lerp(1.75, 1.55, ease(t / 3.6)));
    },
    overlay: (t) => caption('Ion storm', site!.name, 'shields down', '#e0c060', t, 0.3, 3.5),
    cues: [
      ...[0.2, 0.75, 1.3, 2.35, 2.8, 3.3].map(
        (s, i) => [deepBar(2) + frameAt(s), () => strike(add(game.player.pos, fromAngle(i * 2.1 + 0.7, 120 + (i % 3) * 70)))] as [number, () => void],
      ),
      [
        deepBar(2) + frameAt(1.85),
        () => {
          const p = game.player;
          const at = add(p.pos, fromAngle(-2.2, 12));
          strike(at);
          game.damageShip(p, 14, null, at);
          explosion(game, at, 1, p.vel);
        },
      ],
    ],
  },
  {
    id: 'deep-derelict',
    from: deepBar(3),
    to: SEC.deep.to,
    preroll: 0.8,
    setup() {
      deepShip(103, 'site:-2,-2', { x: -430, y: 250 }, -0.52, { x: 70, y: -40 });
    },
    pilot() {
      steer(game.player, angleTo(game.player.pos, site!.pos), 0.18);
    },
    camera(t) {
      const p = game.player;
      look({ x: lerp(p.pos.x, site!.pos.x, 0.55), y: lerp(p.pos.y, site!.pos.y, 0.55) }, lerp(1.6, 1.9, ease(t / 3.6)));
    },
    overlay: (t) => subtitle('Recovered log · Cargo hold, sealed', '"It\'s warm, Ines. It\'s warm and it ticks."', t, 0.35, 3.55, '#d8b48a'),
  },
);

// 6. The Rust wakes in the Hollow.
shots.push({
  id: 'rust',
  ...SEC.rust,
  preroll: 1.2,
  setup() {
    const p = fresh(131);
    p.setModules(WARSHIP);
    game.flags.rustAwake = true;
    const hollow = game.poi('hollow')!;
    anchor = hollow.pos;
    place(p, add(hollow.pos, { x: 760, y: 470 }), Math.PI + 0.55);
    extra = [];
    const pool: TemplateId[] = ['rust_husk', 'rust_husk', 'rust_hulk', 'rust_husk', 'rust_husk', 'rust_husk'];
    pool.forEach((t, i) => {
      const at = add(hollow.pos, fromAngle(0.15 + i * 0.3, 260 + (i % 2) * 140));
      const s = foe(t, 'rust', at, angleTo(at, p.pos));
      s.ai!.target = p;
      extra.push(s);
    });
  },
  pilot() {
    const p = game.player;
    p.control.thrust = 0;
    p.control.turn = 0;
  },
  camera(t) {
    look({ x: lerp(anchor.x, game.player.pos.x, 0.58), y: lerp(anchor.y, game.player.pos.y, 0.58) }, lerp(1.05, 1.32, ease(t / 4.4)));
  },
  overlay: (t) => subtitle('MOTH', 'Captain. The wreck is... moving.', t, 0.3, 4.25),
  cues: [[SEC.rust.from + frameAt(0.3), () => audio.sfx('comm')]],
});

// 7. The title.
shots.push({
  id: 'logo',
  ...SEC.logo,
  preroll: 0.5,
  engine: false,
  setup() {
    const p = fresh(149);
    p.setModules(WARSHIP);
    place(p, { x: -1500, y: 900 }, -0.25, { x: 150, y: -38 });
  },
  pilot() {
    steer(game.player, -0.25, 0.6);
  },
  camera(t) {
    look({ x: -1500 + 260 + t * 60, y: 900 - 210 - t * 15 }, 1.0);
  },
  overlay(t) {
    logo(t);
    black(ease(span(t, 4.95, 5.85)));
  },
  cues: [[SEC.logo.from, () => audio.sfx('explode_big', { vol: 0.9, rate: 0.62 })]],
});

// ------------------------------------------------------------------------------------------------ sound log

interface Sound {
  t: number;
  name: string;
  vol: number;
  pan: number;
  rate: number;
}
const sounds: Sound[] = [];
/** The player's engine and mining laser each frame (level 0..1), for the loops. */
const loops: { t: number; on: boolean; thrust: number; mining: number; speed: number }[] = [];
let live = false;

function hookAudio(): void {
  const sfx = audio.sfx.bind(audio);
  audio.sfx = (name, opts = {}) => {
    if (logging) sounds.push({ t: frameIndex / FPS, name, vol: opts.vol ?? 1, pan: opts.pan ?? 0, rate: (opts.rate ?? 1) * speed });
    if (live) sfx(name, opts);
  };
  // As AudioSystem.sfxAt, but against this frame's camera, so it works with no audio device at all.
  audio.sfxAt = (name, pos, vol = 1) => {
    const cam = game.camera;
    const s = cam.toScreen(pos);
    const dx = s.x < 0 ? -s.x : s.x > cam.w ? s.x - cam.w : 0;
    const dy = s.y < 0 ? -s.y : s.y > cam.h ? s.y - cam.h : 0;
    const off = Math.hypot(dx, dy);
    if (off > 700) return;
    const pan = clamp((s.x / Math.max(1, cam.w)) * 2 - 1, -1, 1) * 0.7;
    audio.sfx(name, { vol: (vol * Math.min(1, 0.6 + cam.zoom * 0.4)) / (1 + off / 180), pan });
  };
}

// ------------------------------------------------------------------------------------------------ running

interface Chunk {
  ts: number;
  key: boolean;
  data: Uint8Array;
}
let encoder: VideoEncoder | null = null;
let description: Uint8Array | null = null;
let chunks: Chunk[] = [];
let failure = '';
const stills = new Map<number, string>();

function startEncoder(bitrate: number, width: number, height: number): void {
  encoder = new VideoEncoder({
    output(chunk, meta) {
      if (meta?.decoderConfig?.description) {
        const d = meta.decoderConfig.description;
        description = new Uint8Array(d instanceof ArrayBuffer ? d : (d as ArrayBufferView).buffer.slice(0));
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ ts: chunk.timestamp, key: chunk.type === 'key', data });
    },
    error(e) {
      failure = String(e);
    },
  });
  encoder.configure({
    codec: 'avc1.640028',
    width,
    height,
    bitrate,
    bitrateMode: 'variable',
    framerate: FPS,
    latencyMode: 'quality',
    avc: { format: 'avc' },
  });
}

/** One frame of a shot: cues, then the game's own frame (pilot and camera hooked in), then titles. */
function step(s: Shot, f: number): void {
  shot = s;
  frameIndex = f;
  shotT = (f - s.from) / FPS;
  for (const [at, cue] of s.cues ?? []) if (at === f) cue();
  speed = s.speed?.(shotT) ?? 1;
  clock.tick(FRAME_MS * speed);
  s.overlay?.(shotT);
  const p = game.player;
  loops.push({
    t: f / FPS,
    on: s.engine !== false && !p.dead,
    thrust: s.engine === false || p.dead ? 0 : Math.min(1, Math.abs(p.control.thrust)),
    mining: s.engine === false || !p.beam ? 0 : inner().mineHit ? 1 : 0.6,
    speed,
  });
}

/** Set a shot up and run its preroll (simulated, drawn, not kept). */
function begin(s: Shot): void {
  shot = s;
  logging = false;
  target = null;
  site = null;
  extra = [];
  s.setup();
  shotT = 0;
  frameIndex = s.from;
  // Draw a few frames with the world held still, so every sprite in view exists before the action starts.
  warming = true;
  for (let i = 0; i < 3; i++) clock.tick(FRAME_MS);
  warming = false;
  const pre = Math.round((s.preroll ?? 0) * FPS);
  for (let i = 0; i < pre; i++) {
    shotT = (i - pre) / FPS;
    clock.tick(FRAME_MS);
  }
  game.particles.length = Math.min(game.particles.length, 1500);
}

export interface RunOptions {
  from?: number;
  to?: number;
  /** Frames to keep as PNG stills (read them with stills()). */
  stills?: number[];
  encode?: boolean;
  bitrate?: number;
  /** Encoded size, if not the canvas's own (frames are scaled down on a second canvas). */
  width?: number;
  height?: number;
}

let running = false;
let rendered = 0;
let done = false;

async function run(opts: RunOptions = {}): Promise<void> {
  const from = opts.from ?? 0;
  const to = opts.to ?? TOTAL;
  const keep = new Set(opts.stills ?? []);
  running = true;
  done = false;
  failure = '';
  const width = opts.width ?? ctx.canvas.width;
  const height = opts.height ?? ctx.canvas.height;
  if (opts.encode) startEncoder(opts.bitrate ?? 12_000_000, width, height);
  const scaled = width !== ctx.canvas.width || height !== ctx.canvas.height ? new OffscreenCanvas(width, height) : null;
  const sctx = scaled?.getContext('2d') ?? null;
  if (sctx) sctx.imageSmoothingQuality = 'high';
  try {
    for (const s of shots) {
      if (s.to <= from || s.from >= to) continue;
      begin(s);
      // Shots that start before `from` run up to it unrecorded, so the frame there is what the cut shows.
      logging = true;
      for (let f = s.from; f < Math.min(s.to, to); f++) {
        logging = f >= from;
        step(s, f);
        if (f < from) continue;
        rendered++;
        if (keep.has(f)) stills.set(f, ctx.canvas.toDataURL('image/png'));
        if (encoder) {
          sctx?.drawImage(ctx.canvas, 0, 0, width, height);
          const frame = new VideoFrame(scaled ?? ctx.canvas, { timestamp: Math.round((f * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
          encoder.encode(frame, { keyFrame: f % (FPS * 2) === 0 || f === from });
          frame.close();
          while (encoder.encodeQueueSize > 3) await new Promise((r) => setTimeout(r, 2));
        }
        if (rendered % 4 === 0) await new Promise((r) => setTimeout(r, 0));
        if (failure) throw new Error(failure);
      }
    }
    if (encoder) await encoder.flush();
  } catch (e) {
    failure = failure || String(e);
  } finally {
    logging = false;
    running = false;
    done = true;
  }
}

/** Live preview at real speed (no encoding): /tools/trailer/?play&from=… */
async function play(from: number): Promise<void> {
  live = true;
  for (const s of shots) {
    if (s.to <= from) continue;
    begin(s);
    for (let f = s.from; f < s.to; f++) {
      if (f < from) {
        step(s, f);
        continue;
      }
      await new Promise((r) => clock.realRaf(() => r(null)));
      const t0 = performance.now();
      step(s, f);
      void t0;
    }
  }
}

// ------------------------------------------------------------------------------------------------ boot

async function boot(): Promise<void> {
  // main.ts starts the game two animation frames in, then draws its backdrop.
  for (let i = 0; i < 400 && !(w.game && (w.game as Game).ui); i++) {
    clock.tick(FRAME_MS);
    await new Promise((r) => setTimeout(r, 5));
  }
  game = w.game!;
  ctx = game.ctx;
  K = ctx.canvas.height / 1080;
  game.cinematic = true;
  ART_BUDGET.perFrame = 1e6;
  // The director casts every ship; the spawner stays out of it.
  const g = inner();
  g.spawner.update = () => {};
  const control = g.controlPlayer.bind(game);
  g.controlPlayer = (dt: number) => {
    const p = game.player;
    p.control.thrust = 0;
    p.control.turn = 0;
    if (shot?.pilot) shot.pilot(shotT, dt);
    else if (!shot) control(dt);
  };
  const update = g.update.bind(game);
  g.update = (dt: number) => {
    if (!warming) update(dt);
    shot?.camera?.(shotT);
  };
  hookAudio();
  w.trailer = {
    total: TOTAL,
    fps: FPS,
    shots: shots.map((s) => ({ id: s.id, from: s.from, to: s.to })),
    run,
    status: () => ({ running, done, rendered, failure, chunks: chunks.length }),
    /** Encoded video taken since the last call (base64), and the decoder config once it exists. */
    take() {
      const out = chunks.map((c) => ({ ts: c.ts, key: c.key, b64: b64(c.data) }));
      chunks = [];
      return { description: description ? b64(description) : null, chunks: out };
    },
    stills: () => Object.fromEntries(stills),
    log: () => ({ sounds, loops }),
  };
  const q = new URLSearchParams(location.search);
  if (q.has('play')) void play(Number(q.get('from') ?? 0));
}

function b64(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}

// Unused in the cut for now, kept for shots that want them.
void MODULES;
void sub;

void boot();
