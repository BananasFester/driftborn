import { SAVE_KEY } from './constants';
import type { Vec } from '../core/vec';
import type { QuestState } from '../story/quests';
import { MODULES } from './modules';
import type { ModuleCell } from './ship';
import type { ExploreSave } from './explore';
import type { Livery } from '../render/livery';
import type { BaseSave } from './base';
import type { FleetSave } from './fleet';
import type { HullClass } from './hulls';
import type { FactionId, ModuleType, Resource } from './types';

export const SAVE_VERSION = 3;

export interface SaveData {
  v: typeof SAVE_VERSION;
  savedAt: number;
  /** The ship as designed, shot-off modules included. */
  design: ModuleCell[];
  /**
   * Each module's hit points, `off` if it's knocked out. Older saves dropped modules that had been shot off
   * (they broke off then): those come back offline.
   */
  modules: { x: number; y: number; hp: number; off?: boolean }[];
  pos: Vec;
  cargo: Record<Resource, number>;
  unlocked: ModuleType[];
  rep: Record<FactionId, number>;
  quests: QuestState[];
  flags: Record<string, number | boolean>;
  lastStation: string | null;
  knownPois: string[];
  /** What's been found out in the Deep (v3). */
  explore: ExploreSave;
  /** The ship's name and paint job (added within v3: older saves have neither). */
  shipName?: string;
  livery?: Partial<Livery>;
  /** The player's hull class, stations and fleet (added within v3: older saves have none). */
  hullClass?: HullClass;
  bases?: BaseSave[];
  fleet?: FleetSave;
}

/**
 * Upgrades from each older save version to the next. A breaking change to SaveData bumps SAVE_VERSION and adds
 * a step here, so players keep their progress instead of losing the save.
 */
// Old saves are untyped JSON.
type Raw = Record<string, any>;
const MIGRATIONS: Record<number, (d: Raw) => Raw> = {
  // v1 had one hull pool for the whole ship: share it out across the modules.
  1: ({ modules, hull, ...rest }) => {
    const cells = modules as ModuleCell[];
    const max = cells.reduce((n, c) => n + (MODULES[c.type]?.hp ?? 0), 0);
    const frac = max > 0 ? Math.min(1, Math.max(0, hull / max)) : 1;
    return {
      ...rest,
      v: 2,
      design: cells,
      modules: cells.map((c) => ({ x: c.x, y: c.y, hp: Math.max(1, (MODULES[c.type]?.hp ?? 1) * frac) })),
    };
  },
  // v2 knew only the Drift: nothing explored yet, and no void glass in the hold.
  2: (d) => ({
    ...d,
    v: 3,
    cargo: { voidglass: 0, ...d.cargo },
    explore: { charted: [], sites: {}, logs: [], rumored: [], regions: [], survey: 0 },
  }),
};

/** Bring a parsed save up to the current version, or null if it can't be. */
export function migrate(data: Raw): SaveData | null {
  let d = data;
  while (typeof d?.v === 'number' && d.v < SAVE_VERSION) {
    const step = MIGRATIONS[d.v];
    if (!step) return null;
    d = step(d);
  }
  return d?.v === SAVE_VERSION ? (d as SaveData) : null;
}

export function writeSave(data: SaveData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch (err) {
    console.warn('Save failed', err);
  }
}

export function readSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    return migrate(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function hasSave(): boolean {
  return readSave() !== null;
}
