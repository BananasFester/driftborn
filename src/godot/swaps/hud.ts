import { roman } from '../../game/explore';
import { FACTIONS } from '../../game/factions';
import type { Game } from '../../game/game';
import { MODULES, defOf, type Category } from '../../game/modules';
import { CARGO_RESOURCES, RESOURCE_INFO } from '../../game/types';
import { BIOMES, regionAt } from '../../game/universe';
import { device } from '../../ui/controls';
import { esc } from '../../ui/html';
import { sign } from '../dress';
import { ratio } from '../page';
import { drawRadar } from '../radar';

/**
 * Stands in for ui/hud.ts: the display in flight, with the same information on a plate like the ship's own panels.
 * The ship is drawn module by module, so a glance tells what's damaged and what's out. The page is only touched where
 * something changed: laying it out again is what costs time.
 */

interface Message {
  text: string;
  color: string;
  t: number;
  /** What it says is knocked out: see `push`. */
  out: string[];
}

interface Gauge {
  root: HTMLElement;
  fill: HTMLElement;
  ghost: HTMLElement;
  number: HTMLElement;
  share: number;
  text: string;
}

const SHOWN = 7000;
const OUT = /^The (.+) is knocked out\. /;
const TINT: Record<Category, string> = { frame: '#7d95ab', drive: '#5fb4e8', weapon: '#e8a860', system: '#78d6b4', station: '#b9a7ff' };

export class Hud {
  private readonly ship: HTMLCanvasElement;
  private readonly radar: HTMLCanvasElement;
  private readonly hull: Gauge;
  private readonly shield: Gauge;
  private readonly cargo: Gauge;
  private readonly el: Record<'goods' | 'state' | 'drive' | 'quest' | 'messages' | 'prompt' | 'region', HTMLElement>;
  private readonly cache = new Map<HTMLElement, string>();
  private messages: Message[] = [];
  private tick = 0;
  /** What the drawing of the ship was made from. */
  private drawn = -1;

