import { Vec, add, dist, fromAngle, len } from '../core/vec';
import { Rng } from '../core/rng';
import { WORLD_RADIUS } from './constants';
import { Rock, RockKind, Station } from './entities';
import type { ModuleType } from './types';

/**
 * The Deep: endless space past the Drift's edge, generated from the sector seed as the player flies.
 *
 * Space is cut into square chunks (CHUNK units). Each chunk's contents (rocks, and at most one site: a derelict,
 * an outpost, an anomaly or a rich lode) come from a hash of its coordinates, so the same place always holds the
 * same things. Chunks around the player are built when they come near and dropped when they're left behind
 * (mined rocks grow back; discoveries are remembered, see Explorer in explore.ts).
 *
 * Chunks are grouped into regions: a Voronoi of jittered points REGION apart. A region has a name, a biome
 * (what it's full of, what lives there, how its sky looks) and a danger tier that rises with distance from the
 * Drift. Everything here is pure: the same coordinates give the same answer, no game state involved.
 */

export const CHUNK = 5000;
export const REGION = 18000;
/** Generated space starts here: inside is the hand-built Drift. */
export const DRIFT_EDGE = WORLD_RADIUS + 800;
/** Each tier of danger is this much farther out. */
const TIER_STEP = 15000;
export const MAX_TIER = 6;
const SEED = 7331;

export type Biome = 'shoals' | 'glass' | 'boneyard' | 'veil' | 'quiet' | 'blight';

export interface BiomeInfo {
  /** What the map calls it. */
  label: string;
  /** Map tint. */
  color: string;
  /** Nebula palette (index into spaceArt's NEBULAE) and how thickly it covers the sky. */
  nebula: number;
  sky: number;
  /** Region name endings. */
  nouns: string[];
  /** How many hostiles roam here, relative to the tier's usual. */
  danger: number;
  /** Whether the Rust hunts here (Reavers otherwise). */
  rust: number;
}

export const BIOMES: Record<Biome, BiomeInfo> = {
  shoals: { label: 'Asteroid shoals', color: '#c9a27a', nebula: 1, sky: 0.7, nouns: ['Shoals', 'Shelf', 'Run', 'Banks'], danger: 1, rust: 0.1 },
  glass: { label: 'Crystal fields', color: '#7ff0ff', nebula: 3, sky: 0.9, nouns: ['Glassfield', 'Lattice', 'Prisms', 'Shards'], danger: 0.8, rust: 0.2 },
  boneyard: { label: 'Wreck graveyard', color: '#9aa3ae', nebula: 5, sky: 0.8, nouns: ['Boneyard', 'Graves', 'Wake', 'Ossuary'], danger: 1, rust: 0.5 },
  veil: { label: 'Storm veil', color: '#e0c060', nebula: 4, sky: 1.25, nouns: ['Veil', 'Squall', 'Shroud', 'Maelstrom'], danger: 0.9, rust: 0.2 },
  quiet: { label: 'Empty dark', color: '#6a7488', nebula: 0, sky: 0.2, nouns: ['Hush', 'Deep', 'Quiet', 'Abyss'], danger: 0.35, rust: 0.3 },
  blight: { label: 'Blighted space', color: '#a9cf3a', nebula: 2, sky: 1.0, nouns: ['Blight', 'Canker', 'Rot', 'Mire'], danger: 1.3, rust: 0.9 },
};

const ADJECTIVES = [
  'Kestrel', 'Tallow', 'Marrow', 'Sable', 'Corvid', 'Halberd', 'Brine', 'Cinder', 'Lantern', 'Widow', 'Ember', 'Ashen',
  'Hollow', 'Pale', 'Gallant', 'Saint Orrin', 'Mercy', 'Quiet Ox', 'Juniper', 'Vesper', 'Larkspur', 'Mire', 'Gannet',
  'Tolling', 'Copperhead', 'Lodestar', 'Wren', 'Grackle', 'Furnace', 'Sorrow', 'Cobalt', 'Thistle', 'Wick', 'Harrow',
  'Blackwater', 'Steeple', 'Candle', 'Starling', 'Drover', 'Bellwether', 'Gloam', 'Ironwood', 'Petrel', 'Morrow',
];

