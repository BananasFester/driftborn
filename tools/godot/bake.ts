/**
 * Runs in headless Chrome (see bake.mjs): bakes the game's procedural art into textures for the Godot project.
 * `window.bake(part)` renders one part and posts its textures to the script, which writes them to godot/art/.
 */
import { MODULE_ART, PALETTES, cylGrad, headCache, metalGrad, pipe, raisedPlate, rivet, turretHead, windows } from '../../src/render/shipArt.ts?bake';
import { prng } from '../../src/render/noise';
import { icons } from './icons';
import { KIT, type Helpers } from './kit';
import { HEIGHT_MAX, Recorder, type Runs, type Sprite } from './sculpt';
import { CELL_PX, SPAN, rocks } from './rocks';
import { grime, nebula, plating, rockDetail, smoke, stars, type Tex } from './tiles';

/** Texels per world unit in the module atlas. */
const PPU = 5.3333;
const K: [number, number, number] = [0, 0, 0], F: [number, number, number] = [255, 255, 255];
const dark = { base: K, paint: K, paint2: K, trim: '#000000', window: '#000000', engine: '#000000', glass: ['#000000', '#000000'], lit: true, corroded: false, stripe: 'none' };
const HULL_RUNS = [{}, { base: F }, { paint: F }, { paint2: F }, { glass: ['#ffffff', '#ffffff'] }];
const GLOW_RUNS = [{}, { trim: '#ffffff' }, { window: '#ffffff' }, { engine: '#ffffff' }];

interface Spec { name: string; type: string; open?: Partial<Record<'front' | 'back' | 'up' | 'down', boolean>>; first?: number; seed?: number }

const SPECS: Spec[] = [
  { name: 'core', type: 'core' },
  ...[0.1, 0.3, 0.5, 0.7, 0.9].map((first, i) => ({ name: `hull${i}`, type: 'hull', first })),
  { name: 'armor', type: 'armor', seed: 3 },
  { name: 'armor_front', type: 'armor', open: { front: true }, seed: 5 },
  { name: 'armor_up', type: 'armor', open: { up: true }, seed: 7 },
  { name: 'armor_down', type: 'armor', open: { down: true }, seed: 9 },
  { name: 'thruster', type: 'thruster', open: { back: true } },
  { name: 'thruster_in', type: 'thruster' },
  { name: 'miner', type: 'miner', open: { front: true } },
  { name: 'miner_in', type: 'miner' },
  ...[11, 12, 13, 14].map((seed, i) => ({ name: `cargo${i}`, type: 'cargo', seed })),
];

function run(spec: Spec) {
  const anchors: Record<string, { x: number; y: number }[]> = { nozzles: [], turrets: [], reactors: [], shields: [], lens: [] };
  const hull: Recorder[] = [], glow: Recorder[] = [];
  const draw = (pal: object, keep: boolean) => {
    const g = new Recorder(), e = new Recorder(), r = prng(spec.seed ?? 1);
    let n = 0;
    const s = Object.fromEntries(Object.keys(anchors).map((k) => [k, [] as { x: number; y: number }[]]));
    const open = { front: false, back: false, up: false, down: false, ...spec.open };
    MODULE_ART[spec.type](g, e, { ...dark, ...pal }, () => (n++ === 0 && spec.first !== undefined ? spec.first : r()), open, { ...s, cells: [] }, 0, 0);
    if (keep) Object.assign(anchors, s);
    return [g, e];
  };
  HULL_RUNS.forEach((p, i) => hull.push(draw(p, i === 0)[0]));
  GLOW_RUNS.forEach((p) => { const [g, e] = draw(p, false); void g; glow.push(e); });
  return { runs: { hull: hull.map((r) => r.ops), glow: glow.map((r) => r.ops) }, anchors };
}

function runHead(type: string) {
  const hull = HULL_RUNS.map((p) => {
    PALETTES.player = { ...dark, ...p };
    headCache.clear();
    const g = new Recorder();
    (globalThis as { __head?: Recorder }).__head = g;
    turretHead(type, 'player');
    return g.ops;
  });
  return { hull, glow: [[], [], [], []] };
}

