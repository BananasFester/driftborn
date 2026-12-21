/**
 * Difficulty knobs, in one place.
 *
 * NPC gunnery: AI ships are worse shots than the player. They fire less often, scatter more and lead a moving
 * target imperfectly, so flying around makes you harder to hit. They aim at one of the target's modules at a time,
 * so damage spreads over a ship. It applies to every AI ship, friend or foe.
 *
 * Reaver packs: a wingman hangs back until the ship ahead of it is destroyed (or it's shot, or this many seconds
 * pass), so the player meets a pack one ship at a time.
 *
 * Field repair: MOTH patches the player's hull between fights, knocked-out modules included. It waits until
 * nothing has hit you for a few seconds; a station repairs the rest at once.
 */
export const BALANCE = {
  /** How often NPC weapons fire, relative to the same weapon on the player's ship. */
  npcFireRate: 0.6,
  /** How widely NPC shots scatter, as a multiple of the same weapon's spread on the player's ship. */
  npcScatter: 3.5,
  /** How far ahead of a moving target NPCs aim, as a share of a perfect lead: a random pick per shot. */
  npcLeadMin: 0.5,
  npcLeadMax: 1.0,
  /** NPCs aim at a random module of their target (re-picked every few seconds) rather than at its core. */
  npcAimModules: true,
  /** NPC beam lasers open up to this far off target (radians), and sweep after it at this share of the player's rate. */
  npcBeamError: 0.25,
  npcBeamTrack: 0.5,
  /** NPC missiles turn at this share of the launcher's rate, so a ship that keeps moving can make them overshoot. */
  npcMissileTurn: 0.6,
  /** Most seconds a Reaver wingman waits after its pack engages, per place in the queue. */
  wingmanWait: 15,
  /** Seconds without taking damage before field repair starts. */
  repairDelay: 6,
  /** Hull restored per second during field repair, as a share of max hull. */
  repairRate: 0.012,
  /** A knocked-out module comes back online once it's patched to this share of its hit points. */
  onlineAt: 0.35,
  /** A hit on a knocked-out module carries on into the module behind it at this share: the wreckage soaks the rest. */
  passThrough: 0.5,
};
