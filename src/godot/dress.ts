import art from '../../godot/art/art.json';
import type { Game } from '../game/game';
import { MODULES } from '../game/modules';
import { ALL_RESOURCES, RESOURCE_INFO, type ModuleType, type Resource } from '../game/types';

/**
 * Pictures for the interface. The panels are the live game's own (ui/screens.ts, ui/build.ts): this looks at each one
 * as it opens and puts lit modules, resource signs and portraits where the live game has plain squares and words.
 */

const { names, cols } = art.icons, rows = Math.ceil(names.length / cols);
const byName = new Map((Object.keys(MODULES) as ModuleType[]).map((t) => [MODULES[t].name, t]));

/** Turns an element into a picture of a module (icons.webp, baked by tools/godot/icons.ts). */
function picture(el: HTMLElement, type: string): void {
  const i = names.indexOf(type);
  if (i < 0) return;
  el.className = 'icon';
  el.style.cssText = `background-position:${((i % cols) * 100) / (cols - 1)}% ${(Math.floor(i / cols) * 100) / (rows - 1)}%`;
}

/** Each resource's sign, shaped like the pieces that float in space. */
const SIGNS: Record<Resource | 'survey', string> = {
  scrap: 'M2 6 7 2l7 3-1 6-5 3-5-2zM8.6 6.2a2 2 0 1 0 0 3.9 2 2 0 0 0 0-3.9z',
  ore: 'M5 1.6 11 2.4 14.4 7l-1.8 6-6 1.6L1.8 11 1.6 5.4z',
  crystal: 'M8 .8 12.4 6 8 15.2 3.6 6zM5.6 6.9 8 12V6.9z',
  voidglass: 'M3 14 6.6 1l2.6 6.6L13.4 5 11 14.4z',
  credits: 'M8 .9 14.2 4.4v7.2L8 15.1 1.8 11.6V4.4zM8 4.9 4.9 8 8 11.1 11.1 8z',
  survey: 'M1.6 3.4 6 1.8l4 1.6 4.4-1.6v10.8L10 14.2l-4-1.6-4.4 1.6zM6.6 3.5v7.8l2.8 1.1V4.6z',
};
export const sign = (r: Resource | 'survey'): string => `<svg class="sign" viewBox="0 0 16 16" aria-hidden="true"><path d="${SIGNS[r]}" fill="currentColor" fill-rule="evenodd"/></svg>`;

function screens(root: HTMLElement, game: Game): void {
  const all = (what: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(what)];
  for (const el of all('.mod[data-arg] .swatch')) picture(el, el.closest<HTMLElement>('.mod')!.dataset.arg!);
  for (const el of all('.trade-row.bp > span:first-child, .refit-head b')) {
    const type = byName.get(el.textContent!.trim());
    if (!type) continue;
    const i = document.createElement('i');
    picture(i, type);
    el.prepend(i);
  }
  for (const el of all('.trade-row:not(.bp) > span:first-child, .res > span')) {
    const text = el.textContent!.trim(), r = ALL_RESOURCES.find((k) => text === RESOURCE_INFO[k].name || (el.parentElement!.classList.contains('res') && text.startsWith(`${RESOURCE_INFO[k].name} `)));
    if (r || text === 'Survey data') el.insertAdjacentHTML('afterbegin', sign(r ?? 'survey'));
  }
  // The journal's list of blueprints: a chip for each.
  const list = all('.journal h2').find((h) => h.textContent === 'Blueprints')?.nextElementSibling;
  if (list) {
    list.className = 'chips';
    list.innerHTML = '';
    for (const [name, type] of byName) {
      if (!game.unlocked.has(type)) continue;
      const chip = document.createElement('span'), i = document.createElement('i');
      picture(i, type);
      chip.className = 'chip';
      chip.append(i, name);
      list.append(chip);
    }
  }
}

/** Who's talking: the ship's moth, a face in a helmet, or a voice on a recording. */
function portrait(root: HTMLElement): void {
  const el = root.querySelector<HTMLElement>('.dlg-portrait');
  if (!el) return;
  const who = el.parentElement!.textContent!.trim().slice(1);
  if (who === 'MOTH') {
    el.innerHTML = '';
    el.style.backgroundImage = 'url(icons/logo.webp)';
    el.classList.add('moth');
  } else if (who === 'Ilsa Varga') {
    el.innerHTML = '<svg viewBox="0 0 48 48" fill="currentColor"><path d="M4 48c1-9 7-13 14-14v-4c-4-3-6-7-6-12C12 9 17 5 24 5s12 4 12 13c0 5-2 9-6 12v4c7 1 13 5 14 14z" opacity=".34"/><path d="M12 19c-2 0-3 1-3 3v4c0 2 1 3 3 3v2c0 2 2 4 5 4h5v-2h-5c-2 0-3-1-3-2V19C14 11 18 7 24 7s10 4 10 12v10h2c2 0 3-1 3-3v-4c0-2-1-3-3-3C36 9 31 4 24 4S12 9 12 19z"/><path d="M18 17h12l-1 6c-1 1-2 1-3 0l-1-1h-2l-1 1c-1 1-2 1-3 0z"/><path d="M4 48c1-7 5-11 11-13l9 7 9-7c6 2 10 6 11 13h-3c-1-5-4-8-8-9l-9 7-9-7c-4 1-7 4-8 9z"/></svg>';
  } else {
    el.innerHTML = `<svg viewBox="0 0 48 48" stroke="currentColor" stroke-width="3" stroke-linecap="round">${[5, 11, 7, 17, 12, 19, 9, 14, 6].map((h, i) => `<path d="M${8 + i * 4} ${24 - h}v${h * 2}"/>`).join('')}</svg>`;
  }
  el.title = who;
}

/** Watches the panels and the dialogue box. */
export function dress(game: Game): void {
  const overlay = document.getElementById('overlay')!, talk = document.getElementById('dialogue')!;
  // The shipyard and stations write their whole panel again after every click: keep the list where the finger left it.
  const scrolled = new Map<string, number>();
  let last = '';
  const name = (el: Element): string => `${el.className} ${el.querySelector('.tab.sel')?.textContent ?? ''}`;
  overlay.addEventListener('scroll', (e) => {
    const el = e.target as HTMLElement;
    if (el.parentElement === overlay) scrolled.set(name(el), el.scrollTop);
  }, true);
  new MutationObserver(() => {
    screens(overlay, game);
    const panel = overlay.firstElementChild;
    if (!panel) return void (last = '');
    const now = name(panel);
    if (now === last) panel.scrollTop = scrolled.get(now) ?? 0;
    else scrolled.delete(now);
    last = now;
  }).observe(overlay, { childList: true });
  new MutationObserver(() => portrait(talk)).observe(talk, { childList: true });
}
