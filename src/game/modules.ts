import type { Sfx } from '../audio/audio';
import type { Ship } from './ship';
import { RESOURCE_INFO, type Cost, type ModuleType, type Resource } from './types';

/**
 * How a weapon delivers its damage.
 * - bolt: a single round (blasters, cannons, the core gun)
 * - flak: a cone of `pellets` rounds, each doing `damage`
 * - rail: a very fast slug that punches through up to `pierce` modules after the first, losing 30% each time
 * - missile: `volley` homing missiles that lock onto the enemy nearest the aim, whose damage `splash` spreads over the modules round the impact
 * - beam: a pulse lasting `beam` seconds that burns whatever it touches (`damage` over the whole pulse), sweeping
 *   after the aim at `track` radians a second; a prism's jumps to `chain` more ships near the first
 */
export type WeaponKind = 'bolt' | 'flak' | 'rail' | 'missile' | 'beam';

export interface WeaponDef {
  kind?: WeaponKind;
  /** Per round (per pellet, per missile), or per beam pulse. */
  damage: number;
  /** Seconds between shots (a beam's includes its pulse). */
  cooldown: number;
  /** Muzzle speed; a missile's top speed. Unused by beams. */
  speed: number;
  range: number;
  /** Max random aim error, radians (a flak cone's half-width). */
  spread: number;
  color: string;
  size: number;
  sound: Sfx;
  /** Playback rate of the sound (a heavier variant sounds lower). */
  pitch?: number;
  pellets?: number;
  pierce?: number;
  volley?: number;
  /** Missiles: turn rate (rad/s), acceleration, and splash radius. */
  turn?: number;
  accel?: number;
  splash?: number;
  /** Beams: pulse length (s), tracking rate (rad/s), and extra ships a prism's beam jumps to. */
  beam?: number;
  track?: number;
  chain?: number;
}

export type Rarity = 'common' | 'uncommon' | 'rare' | 'exotic';
export const RARITY: Record<Rarity, { label: string; color: string }> = {
  common: { label: 'Common', color: '#cfc6e0' },
  uncommon: { label: 'Uncommon', color: '#7fd36b' },
  rare: { label: 'Rare', color: '#5ea8ff' },
  exotic: { label: 'Exotic', color: '#ffb84d' },
};

/** The colour of a module's rarity. */
export const rarityColor = (type: ModuleType): string => RARITY[MODULES[type].rarity].color;

export type Category = 'frame' | 'drive' | 'weapon' | 'system' | 'station';
export const CATEGORY_LABEL: Record<Category, string> = {
  frame: 'Frame',
  drive: 'Power & drive',
  weapon: 'Weapons',
  system: 'Systems',
  station: 'Station',
};

export interface ModuleDef {
  type: ModuleType;
  name: string;
  desc: string;
  color: string;
  accent: string;
  rarity: Rarity;
  category: Category;
  hp: number;
  mass: number;
  /** Power drawn. Negative values generate power. */
  power: number;
  cost: Cost;
  thrust?: number;
  turn?: number;
  cargo?: number;
  shield?: number;
  shieldRegen?: number;
  weapon?: WeaponDef;
  mining?: { rate: number; range: number };
  /** Shoots down hostile missiles within `range`, one every `cooldown` seconds, each with `chance` to hit. */
  pointDefense?: { range: number; cooldown: number; chance: number };
  /** Built only on a station of your own (and needs no blueprint). Its `cargo` is storage there. */
  station?: boolean;
}

