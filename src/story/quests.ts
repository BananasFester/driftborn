import { audio } from '../audio/audio';
import { clamp } from '../core/vec';
import { FACTIONS } from '../game/factions';
import { MODULES } from '../game/modules';
import type { GameEvent } from '../game/events';
import type { Game } from '../game/game';
import { CargoResource, Cost, FactionId, ModuleType, RESOURCE_INFO, Resource } from '../game/types';

export type Objective =
  | { kind: 'collect'; resource: CargoResource; amount: number; label?: string }
  | { kind: 'kill'; faction: FactionId; amount: number; label?: string; poi?: string }
  | { kind: 'build'; module: ModuleType; amount: number; label?: string }
  | { kind: 'dock'; station: string; label?: string }
  | { kind: 'reach'; poi: string; label?: string }
  | { kind: 'reputation'; faction: FactionId; amount: number; label?: string };

export interface DialogueLine {
  speaker: string;
  text: string;
}

export interface QuestRewards {
  resources?: Cost;
  unlock?: ModuleType[];
  rep?: Partial<Record<FactionId, number>>;
}

export interface QuestDef {
  id: string;
  title: string;
  /** Main story or optional side content. */
  arc: 'main' | 'side';
  giver: string;
  summary: string;
  objectives: Objective[];
  intro?: DialogueLine[];
  outro?: DialogueLine[];
  rewards?: QuestRewards;
  /** Quest ids to start once this one completes. */
  next?: string[];
  /** Runs when the quest begins AND when a save with this quest active is loaded. Spawn quest targets here. */
  setup?: (game: Game, state: QuestState) => void;
  onComplete?: (game: Game) => void;
}

export interface QuestState {
  id: string;
  progress: number[];
  status: 'active' | 'complete';
}

const goal = (o: Objective): number => (o.kind === 'dock' || o.kind === 'reach' ? 1 : o.amount);

export class QuestManager {
  private defs = new Map<string, QuestDef>();
  states = new Map<string, QuestState>();
  private game: Game;

  constructor(game: Game, defs: QuestDef[]) {
    this.game = game;
    for (const d of defs) this.defs.set(d.id, d);
  }

  def(id: string): QuestDef | undefined {
    return this.defs.get(id);
  }

  reset(): void {
    this.states.clear();
  }

  isComplete(id: string): boolean {
    return this.states.get(id)?.status === 'complete';
  }

  isActive(id: string): boolean {
    return this.states.get(id)?.status === 'active';
  }

  /** Active quests, main story first. */
  active(): { def: QuestDef; state: QuestState }[] {
    const out: { def: QuestDef; state: QuestState }[] = [];
    for (const state of this.states.values()) {
      const def = this.defs.get(state.id);
      if (def && state.status === 'active') out.push({ def, state });
    }
    return out.sort((a, b) => (a.def.arc === b.def.arc ? 0 : a.def.arc === 'main' ? -1 : 1));
  }

  completed(): QuestDef[] {
    return [...this.states.values()].filter((s) => s.status === 'complete').map((s) => this.defs.get(s.id)!).filter(Boolean);
  }

  start(id: string): void {
    const def = this.defs.get(id);
    if (!def || this.states.has(id)) return;
    const state: QuestState = { id, progress: def.objectives.map(() => 0), status: 'active' };
    this.states.set(id, state);
    this.reveal(def);
    const begin = () => {
      audio.sfx('quest_start');
      this.game.msg(`${def.arc === 'main' ? 'Story' : 'Side'} quest: ${def.title}`, '#ffd65a');
      def.setup?.(this.game, state);
      this.refresh(state);
    };
    if (def.intro?.length) this.game.ui.dialogue.show(def.intro, begin);
    else begin();
  }

  objectiveDone(def: QuestDef, state: QuestState, i: number): boolean {
    return state.progress[i] >= goal(def.objectives[i]);
  }

  objectiveText(def: QuestDef, state: QuestState, i: number): string {
    const o = def.objectives[i];
    const p = state.progress[i];
    if (o.label) return o.kind === 'dock' || o.kind === 'reach' ? o.label : `${o.label} ${p}/${goal(o)}`;
    switch (o.kind) {
      case 'collect':
        return `Collect ${RESOURCE_INFO[o.resource].name.toLowerCase()} ${p}/${o.amount}`;
      case 'kill':
        return `Destroy ${FACTIONS[o.faction].name} ships ${p}/${o.amount}`;
      case 'build':
        return `Fit ${MODULES[o.module].name}${o.amount > 1 ? 's' : ''} ${p}/${o.amount}`;
      case 'dock':
        return `Dock at ${this.game.station(o.station)?.name ?? o.station}`;
      case 'reach':
        return `Travel to ${this.game.poi(o.poi)?.name ?? o.poi}`;
      case 'reputation':
        return `${FACTIONS[o.faction].name} standing ${p}/${o.amount}`;
    }
  }

