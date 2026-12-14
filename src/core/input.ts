/**
 * Keyboard + mouse state. `pressed`/`clicked` are edge-triggered and cleared at the end of each frame.
 * Mouse state comes from pointer events with pointerType 'mouse' only, so taps on a touchscreen
 * (and the fake mouse events browsers synthesise after them) never count as clicks. Touch is
 * handled separately by ui/touch.ts.
 */
export class Input {
  private keys = new Set<string>();
  private pressed = new Set<string>();
  mouse = { x: 0, y: 0 };
  mouseDown = [false, false, false];
  mouseClicked = [false, false, false];
  wheel = 0;
  /** Called when the player uses the keyboard or a real mouse (to leave touch mode). */
  onDesktopInput: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      // Typing in a text field (the ship's name) isn't game input.
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
      this.onDesktopInput?.();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.mouseDown = [false, false, false];
    });
    let lastX = 0;
    let lastY = 0;
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      // Ignore sub-pixel jitter; a real hand on a real mouse moves further than that.
      if (Math.abs(e.clientX - lastX) + Math.abs(e.clientY - lastY) > 3) this.onDesktopInput?.();
      lastX = e.clientX;
      lastY = e.clientY;
      // Chorded buttons (pressing right while left is held) arrive as pointermove, not pointerdown.
      this.applyButtons(e.buttons, e.target === canvas);
    });
    // Only presses that land on the canvas (not on UI panels) count as game input.
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.applyButtons(e.buttons, true);
      this.onDesktopInput?.();
    });
    window.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse') this.applyButtons(e.buttons, false);
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener(
      'wheel',
      (e) => {
        this.wheel += Math.sign(e.deltaY);
        e.preventDefault();
      },
      { passive: false },
    );
  }

  /** Sync button state from a PointerEvent.buttons bitmask (1 left, 2 right, 4 middle). */
  private applyButtons(buttons: number, onCanvas: boolean): void {
    const map: [number, number][] = [
      [1, 0],
      [4, 1],
      [2, 2],
    ];
    for (const [bit, idx] of map) {
      const down = (buttons & bit) !== 0;
      if (down && !this.mouseDown[idx]) {
        if (onCanvas) {
          this.mouseDown[idx] = true;
          this.mouseClicked[idx] = true;
        }
      } else if (!down && this.mouseDown[idx]) {
        this.mouseDown[idx] = false;
      }
    }
  }

  down(...codes: string[]): boolean {
    return codes.some((c) => this.keys.has(c));
  }

  wasPressed(...codes: string[]): boolean {
    return codes.some((c) => this.pressed.has(c));
  }

  endFrame(): void {
    this.pressed.clear();
    this.mouseClicked = [false, false, false];
    this.wheel = 0;
  }
}
