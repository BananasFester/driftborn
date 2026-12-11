import type { CargoResource, FactionId, ModuleType } from './types';

/** Gameplay events. Quests (and later: achievements, audio, stats) subscribe to these. */
export type GameEvent =
  | { type: 'killed'; faction: FactionId; byPlayer: boolean; shipName: string }
  | { type: 'collected'; resource: CargoResource; amount: number }
  | { type: 'built'; module: ModuleType }
  | { type: 'removed'; module: ModuleType }
  | { type: 'docked'; station: string }
  | { type: 'reached'; poi: string }
  | { type: 'repChanged'; faction: FactionId; value: number };

export class EventBus {
  private handlers: ((e: GameEvent) => void)[] = [];

  on(h: (e: GameEvent) => void): () => void {
    this.handlers.push(h);
    return () => {
      this.handlers = this.handlers.filter((x) => x !== h);
    };
  }

  emit(e: GameEvent): void {
    for (const h of [...this.handlers]) h(e);
  }
}
