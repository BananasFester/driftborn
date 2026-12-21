import { audio, VolumeKind } from '../audio/audio';
import type { Game, Panel } from '../game/game';
import { MODULES } from '../game/modules';
import { hasSave } from '../game/save';
import { CARGO_RESOURCES, CargoResource, ModuleType, RESOURCE_INFO, Resource } from '../game/types';
import { HULLS, type HullClass } from '../game/hulls';
import { fittedCost } from '../game/modules';
import type { FleetOrder } from '../game/fleet';
import { BuildUI, type BuildTab } from './build';
import { StarMap } from './starmap';
import { Dialogue } from './dialogue';
import { Hud } from './hud';
import {
  baseHtml,
  buyPrice,
  cargoHtml,
  commandHtml,
  deadHtml,
  journalHtml,
  nowPlayingText,
  optionsHtml,
  pauseHtml,
  REPAIR_PER_HP,
  repairCost,
  sellPrice,
  stationHtml,
  titleHtml,
} from './screens';

/** Owns the DOM overlay. Panels are plain HTML; buttons carry data-action attributes routed to `action()`. */
export class UI {
  readonly hud: Hud;
  readonly dialogue: Dialogue;
  readonly build: BuildUI;
  readonly map: StarMap;
  private game: Game;
  private overlay: HTMLElement;
  private confirmNew = false;
  /** The panel Options was opened from, to go back to. */
  private optionsFrom: Panel = 'title';

