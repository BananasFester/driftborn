import { coarse } from '../core/platform';
import { sharpen } from './page';
import { show } from './show';

/** The picture's resolution at each step down in quality. */
export const SHARP = [1, 0.75, 0.58, 0.45];
const LIGHTS = [24, 18, 14, 10];

/**
 * Counts frames, and trades resolution for speed when the device can't keep up: most of the work is in passes that
 * cover the whole picture. A few missed frames a second already feel rough, so it doesn't take many.
 */
export class Pace {
  fps = 60;
  quality = 0;
  private ticks = 0;
  private time = 0;
  /** Seconds of low, and of full, frame rate in a row. */
  private slow = 0;
  private quick = 0;
  private raises = 0;
  /** Seconds left to see whether the last drop in quality helped, and the frame rate before it. */
  private trial = 0;
  private before = 0;
  /** Seconds until quality may drop again. */
  private rest = 2;
  private patience = 10;
  private hinted = false;

  constructor(private readonly say: (text: string) => void) {}

  step(delta: number): void {
    // A stop (a hidden tab, a phone call) isn't a slow frame.
    if (delta > 0.5) return;
    this.ticks++;
    this.time += delta;
    if (this.time < 0.5) return;
    this.fps = Math.round(this.ticks / this.time);
    this.ticks = this.time = 0;
    if (this.trial > 0) {
      this.trial -= 0.5;
      if (this.trial <= 0 && this.fps < this.before + (60 - this.before) * 0.35) {
        // Fewer pixels made no difference: something else sets the pace, like a phone's low-power mode, which runs
        // browsers at 30. Take the sharper picture back, and wait longer each time before trying again.
        this.patience *= 3;
        this.rest = this.patience;
        this.change(-1);
        if (coarse && this.fps > 26 && this.fps < 33 && !this.hinted) {
          this.hinted = true;
          this.say("30 frames a second. If your phone is in Low Power Mode, that's why.");
        }
      }
      return;
    }
    this.rest -= 0.5;
    this.slow = this.fps < 56 && this.rest <= 0 ? this.slow + 0.5 : 0;
    this.quick = this.fps >= 58 ? this.quick + 0.5 : 0;
    if (this.slow >= 1.5 && this.quality < SHARP.length - 1) {
      this.slow = 0;
      this.before = this.fps;
      this.trial = 2;
      this.change(1);
    } else if (this.quick >= 12 && this.quality > 0 && this.raises < 2) {
      this.raises++;
      this.quick = 0;
      this.change(-1);
    }
  }

  private change(step: number): void {
    this.quality += step;
    sharpen(SHARP[this.quality]); // the engine's canvas follows on the next frame
    show.lights.limit = LIGHTS[this.quality];
  }
}
