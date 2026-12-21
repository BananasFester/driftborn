import type { Cost } from './types';

/**
 * Hull classes: how far a ship's frame can be built out from its core. Every ship starts a corvette (the 11x11
 * build grid); a shipyard of your own refits a hull up to a frigate or a destroyer, and builds fleet ships of any
 * class you can afford. A bigger frame is only room: mass, power and cost still decide what fits in it.
 */
export type HullClass = 0 | 1 | 2;

export interface HullInfo {
  name: string;
  /** Build grid reach from the core, in cells (5 = 11x11). */
  limit: number;
  /** A refit to this class, or a new hull of it at a shipyard. */
  cost: Cost;
  blurb: string;
}

export const HULLS: Record<HullClass, HullInfo> = {
  0: {
    name: 'Corvette',
    limit: 5,
    cost: { scrap: 40, ore: 30, credits: 300 },
    blurb: 'An 11×11 frame. Quick, light, and where everyone starts.',
  },
  1: {
    name: 'Frigate',
    limit: 7,
    cost: { scrap: 250, ore: 180, crystal: 50, credits: 2000 },
    blurb: 'A 15×15 frame: room for a real battery of guns, a shield wall and the reactors to run them.',
  },
  2: {
    name: 'Destroyer',
    limit: 10,
    cost: { scrap: 600, ore: 450, crystal: 120, voidglass: 15, credits: 6000 },
    blurb: 'A 21×21 frame. A capital ship in all but name: slow to turn, and nothing out there wants to meet it.',
  },
};

export const MAX_HULL: HullClass = 2;

/** A station's build grid reach (17x17). */
export const STATION_LIMIT = 8;