export interface Region {
  id: string;
  name: string;
  biome: Biome;
  center: Vec;
  tier: number;
}

export type SiteKind = 'derelict' | 'outpost' | 'well' | 'storm' | 'beacon' | 'lode';

export const SITE_INFO: Record<SiteKind, { label: string; color: string; icon: string }> = {
  derelict: { label: 'Derelict', color: '#d8b48a', icon: '◆' },
  outpost: { label: 'Outpost', color: '#b9a7ff', icon: '■' },
  well: { label: 'Gravity well', color: '#c48bff', icon: '◎' },
  storm: { label: 'Ion storm', color: '#e0c060', icon: '≈' },
  beacon: { label: 'Cartographer beacon', color: '#8fe3ff', icon: '✦' },
  lode: { label: 'Rich lode', color: '#c48bff', icon: '❖' },
};

/** A place worth finding. `radius`: get this close to discover it (anomalies: their reach). */
export interface Site {
  id: string;
  kind: SiteKind;
  name: string;
  pos: Vec;
  radius: number;
  tier: number;
  region: Region;
  /** A seed for whatever the site needs to roll. */
  seed: number;
}

export function chunkKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

export function chunkOf(p: Vec): [number, number] {
  return [Math.floor(p.x / CHUNK), Math.floor(p.y / CHUNK)];
}

export function chunkCenter(cx: number, cy: number): Vec {
  return { x: (cx + 0.5) * CHUNK, y: (cy + 0.5) * CHUNK };
}

function hash(x: number, y: number, salt: number): number {
  let h = (x * 374761393 + y * 668265263 + salt * 2246822519 + SEED * 3266489917) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}

function rngAt(x: number, y: number, salt: number): Rng {
  return new Rng(hash(x, y, salt));
}

/** 0 inside the Drift, then 1 just past its edge, rising every TIER_STEP. */
export function tierAt(p: Vec): number {
  const d = len(p);
  if (d < DRIFT_EDGE) return 0;
  return Math.min(MAX_TIER, 1 + Math.floor((d - DRIFT_EDGE) / TIER_STEP));
}

export function inDrift(p: Vec): boolean {
  return len(p) < DRIFT_EDGE;
}

function pickWeighted<T extends string>(r: Rng, weights: Partial<Record<T, number>>): T {
  const entries = Object.entries(weights) as [T, number][];
  let total = 0;
  for (const [, w] of entries) total += w;
  let x = r.next() * total;
  for (const [k, w] of entries) {
    x -= w;
    if (x <= 0) return k;
  }
  return entries[entries.length - 1][0];
}

const regionCache = new Map<string, Region>();

function regionCell(rx: number, ry: number): Region {
  const id = `${rx},${ry}`;
  const hit = regionCache.get(id);
  if (hit) return hit;
  const r = rngAt(rx, ry, 11);
  const center = { x: (rx + 0.15 + r.next() * 0.7) * REGION, y: (ry + 0.15 + r.next() * 0.7) * REGION };
  const tier = Math.max(1, tierAt(center));
  const biome = pickWeighted<Biome>(r, {
    shoals: tier <= 2 ? 3 : 2,
    glass: 2,
    boneyard: 2,
    veil: tier >= 2 ? 1.5 : 0.8,
    quiet: 1 + tier * 0.4,
    blight: tier >= 3 ? 1 + (tier - 3) * 0.6 : tier === 2 ? 0.4 : 0,
  });
  const info = BIOMES[biome];
  const name = `${r.pick(ADJECTIVES)} ${r.pick(info.nouns)}`;
  const region = { id, name, biome, center, tier };
  regionCache.set(id, region);
  return region;
}

/** Look a region up by id ("rx,ry"). */
export function regionById(id: string): Region | null {
  const m = /^(-?\d+),(-?\d+)$/.exec(id);
  return m ? regionCell(Number(m[1]), Number(m[2])) : null;
}

