import { coarse } from '../core/platform';
import type { PieceRef } from '../game/entities';
import { makeCanvas } from './noise';

/**
 * Pieces cut out of rock and wreck sprites (chips flying off a mining cut, a mined-out rock breaking up) live
 * in a fixed ring of small canvases, reused oldest first, so flying debris never allocates canvas memory
 * (iOS Safari has a hard cap on it). A piece lives a few seconds; the ring turns over slower than that.
 */
const SLOT_PX = 96;
const SLOTS = coarse ? 28 : 48;

interface Slot {
  cv: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  gen: number;
}

const slots: Slot[] = [];
let next = 0;

/** A cleared slot to draw a piece into (at most SLOT_PX square). Whatever used it before stops drawing. */
export function claimSlot(): { index: number; g: CanvasRenderingContext2D; gen: number; px: number } {
  const index = next;
  next = (next + 1) % SLOTS;
  let s = slots[index];
  if (!s) {
    const [cv, g] = makeCanvas(SLOT_PX, SLOT_PX);
    s = slots[index] = { cv, g, gen: 0 };
  }
  s.gen++;
  s.g.setTransform(1, 0, 0, 1, 0, 0);
  s.g.globalCompositeOperation = 'source-over';
  s.g.globalAlpha = 1;
  s.g.clearRect(0, 0, SLOT_PX, SLOT_PX);
  return { index, g: s.g, gen: s.gen, px: SLOT_PX };
}

/** The canvas holding a piece, or null if its slot has been reused since. */
export function pieceCanvas(ref: PieceRef): HTMLCanvasElement | null {
  const s = slots[ref.slot];
  return s && s.gen === ref.gen ? s.cv : null;
}
