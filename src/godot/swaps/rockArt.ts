import type { PieceRef, Rock, Scar } from '../../game/entities';
import { profileOf } from '../rocks';
import { show } from '../show';

/** Stands in for render/rockArt.ts, as far as the rules use it: Godot has the pictures, the rules need the outlines. */

/** The rock's outline (see Rock.profile), worked out the first time a mining laser touches it. */
export function rockProfile(rock: Rock): Float32Array | null {
  if (!rock.profile) {
    rock.profile = profileOf(rock);
    rock.profile0 = rock.profile.slice();
  }
  return rock.profile;
}

export function carveRock(rock: Rock, sc: Scar): PieceRef | null {
  show.cut(rock, sc);
  return null;
}

export function crumbleRock(rock: Rock, _count: number): { piece: PieceRef; x: number; y: number; a: number }[] {
  show.crumble(rock);
  return [];
}

export function forgetRock(_id: number): void {
  // There's nothing to forget: a rock has no picture of its own.
}
