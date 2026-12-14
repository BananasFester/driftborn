import { clamp } from '../core/vec';
import type { FactionId } from './types';

export interface FactionInfo {
  name: string;
  short: string;
  color: string;
  desc: string;
}

export const FACTIONS: Record<FactionId, FactionInfo> = {
  player: { name: 'You', short: 'You', color: '#5ee0ff', desc: '' },
  guild: {
    name: 'Miners Guild',
    short: 'Guild',
    color: '#ffb347',
    desc: 'Hard-bitten rock-cutters who keep the sector fed with metal. Fair, stubborn, and short on friends.',
  },
  reavers: {
    name: 'Ashen Reavers',
    short: 'Reavers',
    color: '#ff4d5e',
    desc: 'Pirate clans out of Gallows Rock. They take what drifts. Respect strength — and might deal with those who show it.',
  },
  rust: {
    name: 'The Rust',
    short: 'Rust',
    color: '#a9cf3a',
    desc: 'A nanite colony that grows inside dead ships and flies them. It does not negotiate.',
  },
  wayfarers: {
    name: 'Wayfarers',
    short: 'Wayfarers',
    color: '#b9a7ff',
    desc: 'Hermits, prospectors and runaways who keep lamps lit out in the Deep. They trade with anyone who docks politely, and they buy maps.',
  },
  cartographers: {
    name: 'Cartographer Sentinels',
    short: 'Sentinels',
    color: '#8fe3ff',
    desc: 'Machines the Cartographers left to keep watch over their beacons. Whoever built them is long gone, and nobody ever told the sentinels to stand down.',
  },
};

/** Fixed hostilities between NPC factions. The player's standing is driven by reputation instead. */
const NPC_ENEMIES: Record<FactionId, FactionId[]> = {
  player: [],
  guild: ['reavers', 'rust', 'cartographers'],
  reavers: ['guild', 'rust', 'wayfarers', 'cartographers'],
  rust: ['guild', 'reavers', 'player', 'wayfarers', 'cartographers'],
  wayfarers: ['reavers', 'rust', 'cartographers'],
  cartographers: ['guild', 'reavers', 'rust', 'player', 'wayfarers'],
};

/** Factions nothing can reason with: their standing never moves. */
const IMPLACABLE: FactionId[] = ['rust', 'cartographers'];

export type Standing = 'hostile' | 'unfriendly' | 'neutral' | 'friendly' | 'allied';
export const HOSTILE_AT = -25;
export const FRIENDLY_AT = 20;
export const ALLIED_AT = 50;

export const STANDING_COLOR: Record<Standing, string> = {
  hostile: '#ff4d5e',
  unfriendly: '#ff9a5e',
  neutral: '#c3ccd6',
  friendly: '#9be37a',
  allied: '#5ee0ff',
};

export const DEFAULT_REP: Record<FactionId, number> = { player: 100, guild: 0, reavers: -60, rust: -100, wayfarers: 0, cartographers: -100 };

export class Reputation {
  values: Record<FactionId, number> = { ...DEFAULT_REP };
  onChange: ((f: FactionId, value: number) => void) | null = null;

  reset(values: Partial<Record<FactionId, number>> = {}): void {
    this.values = { ...DEFAULT_REP, ...values };
  }

  get(f: FactionId): number {
    return this.values[f];
  }

  change(f: FactionId, delta: number): void {
    if (f === 'player' || IMPLACABLE.includes(f)) return; // the Rust and the sentinels can't be reasoned with
    const v = clamp(this.values[f] + delta, -100, 100);
    if (v !== this.values[f]) {
      this.values[f] = v;
      this.onChange?.(f, v);
    }
  }

  standing(f: FactionId): Standing {
    const v = this.values[f];
    if (v <= HOSTILE_AT) return 'hostile';
    if (v < 0) return 'unfriendly';
    if (v < FRIENDLY_AT) return 'neutral';
    if (v < ALLIED_AT) return 'friendly';
    return 'allied';
  }

  hostile(a: FactionId, b: FactionId): boolean {
    if (a === b) return false;
    if (a === 'player') return this.values[b] <= HOSTILE_AT;
    if (b === 'player') return this.values[a] <= HOSTILE_AT;
    return NPC_ENEMIES[a].includes(b);
  }

  allied(f: FactionId): boolean {
    return f !== 'player' && this.values[f] >= ALLIED_AT;
  }

  /** Killing a faction's ship angers them and pleases their enemies. */
  playerKilled(f: FactionId): void {
    if (f === 'player' || IMPLACABLE.includes(f)) return;
    this.change(f, f === 'guild' ? -15 : -6);
    for (const enemy of NPC_ENEMIES[f]) {
      if (enemy !== 'player' && !IMPLACABLE.includes(enemy)) this.change(enemy, 2);
    }
  }
}
