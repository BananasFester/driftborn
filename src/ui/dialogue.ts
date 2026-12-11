import type { DialogueLine } from '../story/quests';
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

  constructor(el: HTMLElement) {
    this.el = el;
    el.addEventListener('click', () => this.advance());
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
      this.idx = 0;
      this.render();
    }
  }

  advance(): void {
    const cur = this.queue[0];
    if (!cur) return;
    this.idx++;
    if (this.idx >= cur.lines.length) {
      this.queue.shift();
      this.idx = 0;
      cur.done?.();
    }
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
    const text = esc(line.text).replace(/\[([^\]]+)\]/g, '<kbd>$1</kbd>');
    this.el.innerHTML = `
      <div class="dlg-speaker" style="color:${color}"><span class="dlg-portrait" style="border-color:${color}">${esc(line.speaker[0])}</span>${esc(line.speaker)}</div>
      <div class="dlg-text">${text}</div>
      <div class="dlg-hint">${more ? 'Space / click to continue ▸' : 'Space / click to close ▪'}</div>`;
    this.el.classList.remove('hidden');
  }
}