/** The region a point is in (the nearest region centre), or null inside the Drift. */
export function regionAt(p: Vec): Region | null {
  if (inDrift(p)) return null;
  return nearestRegions(p)[0].region;
}

/** The two nearest region centres, nearest first, with distances (for blending skies at the borders). */
export function nearestRegions(p: Vec): { region: Region; d: number }[] {
  const rx = Math.floor(p.x / REGION);
  const ry = Math.floor(p.y / REGION);
  const out: { region: Region; d: number }[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const region = regionCell(rx + dx, ry + dy);
      out.push({ region, d: dist(p, region.center) });
    }
  }
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, 2);
}

/** How many nebula palettes the sky has (spaceArt's NEBULAE). */
export const SKY_PALETTES = 6;

export interface Sky {
  /** Cover of each nebula palette out in the Deep. */
  weights: number[];
  /** 0 in the Drift (its own hand-placed sky), 1 out in the Deep; in between across the edge. */
  deep: number;
}

/** The sky over a point: the region's palette, blended with the next region's near their border. */
export function skyAt(p: Vec): Sky | null {
  const deep = Math.min(1, Math.max(0, (len(p) - (DRIFT_EDGE - 1500)) / 3000));
  if (deep <= 0) return null;
  const [a, b] = nearestRegions(p);
  const t = Math.max(0, 1 - (b.d - a.d) / 5000) * 0.5;
  const weights = new Array(SKY_PALETTES).fill(0);
  const ia = BIOMES[a.region.biome];
  const ib = BIOMES[b.region.biome];
  weights[ia.nebula] += (1 - t) * ia.sky;
  weights[ib.nebula] += t * ib.sky;
  return { weights, deep };
}

// ------------------------------------------------------------------------------------------- sites

const OUTPOST_NAMES = [
  "Mercy's Rest", 'Halfway House', 'The Patient Lamp', 'Last Kettle', 'Hob\'s Anchorage', 'Lantern Hollow', 'The Long Wait',
  'Sister Ada\'s', 'Cold Comfort', 'The Tin Chapel', 'Gannet Roost', 'Waymark Nine', 'The Quiet Table', 'Drover\'s Light',
  'Saint Orrin\'s Hook', 'The Spindle', 'Furrow Station', 'Old Candle', 'The Borrowed Moon', 'Nightjar Post',
];
const OUTPOST_BLURBS = [
  'A rock with a door in it and a lamp in the window. The hermits inside trade in whispers and dried fruit.',
  'Three gutted haulers welded nose to nose. Someone grows tomatoes in the reactor bay.',
  'A prospectors\' co-op that keeps its lamps lit for anyone lost out here. Charts are worth more than credits.',
  'A chapel of sorts, built around a beacon nobody can read. The keepers will buy whatever you have seen.',
  'A refuelling stop that ran out of fuel years ago and kept going on stubbornness.',
  'Runaways, mostly. They don\'t ask where you came from and they\'d rather you didn\'t either.',
];
const SHIP_NAMES = [
  'Patient Ox', 'Second Chance', 'Morning Bell', 'Grey Heron', 'Ninefold', 'Kindly Ghost', 'Tamsin\'s Pride', 'Saltmarsh',
  'Vigil', 'Low Tide', 'Fennimore', 'Ardent', 'Coalback', 'Wishbone', 'Halcyon Day', 'Sixpence', 'Bright Harrow', 'Orison',
];

/** The site in a chunk, if it has one. Pure and cached: cheap to ask about chunks far from the player. */
const siteCache = new Map<string, Site | null>();

export function siteIn(cx: number, cy: number): Site | null {
  const key = chunkKey(cx, cy);
  if (siteCache.has(key)) return siteCache.get(key)!;
  const site = makeSite(cx, cy);
  siteCache.set(key, site);
  return site;
}