/** Sculpts in worker threads, a few at a time. */
const idle: Worker[] = [], queue: ((w: Worker) => void)[] = [];
let made = 0;
async function carve(runs: Runs, name: string): Promise<Sprite> {
  const w = idle.pop() ?? (made < 6 ? (made++, new Worker(new URL('./sculptor.ts', import.meta.url), { type: 'module' })) : await new Promise<Worker>((ok) => queue.push(ok)));
  const out = await new Promise<Sprite & { error?: string }>((ok, fail) => {
    const t = performance.now();
    const slow = setTimeout(() => fail(new Error(`${name} is taking for ever`)), 40000);
    w.onmessage = (e) => {
      clearTimeout(slow);
      console.debug(`${name}: ${((performance.now() - t) / 1000).toFixed(1)} s`);
      ok(e.data);
    };
    w.onerror = (e) => fail(new Error(e.message || 'the sculptor failed'));
    w.postMessage({ runs, ppu: PPU });
  });
  const next = queue.shift();
  if (next) next(w);
  else idle.push(w);
  if (out.error) throw new Error(out.error);
  return out;
}

interface Placed extends Sprite { name: string; u: number; v: number; anchors?: Record<string, { x: number; y: number }[]> }

/** Shelf packing, tallest first. */
function layout(list: Placed[], width: number): number {
  const PAD = 4;
  let x = 0, y = 0, shelf = 0;
  for (const s of [...list].sort((a, b) => b.h - a.h || b.w - a.w)) {
    if (x + s.w > width) { x = 0; y += shelf + PAD; shelf = 0; }
    s.u = x; s.v = y;
    x += s.w + PAD;
    shelf = Math.max(shelf, s.h);
  }
  return y + shelf;
}

/** Spread colours past the edge of what's drawn, so filtering at a silhouette doesn't pull in black. */
function bleed(data: Uint8Array, mask: Uint8Array, w: number, h: number, chans: number[], passes = 10): void {
  let known = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) known[i] = mask[i * 4 + 3] > 100 ? 1 : 0;
  for (let p = 0; p < passes; p++) {
    const next = known.slice();
    for (let i = 0; i < w * h; i++) {
      if (known[i]) continue;
      const x = i % w, y = (i / w) | 0;
      let n = 0;
      const sum = [0, 0, 0, 0];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy;
        if (X < 0 || Y < 0 || X >= w || Y >= h || !known[Y * w + X]) continue;
        n++;
        for (const c of chans) sum[c] += data[(Y * w + X) * 4 + c];
      }
      if (!n) continue;
      for (const c of chans) data[i * 4 + c] = sum[c] / n;
      next[i] = 1;
    }
    known = next;
  }
}

async function save(t: Tex): Promise<void> {
  const r = await fetch(`/__save?name=${t.name}&w=${t.w}&h=${t.h}`, { method: 'POST', body: t.data as BodyInit });
  if (!r.ok) throw new Error(`saving ${t.name}: ${r.status}`);
}

/** Packs sprites into four textures (colour, shape, mask, glow), saves them, and says where everything is. */
async function atlas(list: Placed[], name: string, W: number) {
  const H = Math.ceil(layout(list, W) / 4) * 4;
  const names = ['color', 'shape', 'mask', 'glow'].map((n) => `${name}_${n}`);
  const out = names.map((_, i) => { const d = new Uint8Array(W * H * 4); if (i === 1) for (let k = 0; k < W * H; k++) d.set([128, 128, 0, 255], k * 4); return d; });
  for (const s of list) for (let y = 0; y < s.h; y++) s.layers.forEach((l, i) => out[i].set(l.subarray(y * s.w * 4, (y + 1) * s.w * 4), ((s.v + y) * W + s.u) * 4));
  bleed(out[0], out[0], W, H, [0, 1, 2]);
  bleed(out[2], out[0], W, H, [0, 1, 2, 3]);
  for (let i = 0; i < 4; i++) await save({ name: names[i], w: W, h: H, data: out[i] });
  const sprites = Object.fromEntries(list.map((s) => {
    const extra = Object.fromEntries(Object.entries(s.anchors ?? {}).filter(([, v]) => v.length).map(([k, v]) => [k, v.map((p) => [p.x, p.y])]));
    return [s.name, { uv: [s.u, s.v, s.w, s.h], x: s.x, y: s.y, ...extra }];
  }));
  return { ppu: PPU, width: W, height: H, heightMax: HEIGHT_MAX, sprites };
}

