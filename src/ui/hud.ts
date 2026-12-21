import { len } from '../core/vec';
import { FACTIONS } from '../game/factions';
import type { Game } from '../game/game';
import { CARGO_RESOURCES, RESOURCE_INFO } from '../game/types';
import { device } from './controls';
import { esc } from './html';
import { drawMinimap } from './minimap';
import { roman } from '../game/explore';
import { BIOMES, regionAt } from '../game/universe';

interface Message {
  text: string;
  color: string;
  t: number;
}

/** In-flight HUD. DOM nodes are only rewritten when their content actually changes. */
export class Hud {
  private game: Game;
  private root: HTMLElement;
  private status: HTMLElement;
  private cargoBtn: HTMLElement;
  private cargoFill: HTMLElement;
  private cargoCredits: HTMLElement;
  private power: HTMLElement;
  private quest: HTMLElement;
  private messagesEl: HTMLElement;
  private prompt: HTMLElement;
  private hullFill: HTMLElement;
  private shieldFill: HTMLElement;
  private minimap: HTMLCanvasElement;
  private region: HTMLElement;
  private cache = new Map<HTMLElement, string>();
  private messages: Message[] = [];
  private cargoFull = false;
  private mapTick = 0;

  constructor(game: Game, root: HTMLElement) {
    this.game = game;
    this.root = root;
    root.innerHTML = `
      <div class="panel hud-status">
        <div class="hud-row"><span class="lbl">HULL</span><div class="bar"><div class="bar-fill hull"></div></div></div>
        <div class="hud-row"><span class="lbl">SHLD</span><div class="bar"><div class="bar-fill shield"></div></div></div>
        <div class="hud-stats"></div>
        <div class="hud-cargo">
          <button class="hud-cargo-btn" data-hud="cargo" aria-label="Cargo hold: jettison cargo"><span class="eject">⏏</span> Cargo <b></b></button>
          <span class="hud-credits"></span>
        </div>
        <div class="hud-power dim"></div>
      </div>
      <div class="panel hud-quest"></div>
      <div class="hud-messages"></div>
      <div class="hud-prompt"></div>
      <canvas class="minimap" width="200" height="200" title="Star map"></canvas>
      <div class="hud-region"></div>
      <div class="hud-keys"><kbd>B</kbd> build · <kbd>J</kbd> journal · <kbd>M</kbd> map · <kbd>C</kbd> cargo · <kbd>E</kbd> dock · <kbd>Esc</kbd> pause</div>`;
    this.status = root.querySelector('.hud-stats')!;
    this.cargoBtn = root.querySelector('.hud-cargo-btn')!;
    this.cargoFill = this.cargoBtn.querySelector('b')!;
    this.cargoCredits = root.querySelector('.hud-credits')!;
    this.power = root.querySelector('.hud-power')!;
    // The cargo readout is a button: it opens the hold, where cargo can be jettisoned.
    this.cargoBtn.addEventListener('click', () => this.game.ui.openCargo());
    this.quest = root.querySelector('.hud-quest')!;
    this.messagesEl = root.querySelector('.hud-messages')!;
    this.prompt = root.querySelector('.hud-prompt')!;
    this.hullFill = root.querySelector('.bar-fill.hull')!;
    this.shieldFill = root.querySelector('.bar-fill.shield')!;
    this.minimap = root.querySelector('.minimap')!;
    // The radar opens the star map (the touch way in; M on a keyboard).
    this.minimap.addEventListener('click', () => this.game.ui.openMap());
    this.region = root.querySelector('.hud-region')!;
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  push(text: string, color: string): void {
    this.messages.push({ text, color, t: performance.now() });
    if (this.messages.length > 6) this.messages.shift();
  }

  private set(el: HTMLElement, html: string): void {
    if (this.cache.get(el) === html) return;
    this.cache.set(el, html);
    el.innerHTML = html;
  }

  update(): void {
    const g = this.game;
    if (!g.started) return;
    const p = g.player;
    const s = p.stats;

    this.hullFill.style.width = `${(p.hull / s.maxHull) * 100}%`;
    this.shieldFill.style.width = s.maxShield ? `${(p.shield / s.maxShield) * 100}%` : '0%';

    const res = CARGO_RESOURCES.filter((r) => r !== 'voidglass' || g.cargo[r] > 0)
      .map((r) => `<span style="color:${RESOURCE_INFO[r].color}">${RESOURCE_INFO[r].name} ${g.cargo[r]}</span>`)
      .join(' ');
    this.set(
      this.status,
      `<div>${Math.ceil(p.hull)}/${s.maxHull} hull${s.maxShield ? ` · ${Math.ceil(p.shield)}/${s.maxShield} shield` : ''}</div>
       ${g.repairing() ? '<div class="hud-repair">Repairing hull</div>' : ''}
       ${p.offline.length && !p.dead ? `<div class="hud-lost">${p.offline.length} module${p.offline.length > 1 ? 's' : ''} offline · ${this.game.repairing() ? 'MOTH is patching' : 'patched once clear of the fight'}</div>` : ''}
       <div>${res}</div>`,
    );
    this.set(this.cargoFill, `${g.cargoUsed()}/${s.cargo}`);
    const full = g.cargoFree() <= 0;
    if (full !== this.cargoFull) {
      this.cargoFull = full;
      this.cargoBtn.classList.toggle('full', full);
    }
    this.set(this.cargoCredits, `· <span style="color:${RESOURCE_INFO.credits.color}">${g.cargo.credits} cr</span>`);
    this.set(this.power, `Power ${s.powerUse}/${s.powerGen} · ${Math.round(len(p.vel))} m/s`);

    const active = g.quests.active();
    const qhtml = active.length
      ? active
          .slice(0, 3)
          .map(({ def, state }) => {
            const objs = def.objectives
              .map((_, i) => {
                const done = g.quests.objectiveDone(def, state, i);
                return `<li class="${done ? 'done' : ''}">${done ? '✓' : '◇'} ${esc(g.quests.objectiveText(def, state, i))}</li>`;
              })
              .join('');
            return `<div class="q-title ${def.arc}">${esc(def.title)}</div><ul>${objs}</ul>`;
          })
          .join('')
      : g.flags.act1Complete
        ? '<div class="q-title">Act I complete</div><div class="dim">Free roam. More story coming soon.</div>'
        : '';
    this.set(this.quest, qhtml);
    this.quest.classList.toggle('hidden', !qhtml);

    const now = performance.now();
    this.messages = this.messages.filter((m) => now - m.t < 7000);
    this.set(
      this.messagesEl,
      this.messages
        .map((m) => `<div class="msg" style="color:${m.color};opacity:${Math.min(1, (7000 - (now - m.t)) / 1000).toFixed(2)}">${esc(m.text)}</div>`)
        .join(''),
    );

    let prompt = '';
    if (!p.dead && g.panel === 'none') {
      const st = g.nearestDockable();
      if (st) {
        // On touch the DOCK button does this job.
        prompt = g.rep.hostile('player', st.faction)
          ? `<span style="color:${FACTIONS[st.faction].color}">${esc(st.name)} is hostile. No docking.</span>`
          : device.touch
            ? ''
            : `<kbd>E</kbd> Dock at <b style="color:${FACTIONS[st.faction].color}">${esc(st.name)}</b>`;
      }
    }
    this.set(this.prompt, prompt);

    if (++this.mapTick % 3 === 0) drawMinimap(g, this.minimap);
    const region = regionAt(p.pos);
    this.set(
      this.region,
      region
        ? `<span style="color:${BIOMES[region.biome].color}">${esc(region.name)}</span> · <span class="${region.tier >= 3 ? 'neg' : 'dim'}">Danger ${roman(region.tier)}</span>`
        : '<span class="dim">The Drift</span>',
    );
  }
}