function makeSite(cx: number, cy: number): Site | null {
  const r = rngAt(cx, cy, 23);
  if (!r.chance(0.42)) return null;
  const pos = { x: (cx + 0.2 + r.next() * 0.6) * CHUNK, y: (cy + 0.2 + r.next() * 0.6) * CHUNK };
  if (len(pos) < DRIFT_EDGE + 1800) return null;
  const region = regionAt(pos)!;
  const tier = tierAt(pos);
  const w: Partial<Record<SiteKind, number>> = {
    shoals: { derelict: 2, outpost: 2, lode: 2, well: 1, beacon: 0.6 },
    glass: { lode: 3, well: 2, outpost: 1, derelict: 1, beacon: 0.6 },
    boneyard: { derelict: 4, outpost: 0.6, beacon: 0.6, well: 0.5 },
    veil: { storm: 4, derelict: 1, beacon: 1, outpost: 0.6 },
    quiet: { beacon: 2, derelict: 1.5, well: 1, outpost: 0.8 },
    blight: { derelict: 3, storm: 1, beacon: 0.5 },
  }[region.biome];
  // The Wayfarers don't settle where it's deadliest.
  if (tier > 4) delete w.outpost;
  const kind = pickWeighted<SiteKind>(r, w);
  const adj = r.pick(ADJECTIVES);
  const name = {
    derelict: `Wreck of the ${r.pick(SHIP_NAMES)}`,
    outpost: r.pick(OUTPOST_NAMES),
    well: `The ${adj} Well`,
    storm: `${adj} Squall`,
    beacon: `Beacon ${String.fromCharCode(65 + r.int(0, 25))}-${r.int(2, 99)}`,
    lode: `${adj} Lode`,
  }[kind];
  const radius = { derelict: 450, outpost: 600, well: 1100, storm: 1700, beacon: 450, lode: 800 }[kind];
  return { id: `site:${cx},${cy}`, kind, name, pos, radius, tier, region, seed: hash(cx, cy, 31) };
}

/** Blueprints a derelict might still hold, by tier. */
export const DEEP_BLUEPRINTS: ModuleType[][] = [
  [],
  ['armor', 'reactor', 'cannon', 'flak'],
  ['armor', 'reactor', 'cannon', 'shield', 'flak', 'laser'],
  ['reactor', 'cannon', 'shield', 'laser', 'missile'],
  ['shield', 'missile', 'railgun', 'pointdef', 'repeater'],
  ['railgun', 'pointdef', 'repeater', 'swarm', 'lance'],
  ['repeater', 'swarm', 'gauss', 'lance'],
];

/**
 * What an outpost sells: the Drift's staples close in, the newer weapons further out, and from tier IV now and
 * then one rare blueprint, at a price.
 */
export function outpostOffers(site: Site): { type: ModuleType; price: number }[] {
  const r = new Rng(site.seed);
  const pool: [ModuleType, number][] = [['armor', 80], ['reactor', 130], ['cannon', 280], ['shield', 260], ['blaster', 50]];
  if (site.tier >= 2) pool.push(['flak', 220], ['laser', 340]);
  if (site.tier >= 3) pool.push(['missile', 380], ['pointdef', 240], ['railgun', 460]);
  const n = r.int(2, 3) + (site.tier >= 3 ? 1 : 0);
  const out: { type: ModuleType; price: number }[] = [];
  while (out.length < n) {
    const [type, price] = r.pick(pool);
    if (!out.some((o) => o.type === type)) out.push({ type, price: Math.round(price * (0.9 + r.next() * 0.25)) });
  }
  if (site.tier >= 4 && r.chance(0.3 + 0.1 * (site.tier - 4))) {
    const [type, price] = r.pick<[ModuleType, number]>([['repeater', 950], ['swarm', 1050], ['lance', 1150], ['gauss', 1350]]);
    out.push({ type, price: Math.round(price * (0.9 + r.next() * 0.3)) });
  }
  return out;
}

export function outpostBlurb(site: Site): string {
  return new Rng(site.seed + 1).pick(OUTPOST_BLURBS);
}

// ------------------------------------------------------------------------------------------- content

/** Rocks are drawn and collided at this multiple of their resource-sized radius (as in world.ts). */
const ROCK_SCALE = 1.3;

export interface ChunkContent {
  rocks: Rock[];
  stations: Station[];
}

