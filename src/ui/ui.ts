import { audio } from '../audio/audio';
import type { Game, Panel } from '../game/game';
import { MODULES } from '../game/modules';
import { hasSave } from '../game/save';
import { CargoResource, ModuleType, RESOURCE_INFO } from '../game/types';
import { BuildUI } from './build';
import { Dialogue } from './dialogue';
import { Hud } from './hud';
import { buyPrice, deadHtml, journalHtml, pauseHtml, repairCost, sellPrice, stationHtml, titleHtml } from './screens';

/** Owns the DOM overlay. Panels are plain HTML; buttons carry data-action attributes routed to `action()`. */
export class UI {
  readonly hud: Hud;
  readonly dialogue: Dialogue;
  readonly build: BuildUI;
  private game: Game;
  private overlay: HTMLElement;
  private confirmNew = false;

  constructor(game: Game) {
    this.game = game;
    this.overlay = document.getElementById('overlay')!;
    this.hud = new Hud(game, document.getElementById('hud')!);
    this.dialogue = new Dialogue(document.getElementById('dialogue')!);
    this.build = new BuildUI(game);
    this.overlay.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (el && !(el as HTMLButtonElement).disabled) {
        audio.sfx('click');
        this.action(el.dataset.action!, el.dataset.arg ?? '');
      }
    });
    // Volume sliders (pause menu). The panel isn't re-rendered while one is dragged.
    this.overlay.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      const kind = el.dataset.volume;
      if (kind === 'music' || kind === 'sfx') {
        audio.setVolume(kind, el.valueAsNumber / 100);
        if (kind === 'sfx') audio.sfx('click');
        this.updateNowPlaying();
      }
    });
  }

  /** Refresh the pause menu's 'Now playing' line in place. */
  private updateNowPlaying(): void {
    const el = this.overlay.querySelector<HTMLElement>('[data-now-playing]');
    if (!el) return;
    const text = audio.nowPlaying() ?? (audio.volume.music > 0 ? 'Silence between pieces' : 'Music off');
    if (el.textContent !== text) el.textContent = text;
    const next = this.overlay.querySelector<HTMLButtonElement>('[data-action="next-track"]');
    if (next) next.disabled = !audio.canSkip();
  }

  show(panel: Panel): void {
    if ((panel === 'pause' || panel === 'journal') && panel !== this.game.panel) audio.sfx('ui_open');
    this.game.panel = panel;
    if (panel !== 'title') this.confirmNew = false;
    this.renderPanel();
  }

  renderPanel(): void {
    const g = this.game;
    this.hud.setVisible(g.started && g.panel !== 'title' && g.panel !== 'build');
    let html = '';
    switch (g.panel) {
      case 'title':
        html = titleHtml(hasSave(), this.confirmNew);
        break;
      case 'pause':
        html = pauseHtml();
        break;
      case 'dead':
        html = deadHtml(g);
        break;
      case 'journal':
        html = journalHtml(g);
        break;
      case 'station':
        html = g.dockedAt ? stationHtml(g, g.dockedAt) : '';
        break;
      case 'build':
        html = this.build.sidebarHtml();
        break;
      case 'none':
        break;
    }
    this.overlay.innerHTML = html;
  }

  private lastSig = '';

  private npTimer = 0;

  update(): void {
    this.hud.update();
    if (this.game.panel === 'pause' && ++this.npTimer % 20 === 0) this.updateNowPlaying();
    // Re-render the station/build panels if something they display changed behind their back (quest rewards etc).
    const g = this.game;
    if (g.started && (g.panel === 'station' || g.panel === 'build')) {
      const sig = `${g.panel}|${Object.values(g.cargo).join(',')}|${g.unlocked.size}|${Math.ceil(g.player.hull)}|${g.rep.values.guild}|${g.rep.values.reavers}`;
      if (sig !== this.lastSig) {
        this.lastSig = sig;
        this.renderPanel();
      }
    }
  }

  private action(name: string, arg: string): void {
    const g = this.game;
    switch (name) {
      case 'new':
        if (hasSave() && !this.confirmNew) {
          this.confirmNew = true;
          this.renderPanel();
          return;
        }
        g.newGame();
        break;
      case 'continue':
        g.continueGame();
        break;
      case 'resume':
        this.show('none');
        break;
      case 'next-track':
        audio.nextPiece();
        setTimeout(() => this.updateNowPlaying(), 1900);
        break;
      case 'journal':
        this.show('journal');
        break;
      case 'close-journal':
        this.show(g.dockedAt ? 'station' : 'none');
        break;
      case 'quit':
        g.save();
        g.started = false;
        g.dockedAt = null;
        this.dialogue.clear();
        this.show('title');
        break;
      case 'respawn':
        g.respawn();
        break;
      case 'undock':
        g.undock();
        break;
      case 'shipyard':
        this.build.enter();
        break;
      case 'build-done':
        this.build.exit();
        break;
      case 'select':
        this.build.select(arg as ModuleType);
        break;
      case 'sell':
        this.sell(arg);
        break;
      case 'repair':
        this.repair();
        break;
      case 'buy':
        this.buy(arg as ModuleType);
        break;
    }
  }

  private sell(arg: string): void {
    const g = this.game;
    const st = g.dockedAt;
    if (!st) return;
    const [res, amt] = arg.split(':') as [CargoResource, string];
    const n = amt === 'all' ? g.cargo[res] : Math.min(g.cargo[res], Number(amt));
    if (n <= 0) return;
    const earned = n * sellPrice(g, st, RESOURCE_INFO[res].price);
    g.cargo[res] -= n;
    g.cargo.credits += earned;
    audio.sfx('credits');
    g.msg(`Sold ${n} ${RESOURCE_INFO[res].name.toLowerCase()} for ${earned} cr`, RESOURCE_INFO.credits.color);
    // Steady trade earns goodwill.
    const goodwill = Math.floor(earned / 60);
    if (goodwill > 0) g.rep.change(st.faction, goodwill);
    this.renderPanel();
  }

  private repair(): void {
    const g = this.game;
    const cost = Math.min(repairCost(g), g.cargo.credits);
    if (cost <= 0) return;
    g.cargo.credits -= cost;
    g.player.hull = Math.min(g.player.stats.maxHull, g.player.hull + cost * 2);
    audio.sfx('repair');
    g.msg(`Repaired for ${cost} cr`, '#9be37a');
    this.renderPanel();
  }

  private buy(type: ModuleType): void {
    const g = this.game;
    const st = g.dockedAt;
    const offer = st?.offers.find((o) => o.type === type);
    if (!st || !offer || g.unlocked.has(type)) return;
    const price = buyPrice(g, st, offer.price);
    if (g.cargo.credits < price) return;
    g.cargo.credits -= price;
    audio.sfx('credits', { rate: 0.85 });
    g.unlock(type);
    g.msg(`Bought ${MODULES[type].name} blueprint`, '#d39bff');
    this.renderPanel();
  }
}
