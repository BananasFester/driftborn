import { SAVE_KEY } from './constants';
import type { Vec } from '../core/vec';
import type { QuestState } from '../story/quests';
import type { ModuleCell } from './ship';
import type { FactionId, ModuleType, Resource } from './types';

export interface SaveData {
  v: 1;
  savedAt: number;
  modules: ModuleCell[];
  hull: number;
  pos: Vec;
  cargo: Record<Resource, number>;
  unlocked: ModuleType[];
  rep: Record<FactionId, number>;
  quests: QuestState[];
  flags: Record<string, number | boolean>;
  lastStation: string | null;
  knownPois: string[];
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
    const data = JSON.parse(raw) as SaveData;
    return data.v === 1 ? data : null;
  } catch {
    return null;
  }
}

export function hasSave(): boolean {
  return readSave() !== null;
}