function rock(kind: RockKind, pos: Vec, radius: number, amount: number, r: Rng, chunk: string): Rock {
  const rk = new Rock(kind, pos, radius * ROCK_SCALE, Math.round(amount), r);
  rk.chunk = chunk;
  return rk;
}

function cluster(out: Rock[], r: Rng, chunk: string, center: Vec, count: number, kind: RockKind, spread: number, rich: number, voidShare = 0): void {
  for (let i = 0; i < count; i++) {
    const pos = add(center, fromAngle(r.range(0, Math.PI * 2), Math.sqrt(r.next()) * spread));
    if (inDrift(pos)) continue;
    const exotic = kind === 'crystal' && r.chance(voidShare);
    const radius = kind === 'crystal' ? r.range(18, 34) : kind === 'wreck' ? r.range(24, 50) : r.range(22, 60);
    const amount = radius * (kind === 'crystal' ? 0.6 : kind === 'wreck' ? 0.5 : 1.2) * rich * (exotic ? 0.5 : 1);
    const rk = rock(kind, pos, radius, amount, r, chunk);
    if (exotic) {
      rk.exotic = true;
      rk.resource = 'voidglass';
    }
    out.push(rk);
  }
}

/**
 * Everything in a chunk: its rocks and, for an outpost, the station. `hasBlueprint` says whether the player
 * still lacks a module (a derelict only holds a blueprint you don't have yet).
 */