export const MODULES: Record<ModuleType, ModuleDef> = {
  core: {
    type: 'core',
    name: 'Command Core',
    desc: 'The heart of your ship: bridge, life support and a small reactor. Cannot be removed.',
    color: '#d9b44a',
    accent: '#fff1c0',
    rarity: 'common',
    category: 'frame',
    hp: 120,
    mass: 10,
    power: -12,
    cost: {},
    thrust: 18,
    turn: 22,
    cargo: 20,
  },
  hull: {
    type: 'hull',
    name: 'Hull Frame',
    desc: 'Cheap structure. Adds hit points and room to grow.',
    color: '#6f7984',
    accent: '#9aa5b1',
    rarity: 'common',
    category: 'frame',
    hp: 40,
    mass: 3,
    power: 0,
    cost: { scrap: 4 },
  },
  armor: {
    type: 'armor',
    name: 'Armor Plate',
    desc: 'Dense plating. Lots of hit points, lots of mass.',
    color: '#5b6470',
    accent: '#c7d0da',
    rarity: 'common',
    category: 'frame',
    hp: 110,
    mass: 7,
    power: 0,
    cost: { scrap: 6, ore: 10 },
  },
  thruster: {
    type: 'thruster',
    name: 'Thruster',
    desc: 'Pushes the ship forward and helps it turn. Speed depends on thrust versus mass.',
    color: '#3f6aa6',
    accent: '#9cc4ff',
    rarity: 'common',
    category: 'drive',
    hp: 30,
    mass: 3,
    power: 2,
    cost: { scrap: 10 },
    thrust: 55,
    turn: 10,
  },
  blaster: {
    type: 'blaster',
    name: 'Blaster',
    desc: 'Fast-firing energy turret. Aims at your cursor.',
    color: '#a8473a',
    accent: '#ff8a6b',
    rarity: 'common',
    category: 'weapon',
    hp: 30,
    mass: 3,
    power: 3,
    cost: { scrap: 10, ore: 6 },
    weapon: { damage: 8, cooldown: 0.28, speed: 900, range: 650, spread: 0.05, color: '#ff7a59', size: 3, sound: 'blaster' },
  },
  cannon: {
    type: 'cannon',
    name: 'Mass Cannon',
    desc: 'Slow, heavy slugs with long reach. Hits hard.',
    color: '#8a6a2a',
    accent: '#ffd166',
    rarity: 'common',
    category: 'weapon',
    hp: 45,
    mass: 6,
    power: 5,
    cost: { scrap: 18, ore: 16, crystal: 4 },
    weapon: { damage: 30, cooldown: 1.1, speed: 720, range: 860, spread: 0.02, color: '#ffd166', size: 5, sound: 'cannon' },
  },
  flak: {
    type: 'flak',
    name: 'Flak Gun',
    desc: 'A cone of shrapnel at close range. Shreds small, fast ships that dart inside your other guns.',
    color: '#7a5a3a',
    accent: '#ffb347',
    rarity: 'common',
    category: 'weapon',
    hp: 40,
    mass: 5,
    power: 4,
    cost: { scrap: 16, ore: 10 },
    weapon: { kind: 'flak', damage: 5, pellets: 7, cooldown: 0.95, speed: 760, range: 480, spread: 0.15, color: '#ffb347', size: 2, sound: 'flak' },
  },
  laser: {
    type: 'laser',
    name: 'Beam Laser',
    desc: 'Burns a half-second beam into whatever it touches, sweeping after your aim. Never misses a slow target.',
    color: '#7a2f45',
    accent: '#ff4f7a',
    rarity: 'uncommon',
    category: 'weapon',
    hp: 30,
    mass: 4,
    power: 5,
    cost: { scrap: 14, ore: 10, crystal: 6 },
    weapon: { kind: 'beam', damage: 30, beam: 0.45, track: 3, cooldown: 1.05, speed: 0, range: 560, spread: 0, color: '#ff4f7a', size: 3, sound: 'laser' },
  },
  missile: {
    type: 'missile',
    name: 'Missile Rack',
    desc: 'Two homing missiles a salvo, locked onto the enemy nearest your aim. Long reach, splash damage.',
    color: '#5d6650',
    accent: '#ffd08a',
    rarity: 'uncommon',
    category: 'weapon',
    hp: 35,
    mass: 5,
    power: 4,
    cost: { scrap: 16, ore: 14, crystal: 6 },
    weapon: {
      kind: 'missile', damage: 26, volley: 2, cooldown: 3, speed: 460, accel: 700, turn: 2.6, splash: 24, range: 1000, spread: 0.3,
      color: '#ffd08a', size: 3, sound: 'missile',
    },
  },
  railgun: {
    type: 'railgun',
    name: 'Railgun',
    desc: 'A slug too fast to dodge at any range. It punches through two more modules after the first.',
    color: '#3d4f66',
    accent: '#bfe8ff',
    rarity: 'uncommon',
    category: 'weapon',
    hp: 40,
    mass: 6,
    power: 7,
    cost: { scrap: 20, ore: 18, crystal: 10 },
    weapon: { kind: 'rail', damage: 48, pierce: 2, cooldown: 2.6, speed: 2600, range: 1150, spread: 0.008, color: '#bfe8ff', size: 3, sound: 'railgun' },
  },
  repeater: {
    type: 'repeater',
    name: 'Storm Repeater',
    desc: 'A rotary blaster that never stops talking. Wild at range, murderous up close. Hungry for power.',
    color: '#8a3a2a',
    accent: '#ff9a5e',
    rarity: 'rare',
    category: 'weapon',
    hp: 40,
    mass: 6,
    power: 8,
    cost: { scrap: 22, ore: 16, crystal: 10, voidglass: 1 },
    weapon: { damage: 7, cooldown: 0.1, speed: 1000, range: 620, spread: 0.09, color: '#ff9a5e', size: 2.6, sound: 'blaster', pitch: 1.25 },
  },
  lance: {
    type: 'lance',
    name: 'Lance',
    desc: 'A heavy beam laser with the reach of a cannon. Slow to swing round, terrible when it lands.',
    color: '#2f4a7a',
    accent: '#7ab8ff',
    rarity: 'rare',
    category: 'weapon',
    hp: 40,
    mass: 6,
    power: 9,
    cost: { scrap: 20, ore: 16, crystal: 14, voidglass: 2 },
    weapon: { kind: 'beam', damage: 38, beam: 0.55, track: 2.2, cooldown: 1.4, speed: 0, range: 720, spread: 0, color: '#7ab8ff', size: 4, sound: 'laser', pitch: 0.8 },
  },
  swarm: {
    type: 'swarm',
    name: 'Swarm Rack',
    desc: 'Five small, nimble missiles a salvo. Too many for point defense to stop them all.',
    color: '#5a5a40',
    accent: '#ffc27a',
    rarity: 'rare',
    category: 'weapon',
    hp: 40,
    mass: 6,
    power: 6,
    cost: { scrap: 22, ore: 18, crystal: 10, voidglass: 2 },
    weapon: {
      kind: 'missile', damage: 13, volley: 5, cooldown: 3.6, speed: 520, accel: 900, turn: 3.4, splash: 16, range: 950, spread: 0.6,
      color: '#ffc27a', size: 2.2, sound: 'missile', pitch: 1.2,
    },
  },
  gauss: {
    type: 'gauss',
    name: 'Gauss Driver',
    desc: 'A railgun from before the Drift. Goes through four modules, and the far side of most ships.',
    color: '#2e3f52',
    accent: '#e6f6ff',
    rarity: 'rare',
    category: 'weapon',
    hp: 45,
    mass: 7,
    power: 10,
    cost: { scrap: 24, ore: 20, crystal: 16, voidglass: 3 },
    weapon: { kind: 'rail', damage: 70, pierce: 4, cooldown: 2.4, speed: 3200, range: 1350, spread: 0.006, color: '#e6f6ff', size: 3.6, sound: 'railgun', pitch: 0.85 },
  },
  prism: {
    type: 'prism',
    name: 'Cartographer Prism',
    desc: 'Taken from a sentinel. Its beam splits on contact and jumps to two more ships nearby.',
    color: '#1f2a36',
    accent: '#8fe3ff',
    rarity: 'exotic',
    category: 'weapon',
    hp: 35,
    mass: 4,
    power: 8,
    cost: { scrap: 10, crystal: 16, voidglass: 4 },
    weapon: { kind: 'beam', damage: 34, beam: 0.5, track: 3.4, chain: 2, cooldown: 1.1, speed: 0, range: 640, spread: 0, color: '#8fe3ff', size: 3, sound: 'laser', pitch: 1.25 },
  },
  miner: {
    type: 'miner',
    name: 'Mining Laser',
    desc: 'Cuts ore from asteroids and scrap from wrecks. {mineHow}',
    color: '#2f7a5a',
    accent: '#7dffb2',
    rarity: 'common',
    category: 'system',
    hp: 25,
    mass: 3,
    power: 3,
    cost: { scrap: 8, ore: 2 },
    mining: { rate: 6, range: 320 },
  },
  cargo: {
    type: 'cargo',
    name: 'Cargo Hold',
    desc: 'Room for 40 more units of scrap, ore and crystal.',
    color: '#6b5a44',
    accent: '#b89b72',
    rarity: 'common',
    category: 'frame',
    hp: 35,
    mass: 4,
    power: 0,
    cost: { scrap: 6 },
    cargo: 40,
  },
  shield: {
    type: 'shield',
    name: 'Shield Emitter',
    desc: 'Projects a regenerating barrier that absorbs damage before your hull does.',
    color: '#2d5f86',
    accent: '#8fd8ff',
    rarity: 'common',
    category: 'system',
    hp: 30,
    mass: 4,
    power: 6,
    cost: { scrap: 14, ore: 10, crystal: 6 },
    shield: 60,
    shieldRegen: 8,
  },
  pointdef: {
    type: 'pointdef',
    name: 'Point Defense',
    desc: 'A twitchy little gatling that shoots down incoming missiles on its own.',
    color: '#4a5560',
    accent: '#ffe08a',
    rarity: 'uncommon',
    category: 'system',
    hp: 25,
    mass: 3,
    power: 3,
    cost: { scrap: 12, ore: 8, crystal: 4 },
    pointDefense: { range: 240, cooldown: 0.4, chance: 0.85 },
  },
  reactor: {
    type: 'reactor',
    name: 'Reactor',
    desc: 'Generates 14 power for hungry modules.',
    color: '#5a3d7a',
    accent: '#d39bff',
    rarity: 'common',
    category: 'drive',
    hp: 40,
    mass: 6,
    power: -14,
    cost: { scrap: 16, ore: 14, crystal: 3 },
  },
  // ------------------------------------------------------------------------------------ station modules
  hub: {
    type: 'hub',
    name: 'Station Hub',
    desc: 'The heart of a station: docking clamps, a reactor and a storage hold. Cannot be removed, and never quite dies.',
    color: '#c9a24a',
    accent: '#fff1c0',
    rarity: 'common',
    category: 'station',
    hp: 900,
    mass: 400,
    power: -24,
    cost: {},
    cargo: 300,
    station: true,
  },
  truss: {
    type: 'truss',
    name: 'Truss',
    desc: 'Open girder work. Cheap reach for spreading a station out.',
    color: '#5f6874',
    accent: '#9aa5b1',
    rarity: 'common',
    category: 'station',
    hp: 140,
    mass: 15,
    power: 0,
    cost: { scrap: 12 },
    station: true,
  },
  bulwark: {
    type: 'bulwark',
    name: 'Bulwark',
    desc: 'Slabs of rock-cut armour on a frame. Soaks up a raid.',
    color: '#4f5864',
    accent: '#c7d0da',
    rarity: 'common',
    category: 'station',
    hp: 480,
    mass: 60,
    power: 0,
    cost: { scrap: 20, ore: 30 },
    station: true,
  },
  silo: {
    type: 'silo',
    name: 'Storage Silo',
    desc: 'Holds 600 more units of scrap, ore and crystal. Deposit cargo when docked; builds here draw on it.',
    color: '#6b5a44',
    accent: '#b89b72',
    rarity: 'common',
    category: 'station',
    hp: 220,
    mass: 40,
    power: 0,
    cost: { scrap: 30, ore: 20 },
    cargo: 600,
    station: true,
  },
  solar: {
    type: 'solar',
    name: 'Solar Array',
    desc: 'Wide collector panels. 18 power, and fragile.',
    color: '#2b4a74',
    accent: '#8fc8ff',
    rarity: 'common',
    category: 'station',
    hp: 80,
    mass: 10,
    power: -18,
    cost: { scrap: 20, crystal: 6 },
    station: true,
  },
  refinery: {
    type: 'refinery',
    name: 'Refinery',
    desc: 'Smelts stored ore and crystal into ingots worth more than the raw stuff, and banks the credits for you.',
    color: '#7a4a2a',
    accent: '#ffb35a',
    rarity: 'common',
    category: 'station',
    hp: 240,
    mass: 50,
    power: 8,
    cost: { scrap: 60, ore: 40, crystal: 10 },
    station: true,
  },
  dronebay: {
    type: 'dronebay',
    name: 'Drone Bay',
    desc: 'Launches a mining drone that cuts ore from the rocks round the station and fills its storage.',
    color: '#3f5a4a',
    accent: '#7dffb2',
    rarity: 'common',
    category: 'station',
    hp: 180,
    mass: 35,
    power: 6,
    cost: { scrap: 50, ore: 30, crystal: 8 },
    station: true,
  },
  yard: {
    type: 'yard',
    name: 'Shipyard',
    desc: 'Gantries and a slipway. Builds your fleet, refits hulls to bigger classes, and lets you command two more ships.',
    color: '#5a5f3a',
    accent: '#ffe08a',
    rarity: 'common',
    category: 'station',
    hp: 320,
    mass: 80,
    power: 10,
    cost: { scrap: 120, ore: 80, crystal: 30 },
    station: true,
  },
  repairbay: {
    type: 'repairbay',
    name: 'Repair Bay',
    desc: 'Repairs docked ships free, and patches your ships near the station while they wait.',
    color: '#3a5a6a',
    accent: '#8fe3ff',
    rarity: 'common',
    category: 'station',
    hp: 220,
    mass: 40,
    power: 6,
    cost: { scrap: 60, ore: 40, crystal: 10 },
    station: true,
  },
  market: {
    type: 'market',
    name: 'Trading Post',
    desc: 'Wayfarer traders put in here: sell cargo and survey data at your own station, at 85% of the going rate.',
    color: '#6a4a6a',
    accent: '#ffd98a',
    rarity: 'common',
    category: 'station',
    hp: 200,
    mass: 40,
    power: 4,
    cost: { scrap: 40, ore: 30, crystal: 6 },
    station: true,
  },
};

