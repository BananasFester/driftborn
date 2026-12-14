import { Vec, add, dist, fromAngle } from '../core/vec';
import { Rng } from '../core/rng';
import { WORLD_RADIUS } from './constants';
import { Rock, RockKind, Station } from './entities';
import type { Game } from './game';

export const START_POS: Vec = { x: -3200, y: 2400 };
export const SECTOR_SEED = 1337;
/** Rocks are drawn and collided at this multiple of their resource-sized radius. */
const ROCK_SCALE = 1.3;

function cluster(game: Game, r: Rng, center: Vec, count: number, kind: RockKind, spread: number): void {
  for (let i = 0; i < count; i++) {
    const pos = add(center, fromAngle(r.range(0, Math.PI * 2), Math.sqrt(r.next()) * spread));
    const radius = kind === 'crystal' ? r.range(18, 34) : r.range(22, 60);
    const amount = Math.round(radius * (kind === 'crystal' ? 0.6 : 1.2));
    game.rocks.push(new Rock(kind, pos, radius * ROCK_SCALE, amount, r));
  }
}

/** Builds the starting sector, "the Drift". Deterministic for a given seed. */
export function buildSector(game: Game, seed = SECTOR_SEED): void {
  const r = new Rng(seed);

  game.stations = [
    new Station({
      id: 'haven',
      name: 'Haven Outpost',
      faction: 'guild',
      pos: { x: 1600, y: -600 },
      radius: 110,
      weapon: { damage: 14, cooldown: 0.5, speed: 950, range: 780, spread: 0.03, color: '#ffc46b', size: 4, sound: 'blaster' },
      offers: [
        { type: 'armor', price: 90 },
        { type: 'reactor', price: 140 },
        { type: 'cannon', price: 320 },
        { type: 'pointdef', price: 260 },
        { type: 'laser', price: 380 },
      ],
      blurb: 'A Miners Guild refinery bolted to a hollowed-out rock. Smells like ozone and coffee.',
    }),
    new Station({
      id: 'gallows',
      name: 'Gallows Rock',
      faction: 'reavers',
      pos: { x: 5200, y: 3400 },
      radius: 120,
      weapon: { damage: 18, cooldown: 0.6, speed: 900, range: 820, spread: 0.05, color: '#ff5a6b', size: 4, sound: 'blaster' },
      offers: [
        { type: 'blaster', price: 60 },
        { type: 'armor', price: 80 },
        { type: 'flak', price: 210 },
        { type: 'cannon', price: 260 },
        { type: 'shield', price: 300 },
        { type: 'missile', price: 420 },
      ],
      blurb: 'A Reaver den carved into a dead moonlet. Everything is for sale, including you.',
    }),
  ];

  game.pois = [
    { id: 'graveyard', name: 'Graveyard Drift', pos: { ...START_POS }, radius: 700, known: true, inside: false, color: '#8fa3b8' },
    { id: 'eastbelt', name: 'Eastern Belt', pos: { x: 3200, y: 1200 }, radius: 900, known: true, inside: false, color: '#c9a27a' },
    { id: 'hollow', name: 'The Hollow', pos: { x: -4600, y: -4000 }, radius: 450, known: false, inside: false, color: '#a9cf3a' },
  ];

  // Graveyard Drift: the remains of the Lantern's convoy. Scrap to get started.
  for (let i = 0; i < 14; i++) {
    const pos = add(START_POS, fromAngle(r.range(0, Math.PI * 2), r.range(150, 850)));
    const radius = r.range(26, 48);
    game.rocks.push(new Rock('wreck', pos, radius * ROCK_SCALE, Math.round(radius * 0.5), r));
  }
  const armorWreck = new Rock('wreck', add(START_POS, { x: -500, y: 420 }), 52 * ROCK_SCALE, 30, r);
  armorWreck.blueprint = 'armor';
  game.rocks.push(armorWreck);

  // Starter rocks east of the graveyard, and the main belts.
  cluster(game, r, add(START_POS, { x: 950, y: -250 }), 12, 'asteroid', 380);
  cluster(game, r, { x: 3200, y: 1200 }, 40, 'asteroid', 900);
  cluster(game, r, { x: 2300, y: -1900 }, 24, 'asteroid', 600);
  cluster(game, r, { x: -3800, y: -3300 }, 16, 'crystal', 700);
  cluster(game, r, { x: 600, y: 4200 }, 14, 'crystal', 500);

  // The Hollow: one enormous wreck and its debris.
  const hollow = new Rock('wreck', { x: -4600, y: -4000 }, 150 * ROCK_SCALE, 160, r);
  hollow.blueprint = 'reactor';
  hollow.spin = 0.01;
  hollow.infested = true;
  game.rocks.push(hollow);
  for (let i = 0; i < 8; i++) {
    const pos = add(hollow.pos, fromAngle(r.range(0, Math.PI * 2), r.range(260, 600)));
    const debris = new Rock('wreck', pos, r.range(24, 44) * ROCK_SCALE, 18, r);
    debris.infested = true;
    game.rocks.push(debris);
  }

  // Scattered field across the sector, keeping clear of stations.
  for (let i = 0; i < 70; i++) {
    const pos = fromAngle(r.range(0, Math.PI * 2), Math.sqrt(r.next()) * WORLD_RADIUS * 0.95);
    if (game.stations.some((s) => dist(s.pos, pos) < 450)) continue;
    const kind: RockKind = r.chance(0.15) ? 'crystal' : 'asteroid';
    const radius = r.range(20, 55);
    game.rocks.push(new Rock(kind, pos, radius * ROCK_SCALE, Math.round(radius * (kind === 'crystal' ? 0.6 : 1.2)), r));
  }
}