  handle(e: GameEvent): void {
    const snapshot = [...this.states.values()].filter((s) => s.status === 'active');
    for (const state of snapshot) {
      const def = this.defs.get(state.id);
      if (!def) continue;
      let changed = false;
      def.objectives.forEach((o, i) => {
        if (state.progress[i] >= goal(o)) return;
        if (o.kind === 'collect' && e.type === 'collected' && e.resource === o.resource) {
          state.progress[i] = Math.min(o.amount, state.progress[i] + e.amount);
          changed = true;
        } else if (o.kind === 'kill' && e.type === 'killed' && e.byPlayer && e.faction === o.faction) {
          state.progress[i]++;
          changed = true;
        } else if (o.kind === 'dock' && e.type === 'docked' && e.station === o.station) {
          state.progress[i] = 1;
          changed = true;
        } else if (o.kind === 'reach' && e.type === 'reached' && e.poi === o.poi) {
          state.progress[i] = 1;
          changed = true;
        }
      });
      if (e.type === 'built' || e.type === 'removed' || e.type === 'repChanged') this.refresh(state);
      else if (changed) this.check(state);
    }
  }

  /** Recompute objectives that track current state rather than events. */
  private refresh(state: QuestState): void {
    const def = this.defs.get(state.id);
    if (!def || state.status !== 'active') return;
    def.objectives.forEach((o, i) => {
      if (o.kind === 'build') state.progress[i] = Math.min(o.amount, this.game.player.count(o.module));
      if (o.kind === 'reputation') state.progress[i] = clamp(this.game.rep.get(o.faction), 0, o.amount);
    });
    this.check(state);
  }

  private check(state: QuestState): void {
    const def = this.defs.get(state.id);
    if (!def || state.status !== 'active') return;
    if (def.objectives.every((o, i) => state.progress[i] >= goal(o))) this.complete(state, def);
  }

  private complete(state: QuestState, def: QuestDef): void {
    state.status = 'complete';
    const g = this.game;
    audio.sfx('quest_done');
    g.msg(`Quest complete: ${def.title}`, '#9be37a');
    const r = def.rewards;
    if (r?.resources) {
      for (const [res, n] of Object.entries(r.resources)) {
        g.cargo[res as Resource] += n ?? 0;
        g.msg(`+${n} ${RESOURCE_INFO[res as Resource].name.toLowerCase()}`, RESOURCE_INFO[res as Resource].color);
      }
    }
    r?.unlock?.forEach((m) => g.unlock(m));
    if (r?.rep) for (const [f, n] of Object.entries(r.rep)) g.rep.change(f as FactionId, n ?? 0);
    def.onComplete?.(g);
    const proceed = () => {
      def.next?.forEach((id) => this.start(id));
      g.save();
    };
    if (def.outro?.length) g.ui.dialogue.show(def.outro, proceed);
    else proceed();
  }

  /** Make the places a quest points at visible on the map. */
  private reveal(def: QuestDef): void {
    for (const o of def.objectives) {
      const poiId = o.kind === 'reach' ? o.poi : o.kind === 'kill' ? o.poi : undefined;
      const poi = poiId ? this.game.poi(poiId) : undefined;
      if (poi) poi.known = true;
    }
  }

  /** Where the HUD arrow should point for the current main objective, if anywhere. */
  waypoint(): { x: number; y: number; label: string } | null {
    for (const { def, state } of this.active()) {
      for (let i = 0; i < def.objectives.length; i++) {
        if (this.objectiveDone(def, state, i)) continue;
        const o = def.objectives[i];
        if (o.kind === 'dock') {
          const st = this.game.station(o.station);
          if (st) return { ...st.pos, label: st.name };
        }
        if (o.kind === 'reach' || (o.kind === 'kill' && o.poi)) {
          const poi = this.game.poi(o.poi!);
          if (poi) return { ...poi.pos, label: poi.name };
        }
      }
    }
    return null;
  }

  serialize(): QuestState[] {
    return [...this.states.values()].map((s) => ({ ...s, progress: [...s.progress] }));
  }

  load(states: QuestState[]): void {
    this.states.clear();
    for (const s of states) {
      if (!this.defs.has(s.id)) continue;
      this.states.set(s.id, { ...s, progress: [...s.progress] });
    }
    for (const s of this.states.values()) {
      const def = this.defs.get(s.id)!;
      this.reveal(def);
      if (s.status === 'active') {
        def.setup?.(this.game, s);
        this.refresh(s);
      }
    }
  }
}
