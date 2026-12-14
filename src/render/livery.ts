import { hex } from './noise';
import { repaintPlayer } from './shipArt';

/**
 * The player's paint job: a hull colour, a glow (trim lights and engine flame) and a stripe pattern, picked in
 * the shipyard's Paint tab from these presets. Saved with the game.
 */
export interface Livery {
  hull: string;
  glow: string;
  stripe: Stripe;
}

export type Stripe = 'solid' | 'hazard' | 'saw' | 'none';

/** Hull colours: the paint and the contrasting second colour used in stripes. */
export const HULL_PAINTS: Record<string, { name: string; paint: string; paint2: string; base?: string }> = {
  ember: { name: 'Ember', paint: '#d9822b', paint2: '#e9e4d4' },
  cobalt: { name: 'Cobalt', paint: '#2f6fb3', paint2: '#e6ebf2' },
  oxblood: { name: 'Oxblood', paint: '#8e2f36', paint2: '#d8cfc4' },
  moss: { name: 'Moss', paint: '#5f7d3a', paint2: '#d8d2b8' },
  bone: { name: 'Bone', paint: '#d4ccb4', paint2: '#3a3530' },
  graphite: { name: 'Graphite', paint: '#33383f', paint2: '#c8ccd2', base: '#5a626d' },
  heather: { name: 'Heather', paint: '#6b4fa3', paint2: '#e6e0f0' },
  brass: { name: 'Brass', paint: '#b8902a', paint2: '#26221a' },
};

/** Glow colours: trim lights, and the engine flame to go with them. */
export const GLOWS: Record<string, { name: string; trim: string; engine: string }> = {
  cyan: { name: 'Cyan', trim: '#5ee0ff', engine: '#7fc8ff' },
  amber: { name: 'Amber', trim: '#ffb347', engine: '#ffd28a' },
  mint: { name: 'Mint', trim: '#7dffb2', engine: '#b6ffd0' },
  rose: { name: 'Rose', trim: '#ff6fae', engine: '#ff9ac8' },
  ice: { name: 'Ice', trim: '#dfe9ff', engine: '#ffffff' },
  red: { name: 'Red', trim: '#ff5a5a', engine: '#ff8a6b' },
};

export const STRIPES: Record<Stripe, string> = { solid: 'Band', hazard: 'Hazard', saw: 'Sawtooth', none: 'Plain' };

export const DEFAULT_LIVERY: Livery = { hull: 'ember', glow: 'cyan', stripe: 'solid' };
const DEFAULT_BASE = '#6d7887';

/** A livery with anything unknown (an old or hand-edited save) replaced by the default. */
export function cleanLivery(l: Partial<Livery> | undefined): Livery {
  return {
    hull: l?.hull && HULL_PAINTS[l.hull] ? l.hull : DEFAULT_LIVERY.hull,
    glow: l?.glow && GLOWS[l.glow] ? l.glow : DEFAULT_LIVERY.glow,
    stripe: l?.stripe && l.stripe in STRIPES ? l.stripe : DEFAULT_LIVERY.stripe,
  };
}

/** Paint the player's ship (its sprites are regenerated on the next frame). */
export function applyLivery(l: Livery): void {
  const h = HULL_PAINTS[l.hull];
  const g = GLOWS[l.glow];
  repaintPlayer({
    base: hex(h.base ?? DEFAULT_BASE),
    paint: hex(h.paint),
    paint2: hex(h.paint2),
    trim: g.trim,
    engine: g.engine,
    stripe: l.stripe,
  });
}
