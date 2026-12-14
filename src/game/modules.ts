import type { Ship } from './ship';
import type { Cost, ModuleType } from './types';

export interface WeaponDef {
  damage: number;
  /** Seconds between shots. */
  cooldown: number;
  speed: number;
  range: number;
  /** Max random aim error, radians. */
  spread: number;
  color: string;
  size: number;
}

export interface ModuleDef {
  type: ModuleType;
  name: string;
  desc: string;
  color: string;
  accent: string;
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
}

export const MODULES: Record<ModuleType, ModuleDef> = {
  core: {
    type: 'core',
    name: 'Command Core',
    desc: 'The heart of your ship: bridge, life support and a small reactor. Cannot be removed.',
    color: '#d9b44a',
    accent: '#fff1c0',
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
    hp: 30,
    mass: 3,
    power: 3,
    cost: { scrap: 10, ore: 6 },
    weapon: { damage: 8, cooldown: 0.28, speed: 900, range: 650, spread: 0.05, color: '#ff7a59', size: 3 },
  },
  cannon: {
    type: 'cannon',
    name: 'Mass Cannon',
    desc: 'Slow, heavy slugs with long reach. Hits hard.',
    color: '#8a6a2a',
    accent: '#ffd166',
    hp: 45,
    mass: 6,
    power: 5,
    cost: { scrap: 18, ore: 16, crystal: 4 },
    weapon: { damage: 30, cooldown: 1.1, speed: 720, range: 860, spread: 0.02, color: '#ffd166', size: 5 },
  },
  miner: {
    type: 'miner',
    name: 'Mining Laser',
    desc: 'Cuts ore from asteroids and scrap from wrecks. {mineHow}',
    color: '#2f7a5a',
    accent: '#7dffb2',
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
    hp: 30,
    mass: 4,
    power: 6,
    cost: { scrap: 14, ore: 10, crystal: 6 },
    shield: 60,
    shieldRegen: 8,
  },
  reactor: {
    type: 'reactor',
    name: 'Reactor',
    desc: 'Generates 14 power for hungry modules.',
    color: '#5a3d7a',
    accent: '#d39bff',
    hp: 40,
    mass: 6,
    power: -14,
    cost: { scrap: 16, ore: 14, crystal: 3 },
  },
};

/** Display order in the construction menu. */
export const MODULE_ORDER: ModuleType[] = [
  'hull',
  'armor',
  'thruster',
  'cargo',
  'miner',
  'blaster',
  'cannon',
  'shield',
  'reactor',
];

/**
 * MOTH's last resort: once every gun the player fitted has been shot off, the core's debris cutter fires
 * instead. A pea-shooter, but a disarmed ship is never helpless. The player's ship only.
 */
export const CORE_GUN: WeaponDef = { damage: 5, cooldown: 0.5, speed: 900, range: 560, spread: 0.06, color: '#8fe3ff', size: 2.5 };

/** True if the player's design has a gun but none is still attached: the core gun takes over. */
export function coreGunActive(ship: Ship): boolean {
  return ship.isPlayer && !ship.modules.some((m) => MODULES[m.type].weapon) && ship.design.some((c) => MODULES[c.type].weapon);
}

export const STARTING_UNLOCKS: ModuleType[] = ['hull', 'thruster', 'miner', 'cargo'];