/** Display order in the construction menu (grouped by category there). */
export const MODULE_ORDER: ModuleType[] = [
  'hull',
  'armor',
  'cargo',
  'thruster',
  'reactor',
  'blaster',
  'cannon',
  'flak',
  'laser',
  'missile',
  'railgun',
  'repeater',
  'lance',
  'swarm',
  'gauss',
  'prism',
  'miner',
  'shield',
  'pointdef',
];

/** What a station's construction menu offers: station modules, then the ship modules that work on a station. */
export const STATION_ORDER: ModuleType[] = [
  'truss',
  'bulwark',
  'silo',
  'solar',
  'refinery',
  'dronebay',
  'repairbay',
  'yard',
  'market',
  'hull',
  'armor',
  'reactor',
  'blaster',
  'cannon',
  'flak',
  'laser',
  'missile',
  'railgun',
  'repeater',
  'lance',
  'swarm',
  'gauss',
  'prism',
  'shield',
  'pointdef',
];

export const isWeapon = (type: ModuleType): boolean => !!MODULES[type].weapon;

/** Damage a second from a weapon if every round lands (each pellet of a flak burst, each missile of a salvo). */
export const weaponDps = (w: WeaponDef): number => (w.damage * (w.pellets ?? 1) * (w.volley ?? 1)) / w.cooldown;