  constructor(game: Game) {
    this.game = game;
    this.overlay = document.getElementById('overlay')!;
    this.hud = new Hud(game, document.getElementById('hud')!);
    this.dialogue = new Dialogue(document.getElementById('dialogue')!);
    this.build = new BuildUI(game);
    this.map = new StarMap(game);
    this.overlay.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (el && !(el as HTMLButtonElement).disabled) {
        audio.sfx('click');
        this.action(el.dataset.action!, el.dataset.arg ?? '');
      }
    });
    // The ship's name (shipyard, Paint): Enter renames, Escape gives up.
    this.overlay.addEventListener('keydown', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.id !== 'ship-name') return;
      if (e.key === 'Enter') this.build.rename(el.value);
      if (e.key === 'Enter' || e.key === 'Escape') el.blur();
    });
    // Volume sliders (Options). The panel isn't re-rendered while one is dragged.
    this.overlay.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      const kind = el.dataset.volume as VolumeKind | undefined;
      if (kind !== 'master' && kind !== 'music' && kind !== 'sfx') return;
      audio.setVolume(kind, el.valueAsNumber / 100);
      // A tick at the new level, so the effects volume can be judged while dragging.
      if (kind !== 'music') audio.sfx('click');
      const out = this.overlay.querySelector<HTMLElement>(`[data-volume-value="${kind}"]`);
      if (out) out.textContent = String(Math.round(el.valueAsNumber));
      this.updateNowPlaying();
    });
  }

  /** Refresh the Options screen's 'Now playing' line in place. */
  private updateNowPlaying(): void {
    const el = this.overlay.querySelector<HTMLElement>('[data-now-playing]');
    if (!el) return;
    const text = nowPlayingText();
    if (el.textContent !== text) el.textContent = text;
    const next = this.overlay.querySelector<HTMLButtonElement>('[data-action="next-track"]');
    if (next) next.disabled = !audio.canSkip();
  }

  show(panel: Panel): void {
    if (['pause', 'journal', 'cargo', 'options', 'map', 'command'].includes(panel) && panel !== this.game.panel) audio.sfx('ui_open');
    const opening = panel !== this.game.panel;
    this.game.panel = panel;
    this.mapFresh = opening;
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
      case 'options':
        html = optionsHtml();
        break;
      case 'cargo':
        html = cargoHtml(g);
        break;
      case 'dead':
        html = deadHtml(g);
        break;
      case 'journal':
        html = journalHtml(g);
        break;
      case 'station': {
        const own = g.ownBase();
        html = own ? baseHtml(g, own) : g.dockedAt ? stationHtml(g, g.dockedAt) : '';
        break;
      }
      case 'command':
        html = commandHtml(g);
        break;
      case 'build':
        html = this.build.sidebarHtml();
        break;
      case 'map':
        html = this.map.html();
        break;
      case 'none':
        break;
    }
    this.overlay.innerHTML = html;
    if (g.panel === 'map') this.map.attach(this.overlay, this.mapFresh);
    this.mapFresh = false;
  }

  private lastSig = '';
  /** The map was just opened (centre it on the ship), rather than redrawn. */
  private mapFresh = false;

  /** The star map. */
  openMap(): void {
    if (!this.game.started || this.game.player.dead) return;
    this.show('map');
  }

  private npTimer = 0;

  update(): void {
    this.hud.update();
    if (this.game.panel === 'options' && ++this.npTimer % 20 === 0) this.updateNowPlaying();
    // Re-render the station/build panels if something they display changed behind their back (quest rewards etc).
    const g = this.game;
    if (g.started && (g.panel === 'station' || g.panel === 'build' || g.panel === 'command')) {
      const own = g.ownBase();
      const base = own ? `${own.stored}|${Math.floor(own.bank)}|${Math.ceil(own.hulk.hull)}` : '';
      const fleet = g.panel === 'command' ? g.fleet.ships.map((s) => `${Math.ceil(s.hull)}${s.ai?.target ? '!' : ''}`).join(',') : g.fleet.ships.length;
      const sig = `${g.panel}|${Object.values(g.cargo).join(',')}|${g.unlocked.size}|${Math.ceil(g.player.hull)}|${g.rep.values.guild}|${g.rep.values.reavers}|${base}|${fleet}`;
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
      case 'options':
        this.openOptions();
        break;
      case 'options-back':
        this.closeOptions();
        break;
      case 'options-reset':
        audio.resetVolumes();
        this.renderPanel();
        break;
      case 'jettison': {
        const [res, amt] = arg.split(':') as [CargoResource, string];
        g.jettison(res, amt === 'all' ? 'all' : Number(amt));
        this.renderPanel();
        break;
      }
      case 'close-cargo':
        this.show('none');
        break;
      case 'next-track':
        audio.nextPiece();
        setTimeout(() => this.updateNowPlaying(), 1900);
        break;
      case 'journal':
        this.show('journal');
        break;
      case 'map':
        this.openMap();
        break;
      case 'close-map':
        this.show(g.dockedAt ? 'station' : 'none');
        break;
      case 'map-zoom':
        this.map.zoom(arg === 'in' ? 1.5 : 1 / 1.5);
        this.map.draw();
        break;
      case 'map-centre':
        this.map.centreOn(g.player.pos);
        this.map.draw();
        break;
      case 'map-home': {
        const h = g.station('haven');
        if (h) this.map.centreOn(h.pos);
        this.map.draw();
        break;
      }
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
      case 'build-tab':
        this.build.setTab(arg as BuildTab);
        break;
      case 'refit':
        this.build.refit();
        break;
      case 'paint':
        this.build.paint(arg);
        break;
      case 'rename':
        this.build.rename(this.overlay.querySelector<HTMLInputElement>('#ship-name')?.value ?? '');
        break;
      case 'sell':
        this.sell(arg);
        break;
      case 'repair':
        this.repair();
        break;
      case 'sell-survey': {
        const paid = g.explore.sellSurvey(g);
        if (paid > 0) {
          audio.sfx('credits');
          g.msg(`Sold survey data for ${paid} credits.`, '#ffd65a');
          this.renderPanel();
        }
        break;
      }
      case 'buy':
        this.buy(arg as ModuleType);
        break;
      case 'charter':
        g.buyCharter();
        this.renderPanel();
        break;
      case 'command':
        this.openCommand();
        break;
      case 'close-command':
        this.show(g.dockedAt ? 'station' : 'none');
        break;
      case 'order':
        g.fleet.setOrder(g, arg as FleetOrder);
        audio.sfx('comm', { vol: 0.6 });
        g.msg(`Fleet: ${arg === 'follow' ? 'forming up on you' : arg === 'engage' ? 'weapons free' : arg === 'hold' ? 'holding this position' : 'returning to station'}.`, '#8fe3ff');
        this.renderPanel();
        break;
      case 'found':
        if (g.foundStation()) this.show('none');
        break;
      case 'deposit':
        this.deposit(arg);
        break;
      case 'withdraw':
        this.withdraw(arg as CargoResource);
        break;
      case 'build-station': {
        const own = g.ownBase();
        if (own) this.build.enter('build', { kind: 'station', base: own });
        break;
      }
      case 'hull-up':
        this.build.upgradeHull();
        break;
      case 'commission':
        this.commission(Number(arg) as HullClass);
        break;
      case 'edit-ship': {
        const s = g.fleet.ships[Number(arg)];
        if (s && g.ownBase()) this.build.enter('build', { kind: 'fleet', ship: s });
        break;
      }
      case 'scrap-ship':
        this.scrapShip(Number(arg));
        break;
      case 'rebuild': {
        const own = g.ownBase();
        const l = g.fleet.lost[Number(arg)];
        if (!own || !l || g.fleet.ships.length >= g.fleet.cap(g)) break;
        const cost = g.fleet.rebuildCost(l);
        if (!g.canAfford(cost)) break;
        g.pay(cost);
        g.fleet.rebuild(g, own, Number(arg));
        audio.sfx('refit');
        g.msg(`The ${l.name} is rebuilt and joins the fleet.`, '#9be37a');
        this.renderPanel();
        break;
      }
      case 'forget-ship':
        g.fleet.lost.splice(Number(arg), 1);
        this.renderPanel();
        break;
    }
  }

  /** The command panel (fleet orders, stations, charters), from flight or docked. */
  openCommand(): void {
    const g = this.game;
    if (!g.started || g.player.dead || this.dialogue.active || g.touch.blocking) return;
    if (g.panel !== 'none' && g.panel !== 'station') return;
    this.show('command');
  }

  /** Move cargo from the hold into a docked station's storage: one resource, or everything. */
  private deposit(arg: string): void {
    const g = this.game;
    const own = g.ownBase();
    if (!own) return;
    let moved = 0;
    for (const r of arg === 'all' ? CARGO_RESOURCES : [arg as CargoResource]) {
      const k = own.deposit(r, g.cargo[r]);
      g.cargo[r] -= k;
      moved += k;
    }
    if (moved > 0) audio.sfx('jettison', { vol: 0.5 });
    if (own.free <= 0) g.msg('Storage is full: build silos to hold more.', '#ff9a5e');
    this.renderPanel();
  }

  private withdraw(r: CargoResource): void {
    const g = this.game;
    const own = g.ownBase();
    if (!own) return;
    const k = Math.min(own.storage[r], g.cargoFree());
    if (k <= 0) return;
    own.storage[r] -= k;
    g.cargo[r] += k;
    audio.sfx(r === 'ore' ? 'pickup_ore' : r === 'scrap' ? 'pickup_scrap' : 'pickup_crystal', { vol: 0.6 });
    this.renderPanel();
  }

  /** A new hull at the docked station's shipyard: paid for, launched beside the station, and opened to build on. */
  private commission(c: HullClass): void {
    const g = this.game;
    const own = g.ownBase();
    const cost = HULLS[c]?.cost;
    if (!own || !cost || !own.count('yard') || g.fleet.ships.length >= g.fleet.cap(g) || !g.canAfford(cost)) return;
    g.pay(cost);
    const s = g.fleet.commission(g, own, c);
    audio.sfx('refit');
    g.msg(`A ${HULLS[c].name.toLowerCase()} hull slides off the slipway: the ${s.name}. Build her out.`, '#9be37a');
    this.build.enter('build', { kind: 'fleet', ship: s });
  }

  /** Break up a fleet ship at the station: half its materials come back. */
  private scrapShip(i: number): void {
    const g = this.game;
    const s = g.fleet.ships[i];
    if (!s || !g.ownBase()) return;
    const back: Partial<Record<Resource, number>> = {};
    for (const c of s.design) {
      for (const [r, n] of Object.entries(fittedCost(c))) back[r as Resource] = (back[r as Resource] ?? 0) + Math.floor((n ?? 0) / 2);
    }
    g.receive(back);
    s.dead = true;
    g.fleet.ships.splice(i, 1);
    audio.sfx('build_remove');
    g.msg(`The ${s.name} is broken up for parts.`, '#ff9a5e');
    this.renderPanel();
  }

  openOptions(): void {
    if (this.game.panel !== 'options') this.optionsFrom = this.game.panel;
    this.show('options');
  }

  closeOptions(): void {
    this.show(this.optionsFrom);
  }

  /** The cargo hold, where cargo can be jettisoned. Only in flight: docked, the station buys it instead. */
  openCargo(): void {
    const g = this.game;
    if (!g.started || g.panel !== 'none' || g.player.dead || g.dockedAt || this.dialogue.active || g.touch.blocking) return;
    this.show('cargo');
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
    if (repairCost(g) <= 0) return;
    // A repair bay of your own does it for nothing.
    if (g.ownBase()?.count('repairbay')) {
      g.player.restore();
      audio.sfx('repair');
      g.msg('Repaired.', '#9be37a');
      this.renderPanel();
      return;
    }
    if (g.cargo.credits <= 0) return;
    // Patch everything, or share out what the money covers.
    const cost = Math.ceil(g.player.repairWith(g.cargo.credits, REPAIR_PER_HP));
    if (cost <= 0) return;
    g.cargo.credits -= cost;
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
