export type CargoResource = 'scrap' | 'ore' | 'crystal';
export type Resource = CargoResource | 'credits';
export type FactionId = 'player' | 'guild' | 'reavers' | 'rust';
export type ModuleType =
  | 'core'
  | 'hull'
  | 'armor'
  | 'thruster'
  | 'blaster'
  | 'cannon'
  | 'miner'
  | 'cargo'
  | 'shield'
  | 'reactor';

export type Cost = Partial<Record<Resource, number>>;

export const CARGO_RESOURCES: CargoResource[] = ['scrap', 'ore', 'crystal'];
export const ALL_RESOURCES: Resource[] = ['scrap', 'ore', 'crystal', 'credits'];

export const RESOURCE_INFO: Record<Resource, { name: string; color: string; price: number }> = {
  scrap: { name: 'Scrap', color: '#c3ccd6', price: 2 },
  ore: { name: 'Ore', color: '#e0a060', price: 3 },
  crystal: { name: 'Crystal', color: '#7ff0ff', price: 9 },
  credits: { name: 'Credits', color: '#ffd65a', price: 1 },
};

export function costText(cost: Cost): string {
  const parts = Object.entries(cost)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([r, n]) => `${n} ${RESOURCE_INFO[r as Resource].name.toLowerCase()}`);
  return parts.length ? parts.join(', ') : 'free';
}