// ---------------------------------------------------------------------------------------------- refits

/** A module's refit level: Mk I as built, Mk II and Mk III after a station refit. */
export type Mk = 1 | 2 | 3;
export const MAX_MK: Mk = 3;
const MK_NAME = ['', '', ' Mk II', ' Mk III'];

/** What a refit improves, per level (index 1 to 3). Power draw stays the same, so refits are efficient. */
const MK_SCALE = {
  hp: [0, 1, 1.35, 1.75],
  damage: [0, 1, 1.25, 1.55],
  thrust: [0, 1, 1.2, 1.4],
  shield: [0, 1, 1.3, 1.65],
  cargo: [0, 1, 1.25, 1.5],
  powerGen: [0, 1, 1.2, 1.4],
  mining: [0, 1, 1.3, 1.6],
  /** Point defense: time between shots. */
  pdCooldown: [0, 1, 0.8, 0.65],
};

const defCache = new Map<string, ModuleDef>();

/** A module's stats at a refit level. */
export function moduleDef(type: ModuleType, mk: Mk = 1): ModuleDef {
  const base = MODULES[type];
  if (mk === 1) return base;
  const key = `${type}${mk}`;
  const hit = defCache.get(key);
  if (hit) return hit;
  const k = (row: keyof typeof MK_SCALE, v: number | undefined) => (v === undefined ? undefined : v * MK_SCALE[row][mk]);
  const d: ModuleDef = {
    ...base,
    name: base.name + MK_NAME[mk],
    hp: Math.round(base.hp * MK_SCALE.hp[mk]),
    power: base.power < 0 ? Math.round(base.power * MK_SCALE.powerGen[mk]) : base.power,
    thrust: k('thrust', base.thrust),
    turn: k('thrust', base.turn),
    cargo: base.cargo === undefined ? undefined : Math.round(base.cargo * MK_SCALE.cargo[mk]),
    shield: k('shield', base.shield),
    shieldRegen: k('shield', base.shieldRegen),
    weapon: base.weapon && { ...base.weapon, damage: base.weapon.damage * MK_SCALE.damage[mk] },
    mining: base.mining && { ...base.mining, rate: base.mining.rate * MK_SCALE.mining[mk] },
    pointDefense: base.pointDefense && { ...base.pointDefense, cooldown: base.pointDefense.cooldown * MK_SCALE.pdCooldown[mk] },
  };
  defCache.set(key, d);
  return d;
}

