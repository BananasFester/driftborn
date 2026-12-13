/**
 * Difficulty knobs, in one place.
 *
 * NPC gunnery: AI ships are worse shots than the player. They fire less often, scatter more and lead a moving
 * target imperfectly, so flying around makes you harder to hit. It applies to every AI ship, friend or foe.
 *
 * Field repair: MOTH patches the player's hull between fights. It waits until nothing has hit you for a few
 * seconds; a station repairs the rest at once.
 */
export const BALANCE = {
  /** How often NPC weapons fire, relative to the same weapon on the player's ship. */
  npcFireRate: 0.6,
  /** How widely NPC shots scatter, as a multiple of the same weapon's spread on the player's ship. */
  npcScatter: 3.5,
  /** How far ahead of a moving target NPCs aim, as a share of a perfect lead: a random pick per shot. */
  npcLeadMin: 0.5,
  npcLeadMax: 1.0,
  /** Seconds without taking damage before field repair starts. */
  repairDelay: 6,
  /** Hull restored per second during field repair, as a share of max hull. */
  repairRate: 0.012,
};
