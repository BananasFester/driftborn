import type { ModuleType } from './types';

/** Ship layouts as [x, y, module]. +x is the bow (forward); the core sits at 0,0. */
export type Layout = [number, number, ModuleType][];

export const TEMPLATES = {
  player_start: {
    name: 'Lantern',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'miner'],
      [-1, 0, 'cargo'],
      [0, -1, 'hull'],
      [0, 1, 'hull'],
    ],
  },
  reaver_scout: {
    name: 'Reaver Scout',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'blaster'],
      [-1, 0, 'thruster'],
      [0, -1, 'hull'],
      [0, 1, 'hull'],
    ],
  },
  reaver_raider: {
    name: 'Reaver Raider',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [1, -1, 'blaster'],
      [1, 1, 'blaster'],
      [-1, 0, 'thruster'],
      [-1, -1, 'thruster'],
      [-1, 1, 'thruster'],
      [0, -1, 'hull'],
      [0, 1, 'hull'],
    ],
  },
  reaver_brute: {
    name: 'Reaver Brute',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [2, 0, 'cannon'],
      [1, -1, 'blaster'],
      [1, 1, 'blaster'],
      [0, -1, 'shield'],
      [0, 1, 'armor'],
      [-1, 0, 'reactor'],
      [-2, 0, 'thruster'],
      [-1, -1, 'thruster'],
      [-1, 1, 'thruster'],
      [0, -2, 'hull'],
      [0, 2, 'hull'],
    ],
  },
  guild_miner: {
    name: 'Guild Miner',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'miner'],
      [1, 1, 'blaster'],
      [-1, 0, 'cargo'],
      [-2, 0, 'thruster'],
      [0, -1, 'cargo'],
      [0, 1, 'hull'],
    ],
  },
  guild_guard: {
    name: 'Guild Warden',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [1, -1, 'blaster'],
      [1, 1, 'blaster'],
      [0, -1, 'shield'],
      [0, 1, 'hull'],
      [-1, 0, 'thruster'],
      [-1, 1, 'thruster'],
    ],
  },
  rust_husk: {
    name: 'Husk',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'blaster'],
      [0, -1, 'hull'],
      [1, -1, 'hull'],
      [0, 1, 'armor'],
      [-1, 0, 'thruster'],
      [-1, 1, 'hull'],
    ],
  },
  rust_hulk: {
    name: 'Hollow Hulk',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [2, 0, 'cannon'],
      [1, -1, 'blaster'],
      [1, 1, 'blaster'],
      [0, -1, 'armor'],
      [0, 1, 'armor'],
      [-1, 0, 'hull'],
      [-1, -1, 'thruster'],
      [-1, 1, 'thruster'],
      [-2, 0, 'thruster'],
      [0, -2, 'hull'],
      [0, 2, 'hull'],
    ],
  },

  // ---------------------------------------------------------------- the Deep's Reavers (tier II and out)
  /** Two beam lasers: hard to dodge at mid range. */
  reaver_lancer: {
    name: 'Reaver Lancer',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [1, -1, 'laser'],
      [1, 1, 'laser'],
      [-1, 0, 'reactor'],
      [-2, 0, 'thruster'],
      [-1, -1, 'thruster'],
      [-1, 1, 'thruster'],
      [0, -1, 'hull'],
      [0, 1, 'hull'],
    ],
  },
  /** A missile boat: hangs back at long range and lobs salvos. A blaster for anything that gets close. */
  reaver_stinger: {
    name: 'Reaver Stinger',
    stance: 'long',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'blaster'],
      [0, -1, 'missile'],
      [0, 1, 'missile'],
      [-1, 0, 'reactor'],
      [-1, -1, 'thruster'],
      [-1, 1, 'thruster'],
    ],
  },
  /** A brawler: shields up, flak guns, straight in. */
  reaver_marauder: {
    name: 'Reaver Marauder',
    stance: 'close',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [2, 0, 'flak'],
      [1, -1, 'flak'],
      [1, 1, 'blaster'],
      [0, -1, 'shield'],
      [0, 1, 'armor'],
      [-1, 0, 'reactor'],
      [-2, 0, 'thruster'],
      [-1, -1, 'thruster'],
      [-1, 1, 'thruster'],
      [0, -2, 'armor'],
      [0, 2, 'hull'],
    ],
  },
  /** A clan chief's flagship, deep out (tiers V and VI): a bit of everything, and point defense. */
  reaver_warlord: {
    name: 'Reaver Warlord',
    elite: true,
    stance: 'mid',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [2, 0, 'railgun'],
      [1, -1, 'laser'],
      [1, 1, 'laser'],
      [2, -1, 'hull'],
      [2, 1, 'hull'],
      [2, -2, 'pointdef'],
      [2, 2, 'pointdef'],
      [0, -1, 'shield'],
      [0, 1, 'shield'],
      [0, -2, 'missile'],
      [0, 2, 'missile'],
      [1, -2, 'armor'],
      [1, 2, 'armor'],
      [-1, 0, 'reactor'],
      [-1, -1, 'reactor'],
      [-1, 1, 'reactor'],
      [-2, 0, 'thruster'],
      [-2, -1, 'thruster'],
      [-2, 1, 'thruster'],
      [-1, -2, 'thruster'],
      [-1, 2, 'thruster'],
    ],
  },

  // ---------------------------------------------------------------- the Deep's Rust
  /** A husk grown round a flak gun: it closes in and sprays. */
  rust_spitter: {
    name: 'Spitter',
    stance: 'close',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'flak'],
      [1, -1, 'hull'],
      [1, 1, 'hull'],
      [0, -1, 'armor'],
      [0, 1, 'hull'],
      [-1, 0, 'thruster'],
      [-1, -1, 'thruster'],
    ],
  },
  /** A brood ship: its holds are full of mites, and it lets them out. */
  rust_carrier: {
    name: 'Brood Hulk',
    stance: 'long',
    brood: true,
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [2, 0, 'blaster'],
      [1, -1, 'armor'],
      [1, 1, 'armor'],
      [0, -1, 'cargo'],
      [0, 1, 'cargo'],
      [0, -2, 'hull'],
      [0, 2, 'hull'],
      [-1, 0, 'reactor'],
      [-1, -1, 'cargo'],
      [-1, 1, 'cargo'],
      [-2, 0, 'thruster'],
      [-2, -1, 'thruster'],
      [-2, 1, 'thruster'],
    ],
  },
  /** What a brood hulk lets out: a scrap of hull, a gun and an engine. */
  rust_mite: {
    name: 'Mite',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'blaster'],
      [-1, 0, 'thruster'],
    ],
  },
  /** Something the Rust built out of a dozen ships at the edge of the map (tier VI). It broods too. */
  rust_colossus: {
    name: 'Rust Colossus',
    elite: true,
    stance: 'mid',
    brood: true,
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [2, 0, 'cannon'],
      [1, -1, 'flak'],
      [1, 1, 'flak'],
      [2, -1, 'armor'],
      [2, 1, 'armor'],
      [0, -1, 'armor'],
      [0, 1, 'armor'],
      [0, -2, 'laser'],
      [0, 2, 'laser'],
      [1, -2, 'hull'],
      [1, 2, 'hull'],
      [-1, 0, 'reactor'],
      [-1, -1, 'reactor'],
      [-1, 1, 'armor'],
      [-1, -2, 'cargo'],
      [-1, 2, 'cargo'],
      [-2, 0, 'thruster'],
      [-2, -1, 'thruster'],
      [-2, 1, 'thruster'],
      [-2, -2, 'thruster'],
      [-2, 2, 'thruster'],
    ],
  },

  // ---------------------------------------------------------------- Cartographer sentinels (tier IV and out)
  /** A fast picket with a beam laser. */
  sentinel_wisp: {
    name: 'Wisp',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'laser'],
      [-1, 0, 'thruster'],
      [0, -1, 'thruster'],
      [0, 1, 'thruster'],
    ],
  },
  /** The beacons' guard: a lance, shields, and point defense against missiles. */
  sentinel_keeper: {
    name: 'Keeper',
    stance: 'long',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'lance'],
      [1, -1, 'shield'],
      [1, 1, 'shield'],
      [0, -1, 'armor'],
      [0, 1, 'armor'],
      [0, -2, 'pointdef'],
      [-1, 0, 'reactor'],
      [-1, -1, 'thruster'],
      [-1, 1, 'thruster'],
      [-2, 0, 'thruster'],
    ],
  },
  /** What guards the deepest beacons: two prisms and a gauss driver. */
  sentinel_arbiter: {
    name: 'Arbiter',
    elite: true,
    stance: 'mid',
    layout: [
      [0, 0, 'core'],
      [1, 0, 'armor'],
      [2, 0, 'gauss'],
      [1, -1, 'prism'],
      [1, 1, 'prism'],
      [1, -2, 'armor'],
      [1, 2, 'armor'],
      [0, -1, 'shield'],
      [0, 1, 'armor'],
      [0, -2, 'pointdef'],
      [0, 2, 'pointdef'],
      [-1, 0, 'reactor'],
      [-1, -1, 'reactor'],
      [-1, 1, 'reactor'],
      [-2, 0, 'thruster'],
      [-2, -1, 'thruster'],
      [-2, 1, 'thruster'],
    ],
  },
} satisfies Record<string, TemplateDef>;

/** A ship design. `elite`: a flagship (rarer, and it carries a rare blueprint); `brood`: it launches mites. */
export interface TemplateDef {
  name: string;
  layout: Layout;
  stance?: Stance;
  elite?: boolean;
  brood?: boolean;
}

/**
 * Where a design likes to fight from. close: inside its shortest gun's reach; long: at the edge of its longest;
 * mid: where the guns doing most of its damage reach. Without one, a ship keeps to about 2/3 of its longest
 * gun's reach (a third, for the Rust).
 */
export type Stance = 'close' | 'mid' | 'long';

export type TemplateId = keyof typeof TEMPLATES;

/** The fields every template may have (the table's literal types don't all carry the optional ones). */
export const template = (id: TemplateId): TemplateDef => TEMPLATES[id];