/** The stats of a fitted module, at its refit level. */
export const defOf = (c: { type: ModuleType; mk?: Mk }): ModuleDef => moduleDef(c.type, c.mk ?? 1);

/** What a module's materials fetch at market, in credits (the core, never sold, counts as 90). */
export function moduleValue(type: ModuleType): number {
  if (type === 'core') return 90;
  if (type === 'hub') return 600;
  return Object.entries(MODULES[type].cost).reduce((n, [r, k]) => n + RESOURCE_INFO[r as Resource].price * (k ?? 0), 0);
}

/** A station refit to `to` (from the level below), paid in crystal and void glass. */
export function refitCost(type: ModuleType, to: Mk): Cost {
  const v = Math.max(30, moduleValue(type));
  return to === 2
    ? { crystal: Math.ceil(v / 14) + 2, voidglass: 1 + Math.floor(v / 80) }
    : { crystal: Math.ceil(v / 7) + 4, voidglass: 3 + Math.floor(v / 40) };
}

/** The materials that went into a fitted module: its build cost plus every refit it's had. */
export function fittedCost(c: { type: ModuleType; mk?: Mk }): Cost {
  const out: Cost = { ...MODULES[c.type].cost };
  for (let m = 2; m <= (c.mk ?? 1); m++) {
    for (const [r, n] of Object.entries(refitCost(c.type, m as Mk))) out[r as Resource] = (out[r as Resource] ?? 0) + (n ?? 0);
  }
  return out;
}

