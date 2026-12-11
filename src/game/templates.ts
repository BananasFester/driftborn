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
} satisfies Record<string, { name: string; layout: Layout }>;

export type TemplateId = keyof typeof TEMPLATES;
