import { audio } from '../audio/audio';
import type { DialogueLine } from '../story/quests';
import { device, hints } from './controls';
import { esc } from './html';

const SPEAKER_COLORS: Record<string, string> = {
  MOTH: '#8fe3ff',
  'Ilsa Varga': '#ffb347',
};

/** Queued conversation box. The game pauses while it's open. */
export class Dialogue {
  private queue: { lines: DialogueLine[]; done?: () => void }[] = [];
  private idx = 0;
  private el: HTMLElement;
  /** When the current line appeared, so a tap meant for something else can't skip it. */
  private shownAt = 0;

  constructor(el: HTMLElement) {
    this.el = el;
    el.addEventListener('click', () => this.tap());
  }

  /** Advance from a click or tap, ignoring ones that land right as a new line appears. */
  tap(): void {
    if (performance.now() - this.shownAt > 350) this.advance();
  }

  get active(): boolean {
    return this.queue.length > 0;
  }

  show(lines: DialogueLine[], done?: () => void): void {
    if (!lines.length) {
      done?.();
      return;
    }
    this.queue.push({ lines, done });
    if (this.queue.length === 1) {
      audio.sfx('comm');
      this.idx = 0;
      this.shownAt = performance.now();
      this.render();
    }
  }

  advance(): void {
    const cur = this.queue[0];
    if (!cur) return;
    audio.sfx('click', { vol: 0.6 });
    this.shownAt = performance.now();
    this.idx++;
    if (this.idx >= cur.lines.length) {
      this.queue.shift();
      this.idx = 0;
      cur.done?.();
    }
    this.render();
  }

  /** Re-render (the control scheme changed, so key hints may need to). */
  refresh(): void {
    this.render();
  }

  clear(): void {
    this.queue = [];
    this.idx = 0;
    this.render();
  }

  private render(): void {
    const cur = this.queue[0];
    if (!cur) {
      this.el.classList.add('hidden');
      return;
    }
    const line = cur.lines[this.idx];
    const color = SPEAKER_COLORS[line.speaker] ?? '#e8eef5';
    const more = this.idx < cur.lines.length - 1 || this.queue.length > 1;
    // Highlight [Key] hints.
    const text = esc(hints(line.text)).replace(/\[([^\]]+)\]/g, '<kbd>$1</kbd>');
    this.el.innerHTML = `
      <div class="dlg-speaker" style="color:${color}"><span class="dlg-portrait" style="border-color:${color}">${esc(line.speaker[0])}</span>${esc(line.speaker)}</div>
      <div class="dlg-text">${text}</div>
      <div class="dlg-hint">${device.touch ? (more ? 'Tap to continue ▸' : 'Tap to close ▪') : more ? 'Space / click to continue ▸' : 'Space / click to close ▪'}</div>`;
    this.el.classList.remove('hidden');
  }
}