  constructor(private readonly game: Game, private readonly root: HTMLElement) {
    const gauge = (id: string, name: string): string => `<span>${name}</span><div class="g-bar"><s></s><i></i></div><b></b>`;
    root.innerHTML = `
      <div class="hud-status plate">
        <canvas class="hud-ship" aria-hidden="true"></canvas>
        <div class="hud-gauges">
          <div class="gauge hull">${gauge('hull', 'HULL')}</div>
          <div class="gauge shield">${gauge('shield', 'SHLD')}</div>
          <button class="gauge cargo hud-cargo-btn" data-hud="cargo" aria-label="Cargo hold: jettison cargo">${gauge('cargo', 'CARGO')}</button>
        </div>
        <div class="hud-goods"></div>
        <div class="hud-drive"></div>
        <div class="hud-state"></div>
      </div>
      <div class="hud-quest plate"></div>
      <div class="hud-messages"></div>
      <div class="hud-prompt"></div>
      <canvas class="minimap" title="Star map"></canvas>
      <div class="hud-region"></div>
      <div class="hud-keys"><kbd>B</kbd> build · <kbd>J</kbd> journal · <kbd>M</kbd> map · <kbd>C</kbd> cargo · <kbd>E</kbd> dock · <kbd>Esc</kbd> pause</div>`;
    const find = <T extends HTMLElement>(what: string): T => root.querySelector<T>(what)!;
    const read = (what: string): Gauge => {
      const el = find(what);
      return { root: el, fill: el.querySelector('i')!, ghost: el.querySelector('s')!, number: el.querySelector('b')!, share: -1, text: '' };
    };
    this.ship = find('.hud-ship');
    this.radar = find('.minimap');
    this.hull = read('.gauge.hull');
    this.shield = read('.gauge.shield');
    this.cargo = read('.gauge.cargo');
    this.el = {
      goods: find('.hud-goods'), state: find('.hud-state'), drive: find('.hud-drive'), quest: find('.hud-quest'),
      messages: find('.hud-messages'), prompt: find('.hud-prompt'), region: find('.hud-region'),
    };
    this.cargo.root.addEventListener('click', () => this.game.ui.openCargo());
    this.radar.addEventListener('click', () => this.game.ui.openMap());
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  push(text: string, color: string): void {
    const now = performance.now(), part = OUT.exec(text)?.[1], told = part && this.messages.find((m) => m.out.length && now - m.t < SHOWN);
    if (part && told) {
      // Everything lost in one fight goes into one message: a stack of them would cover the ship.
      if (!told.out.includes(part)) told.out.push(part);
      const n = told.out.length;
      if (n > 1) told.text = `${n > 3 ? `${Math.max(n, this.game.player.offline.length)} modules` : `The ${told.out.slice(0, -1).join(', the ')} and the ${told.out[n - 1]}`} are knocked out. MOTH will patch them once we're clear of the fight.`;
      told.t = now;
      return;
    }
    this.messages.push({ text, color, t: now, out: part ? [part] : [] });
    if (this.messages.length > (device.touch ? 4 : 6)) this.messages.shift();
  }

  private set(el: HTMLElement, html: string): void {
    if (this.cache.get(el) === html) return;
    this.cache.set(el, html);
    el.innerHTML = html;
  }

  private show(g: Gauge, value: number, most: number): void {
    const share = most > 0 ? Math.round(Math.max(0, Math.min(1, value / most)) * 200) / 200 : 0, text = most > 0 ? String(Math.ceil(value)) : '–';
    if (share !== g.share) {
      g.share = share;
      // The bar jumps; the pale one behind it follows, so a hit shows for a moment (look.css).
      g.fill.style.transform = g.ghost.style.transform = `scaleX(${share})`;
    }
    if (text !== g.text) g.number.textContent = g.text = text;
  }

  update(): void {
    const g = this.game;
    if (!g.started) return;
    const p = g.player, s = p.stats, el = this.el;
    this.tick++; // whatever isn't done every time is due the first time, or the plates would change size as it comes in
    this.show(this.hull, p.hull, s.maxHull);
    this.show(this.shield, p.shield, s.maxShield);
    this.hull.root.classList.toggle('low', p.hull < s.maxHull * 0.3);
    this.shield.root.classList.toggle('none', !s.maxShield);
    const used = g.cargoUsed();
    this.show(this.cargo, used, s.cargo);
    this.cargo.root.classList.toggle('full', used >= s.cargo);
    if (this.tick % 5 === 1) this.diagram();

    this.set(el.goods, CARGO_RESOURCES.filter((r) => r !== 'voidglass' || g.cargo[r] > 0)
      .map((r) => `<span style="color:${RESOURCE_INFO[r].color}" title="${RESOURCE_INFO[r].name}">${sign(r)}<em>${RESOURCE_INFO[r].name}</em>${g.cargo[r]}</span>`).join(''));
    if (this.tick % 8 === 1) this.set(el.drive, `<span style="color:${RESOURCE_INFO.credits.color}" title="Credits">${sign('credits')}<b>${g.cargo.credits}</b></span> · Power <b class="${s.powerUse > s.powerGen ? 'neg' : ''}">${s.powerUse}/${s.powerGen}</b> · <b>${Math.round(Math.hypot(p.vel.x, p.vel.y))}</b> m/s`);
    const out = p.offline.length, mending = !p.dead && g.repairing();
    this.set(el.state, p.dead ? '' : out ? `<span class="out">${out} module${out > 1 ? 's' : ''} out</span> ${mending ? '· MOTH is patching' : '· patched once clear'}` : mending ? '<span class="mend">Repairing hull</span>' : '');

    const active = g.quests.active();
    this.set(el.quest, active.length
      ? active.slice(0, 3).map(({ def, state }) => {
          const list = def.objectives.map((_, i) => {
            const done = g.quests.objectiveDone(def, state, i);
            return `<li class="${done ? 'done' : ''}">${esc(g.quests.objectiveText(def, state, i))}</li>`;
          });
          return `<div class="q-title ${def.arc}">${esc(def.title)}</div><ul>${list.join('')}</ul>`;
        }).join('')
      : g.flags.act1Complete ? '<div class="q-title">Act I complete</div><div class="dim">Free roam. More story coming soon.</div>' : '');
    el.quest.classList.toggle('hidden', !this.cache.get(el.quest));
    if (this.tick % 12 === 1) el.quest.classList.toggle('aside', g.hostilesNear(1100));

    const now = performance.now();
    this.messages = this.messages.filter((m) => now - m.t < SHOWN);
    this.set(el.messages, this.messages.map((m) => `<div class="msg" style="color:${m.color};opacity:${Math.min(1, (SHOWN - (now - m.t)) / 1000).toFixed(2)}">${esc(m.text)}</div>`).join(''));

    let prompt = '';
    const st = !p.dead && g.panel === 'none' ? g.nearestDockable() : null;
    if (st) {
      const c = FACTIONS[st.faction].color;
      // On touch the DOCK button does this job.
      if (g.rep.hostile('player', st.faction)) prompt = `<span style="color:${c}">${esc(st.name)} is hostile. No docking.</span>`;
      else if (!device.touch) prompt = `<kbd>E</kbd> Dock at <b style="color:${c}">${esc(st.name)}</b>`;
    }
    this.set(el.prompt, prompt);

    if (this.tick % 3 === 1 && !this.root.classList.contains('hidden')) drawRadar(g, this.radar, device.touch ? 104 : 190);
    if (this.tick % 20 === 1) {
      const region = regionAt(p.pos);
      this.set(el.region, region
        ? `<span style="color:${BIOMES[region.biome].color}">${esc(region.name)}</span> <span class="${region.tier >= 3 ? 'neg' : 'dim'}">Danger ${roman(region.tier)}</span>`
        : '<span class="dim">The Drift</span>');
    }
  }

  /** The ship from above, a tile for each module: colour for what it does, red for damage, hollow when it's out. */
  private diagram(): void {
    const p = this.game.player, u = ratio(), size = device.touch ? 54 : 84;
    let sum = size * u * 31 + p.parts.length;
    for (const m of p.parts) sum = (Math.imul(sum, 31) + m.x * 7 + m.y * 131 + (m.down ? 4096 : Math.ceil((m.hp / defOf(m).hp) * 8) * 512)) | 0;
    if (sum === this.drawn) return;
    this.drawn = sum;
    const cv = this.ship, px = Math.round(size * u);
    cv.width = cv.height = px;
    cv.style.width = cv.style.height = `${size}px`;
    const g = cv.getContext('2d')!;
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    for (const m of p.parts) {
      x0 = Math.min(x0, m.x);
      x1 = Math.max(x1, m.x);
      y0 = Math.min(y0, m.y);
      y1 = Math.max(y1, m.y);
    }
    // The bow points up here, so a long ship still fits.
    const each = Math.floor(Math.min(px / (y1 - y0 + 1), px / (x1 - x0 + 1), 17 * u)), gap = Math.max(1, Math.round(each * 0.1));
    const left = (px - each * (y1 - y0 + 1)) / 2, top = (px - each * (x1 - x0 + 1)) / 2;
    for (const m of p.parts) {
      const def = MODULES[m.type], x = Math.round(left + (m.y - y0) * each), y = Math.round(top + (x1 - m.x) * each), w = each - gap, hp = m.hp / defOf(m).hp;
      if (m.down) {
        g.strokeStyle = '#ff5d5d';
        g.lineWidth = Math.max(1, u);
        g.strokeRect(x + g.lineWidth / 2, y + g.lineWidth / 2, w - g.lineWidth, w - g.lineWidth);
        continue;
      }
      g.fillStyle = TINT[def.category];
      g.globalAlpha = 0.9;
      g.fillRect(x, y, w, w);
      g.globalAlpha = Math.min(0.92, (1 - hp) * 1.25);
      g.fillStyle = '#e2402f';
      if (hp < 0.97) g.fillRect(x, y, w, w);
      g.globalAlpha = 0.75;
      g.fillStyle = '#0a1019';
      const mid = x + w / 2, q = w * 0.2;
      if (m.x === 0 && m.y === 0) {
        g.beginPath();
        g.arc(mid, y + w / 2, w * 0.26, 0, Math.PI * 2);
        g.fill();
      } else if (def.weapon || def.mining || def.pointDefense) g.fillRect(mid - q / 2, y, q, w * 0.6);
      else if (def.thrust) g.fillRect(x + w * 0.2, y + w * 0.62, w * 0.6, q);
      else if (def.power < 0 || def.shield) g.fillRect(mid - q, y + w / 2 - q, q * 2, q * 2);
      g.globalAlpha = 1;
    }
  }
}