/** What a fitted module is worth, refits included (a station rebuilds a shot-off module for this). */
export function fittedValue(c: { type: ModuleType; mk?: Mk }): number {
  let v = moduleValue(c.type);
  for (let m = 2; m <= (c.mk ?? 1); m++) {
    v += Object.entries(refitCost(c.type, m as Mk)).reduce((n, [r, k]) => n + RESOURCE_INFO[r as Resource].price * (k ?? 0), 0);
  }
  return v;
}

// ---------------------------------------------------------------------------------------------- core gun

/**
 * MOTH's last resort: once every gun the player fitted has been shot off, the core's debris cutter fires
 * instead. A pea-shooter, but a disarmed ship is never helpless. The player's ship only.
 */
export const CORE_GUN: WeaponDef = { damage: 5, cooldown: 0.5, speed: 900, range: 560, spread: 0.06, color: '#8fe3ff', size: 2.5, sound: 'blaster', pitch: 1.35 };

/** True if the player's design has a gun but none is still attached: the core gun takes over. */
export function coreGunActive(ship: Ship): boolean {
  return ship.isPlayer && !ship.modules.some((m) => isWeapon(m.type)) && ship.design.some((c) => isWeapon(c.type));
}

export const STARTING_UNLOCKS: ModuleType[] = ['hull', 'thruster', 'miner', 'cargo'];