export function buildChunk(cx: number, cy: number, lacks: (t: ModuleType) => boolean): ChunkContent {
  const key = chunkKey(cx, cy);
  const center = chunkCenter(cx, cy);
  const r = rngAt(cx, cy, 47);
  const rocks: Rock[] = [];
  const stations: Station[] = [];
  // Chunks straddling the Drift's edge still take the region of their centre (only the rocks outside are kept).
  const region = nearestRegions(center)[0].region;
  const tier = Math.max(1, tierAt(center));
  const rich = 1 + 0.3 * (tier - 1);
  const spot = () => add(center, { x: r.range(-0.45, 0.45) * CHUNK, y: r.range(-0.45, 0.45) * CHUNK });
  const voidShare = tier >= 3 ? 0.12 : tier === 2 ? 0.04 : 0;

  switch (region.biome) {
    case 'shoals':
      for (let i = r.int(2, 4); i > 0; i--) cluster(rocks, r, key, spot(), r.int(8, 18), 'asteroid', r.range(450, 850), rich);
      cluster(rocks, r, key, center, r.int(3, 7), 'asteroid', CHUNK * 0.5, rich);
      break;
    case 'glass':
      for (let i = r.int(1, 3); i > 0; i--) cluster(rocks, r, key, spot(), r.int(5, 11), 'crystal', r.range(350, 650), rich, voidShare);
      cluster(rocks, r, key, center, r.int(3, 6), 'asteroid', CHUNK * 0.5, rich);
      break;
    case 'boneyard':
      for (let i = r.int(1, 3); i > 0; i--) cluster(rocks, r, key, spot(), r.int(4, 9), 'wreck', r.range(300, 600), rich);
      cluster(rocks, r, key, center, r.int(2, 4), 'asteroid', CHUNK * 0.5, rich);
      break;
    case 'veil':
      cluster(rocks, r, key, spot(), r.int(4, 8), 'asteroid', r.range(400, 700), rich);
      cluster(rocks, r, key, spot(), r.int(2, 5), 'crystal', r.range(300, 500), rich, voidShare);
      break;
    case 'quiet':
      cluster(rocks, r, key, center, r.int(0, 3), r.chance(0.3) ? 'crystal' : 'asteroid', CHUNK * 0.5, rich * 1.3, voidShare * 2);
      break;
    case 'blight':
      for (let i = r.int(1, 2); i > 0; i--) {
        const start = rocks.length;
        cluster(rocks, r, key, spot(), r.int(3, 7), 'wreck', r.range(300, 600), rich);
        for (let k = start; k < rocks.length; k++) rocks[k].infested = r.chance(0.6);
      }
      cluster(rocks, r, key, center, r.int(1, 3), 'asteroid', CHUNK * 0.5, rich);
      break;
  }

  const site = siteIn(cx, cy);
  if (site) {
    const sr = new Rng(site.seed);
    // Keep the site itself clear of loose rock.
    const clear = site.kind === 'storm' || site.kind === 'lode' ? 0 : site.kind === 'well' ? 260 : 320;
    for (let i = rocks.length - 1; i >= 0; i--) if (clear && dist(rocks[i].pos, site.pos) < clear) rocks.splice(i, 1);
    switch (site.kind) {
      case 'derelict': {
        const hulk = rock('wreck', site.pos, sr.range(95, 140), (60 + 30 * tier), sr, key);
        hulk.spin *= 0.3;
        const pool = DEEP_BLUEPRINTS[Math.min(tier, DEEP_BLUEPRINTS.length - 1)].filter(lacks);
        if (pool.length && sr.chance(0.55)) hulk.blueprint = sr.pick(pool);
        hulk.infested = region.biome === 'blight' || (region.biome === 'boneyard' && sr.chance(0.4));
        rocks.push(hulk);
        for (let i = sr.int(5, 9); i > 0; i--) {
          const d = rock('wreck', add(site.pos, fromAngle(sr.range(0, Math.PI * 2), sr.range(220, 520))), sr.range(22, 42), 16 * rich, sr, key);
          d.infested = hulk.infested && sr.chance(0.5);
          rocks.push(d);
        }
        break;
      }
      case 'outpost': {
        stations.push(
          new Station({
            id: site.id,
            name: site.name,
            faction: 'wayfarers',
            pos: { ...site.pos },
            radius: sr.range(78, 96),
            weapon: { damage: 12, cooldown: 0.55, speed: 920, range: 760, spread: 0.04, color: '#c9b8ff', size: 3.5, sound: 'blaster' },
            offers: outpostOffers(site),
            blurb: outpostBlurb(site),
          }),
        );
        cluster(rocks, sr, key, add(site.pos, fromAngle(sr.range(0, 6.28), 900)), sr.int(6, 10), 'asteroid', 380, rich);
        break;
      }
      case 'well':
        // Rich crystal (void glass deeper out) caught in orbit around the well.
        for (let i = sr.int(8, 14); i > 0; i--) {
          const pos = add(site.pos, fromAngle(sr.range(0, Math.PI * 2), sr.range(280, 700)));
          const exotic = tier >= 2 && sr.chance(0.45);
          const rk = rock('crystal', pos, sr.range(20, 34), (exotic ? 14 : 24) * rich, sr, key);
          if (exotic) {
            rk.exotic = true;
            rk.resource = 'voidglass';
          }
          rocks.push(rk);
        }
        break;
      case 'storm':
        for (let i = sr.int(2, 4); i > 0; i--) {
          cluster(rocks, sr, key, add(site.pos, fromAngle(sr.range(0, 6.28), sr.range(0, site.radius * 0.7))), sr.int(4, 8), 'crystal', 350, rich * 1.4, voidShare * 2 + 0.05);
        }
        break;
      case 'lode':
        cluster(rocks, sr, key, site.pos, sr.int(10, 16), 'crystal', 520, rich * 1.5, tier >= 2 ? 0.4 : 0.1);
        cluster(rocks, sr, key, site.pos, sr.int(6, 10), 'asteroid', 700, rich * 1.5);
        break;
      case 'beacon':
        break;
    }
  }
  return { rocks, stations };
}

/** Sites in the chunks within `radius` of a point. */
export function sitesNear(p: Vec, radius: number): Site[] {
  const [x0, y0] = chunkOf({ x: p.x - radius, y: p.y - radius });
  const [x1, y1] = chunkOf({ x: p.x + radius, y: p.y + radius });
  const out: Site[] = [];
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const s = siteIn(cx, cy);
      if (s && dist(s.pos, p) <= radius) out.push(s);
    }
  }
  return out;
}

/** Look a site up by id ("site:cx,cy"). */
export function siteById(id: string): Site | null {
  const m = /^site:(-?\d+),(-?\d+)$/.exec(id);
  return m ? siteIn(Number(m[1]), Number(m[2])) : null;
}
