import type { Live } from './live';

/**
 * Pinch to zoom, next to two thumbsticks: two fingers that land within a quarter of a second on the same half of the
 * screen are a pinch, whatever the stick of that half was about to do. Listens before the game's own touch controls.
 */
export function pinchToZoom(game: Live): void {
  const down = new Map<number, { x: number; y: number; at: number }>();
  let pair: [number, number] | null = null, spread = 0;
  const half = (x: number): boolean => x < game.camera.w / 2;
  const gap = (): number => {
    const [a, b] = pair!.map((id) => down.get(id)!);
    return Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));
  };
  const flying = (): boolean => game.started && game.panel === 'none' && !game.ui.dialogue.active;
  addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || e.target !== game.canvas || !flying()) return;
    down.set(e.pointerId, { x: e.clientX, y: e.clientY, at: e.timeStamp });
    if (pair) return e.stopPropagation();
    for (const [id, f] of down) {
      if (id === e.pointerId || e.timeStamp - f.at > 250 || half(f.x) !== half(e.clientX)) continue;
      pair = [id, e.pointerId];
      spread = gap();
      for (const s of [game.touch.move, game.touch.aim]) if (s.id === id) Object.assign(s, { id: null, x: 0, y: 0, mag: 0 });
      e.stopPropagation();
      return;
    }
  }, true);
  addEventListener('pointermove', (e) => {
    const f = down.get(e.pointerId);
    if (!f) return;
    f.x = e.clientX;
    f.y = e.clientY;
    if (!pair?.includes(e.pointerId)) return;
    const now = gap();
    game.zoomBy(now / spread);
    spread = now;
    e.stopPropagation();
  }, true);
  const up = (e: PointerEvent): void => {
    down.delete(e.pointerId);
    if (pair?.includes(e.pointerId)) pair = null;
  };
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);
}