const parts: Record<string, () => Promise<unknown>> = {
  async modules() {
    const list: Placed[] = [], failed: string[] = [];
    const done = new Set(SPECS.map((s) => s.type));
    const all = [...SPECS, ...Object.keys(MODULE_ART).filter((t) => !done.has(t)).map((t) => ({ name: t, type: t }))];
    const work: { name: string; runs: Runs; anchors?: Placed['anchors'] }[] = [];
    for (const spec of all) {
      try {
        const { runs, anchors } = run(spec);
        work.push({ name: spec.name, runs, anchors });
        if (anchors.turrets.length) work.push({ name: `head_${spec.type}`, runs: runHead(spec.type) });
      } catch (e) {
        failed.push(`${spec.name}: ${(e as Error).message}`);
      }
    }
    list.push(...(await Promise.all(work.map(async ({ name, runs, anchors }) => ({ ...(await carve(runs, name)), name, u: 0, v: 0, ...(anchors ? { anchors } : {}) })))));
    return { modules: await atlas(list, 'module', 1024), failed };
  },
  /** Parts for stations and beacons (kit.ts). */
  async kit() {
    const helpers = { cylGrad, metalGrad, pipe, raisedPlate, rivet, windows } as unknown as Helpers;
    const draw = (part: (typeof KIT)[string], pal: object) => {
      const g = new Recorder(), e = new Recorder();
      part(g, e, { ...dark, ...pal } as never, helpers);
      return [g.ops, e.ops];
    };
    const list = await Promise.all(Object.entries(KIT).map(async ([name, part]) => ({
      ...(await carve({ hull: HULL_RUNS.map((p) => draw(part, p)[0]), glow: GLOW_RUNS.map((p) => draw(part, p)[1]) }, name)), name, u: 0, v: 0,
    })));
    return { kit: await atlas(list, 'kit', 1024) };
  },
  /** Pictures of the modules for the interface, made from the atlas `modules` saved. */
  async icons() {
    const { MODULE_ORDER, STATION_ORDER } = await import('../../src/game/modules');
    const { webp, ...rest } = await icons(['core', ...new Set([...MODULE_ORDER, ...STATION_ORDER])]);
    return { icons: rest, files: { 'src/godot/icons.webp': webp } };
  },
  async rocks() {
    const { tex, profiles } = rocks();
    for (const t of tex) await save(t);
    return { rocks: { cell: CELL_PX, span: SPAN, cols: 4, rows: 3, ore: 8, profiles } };
  },
  /** Module stats, ship layouts, difficulty knobs, prices and faction colours, so both versions of the game share one source. */
  async rules() {
    const [m, t, b, y, palettes] = await Promise.all([import('../../src/game/modules'), import('../../src/game/templates'), import('../../src/game/balance'), import('../../src/game/types'), Promise.resolve(PALETTES)]);
    return { rules: { modules: m.MODULES, coreGun: m.CORE_GUN, templates: t.TEMPLATES, balance: b.BALANCE, palettes, prices: Object.fromEntries(Object.entries(y.RESOURCE_INFO).map(([k, r]) => [k, r.price])) } };
  },
  async plating() { await save(plating()); return {}; },
  async wear() { await save(grime()); await save(rockDetail()); return {}; },
  async smoke() { await save(smoke()); return {}; },
  async sky() { await save(nebula()); await save(stars()); return {}; },
};
Object.assign(window, { bake: (part: string) => parts[part](), ready: true });
