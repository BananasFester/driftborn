import { audio, VolumeKind } from '../audio/audio';
import { FACTIONS, STANDING_COLOR } from '../game/factions';
import type { Game } from '../game/game';
import { MODULES, RARITY, fittedValue } from '../game/modules';
import type { ModuleCell } from '../game/ship';
import type { Station } from '../game/entities';
import { CARGO_RESOURCES, FactionId, ModuleType, RESOURCE_INFO, Resource } from '../game/types';
import { controlsHtml, hints, isIPhone, isStandalone } from './controls';
import { bar, esc } from './html';
import { type LoreLog, logById } from '../story/lore';

export function titleHtml(hasSave: boolean, confirmNew: boolean): string {
  return `
    <div class="screen title-screen">
      <div class="title-logo">DRIFTBORN</div>
      <div class="title-sub">salvage · build · survive</div>
      <div class="menu">
        ${hasSave ? '<button class="btn primary" data-action="continue">Continue</button>' : ''}
        <button class="btn ${hasSave ? '' : 'primary'}" data-action="new">${confirmNew ? 'Overwrite save and start over?' : 'New Game'}</button>
        <button class="btn" data-action="options">Options</button>
      </div>
      ${controlsHtml()}
      <div class="dim small">Progress saves when you dock and when you finish a quest.</div>
      ${isIPhone && !isStandalone() ? '<div class="tip small">For fullscreen, tap <b>Share</b> then <b>Add to Home Screen</b>, and launch Driftborn from there.</div>' : ''}
    </div>`;
}

export function pauseHtml(): string {
  return `
    <div class="screen modal pause-screen">
      <h1>Paused</h1>
      <div class="menu">
        <button class="btn primary" data-action="resume">Resume</button>
        <button class="btn" data-action="journal">Journal</button>
        <button class="btn" data-action="map">Star map</button>
        <button class="btn" data-action="options">Options</button>
        <button class="btn" data-action="quit">Save and quit to title</button>
      </div>
      ${controlsHtml()}
    </div>`;
}

/** What the pause and options screens show for the music. */
export function nowPlayingText(): string {
  return audio.nowPlaying() ?? (audio.musicOn() ? 'Silence between pieces' : 'Music off');
}

const VOLUME_LABELS: Record<VolumeKind, string> = { master: 'Master', music: 'Music', sfx: 'Effects' };

export function optionsHtml(): string {
  const sliders = (['master', 'music', 'sfx'] as VolumeKind[])
    .map((k) => {
      const v = Math.round(audio.volume[k] * 100);
      return `<label><span>${VOLUME_LABELS[k]}</span><input type="range" min="0" max="100" step="1" value="${v}" data-volume="${k}" aria-label="${VOLUME_LABELS[k]} volume"><output data-volume-value="${k}">${v}</output></label>`;
    })
    .join('');
  return `
    <div class="screen modal options-panel">
      <h1>Options</h1>
      <h3>Sound</h3>
      <div class="sound-settings">
        ${sliders}
        <div class="now-playing"><span class="dim">Now playing</span> <b data-now-playing>${esc(nowPlayingText())}</b>
          <button class="btn small" data-action="next-track" ${audio.canSkip() ? '' : 'disabled'}>Next</button></div>
      </div>
      <div class="menu">
        <button class="btn primary" data-action="options-back">Back <kbd>Esc</kbd></button>
        <button class="btn small" data-action="options-reset">Restore defaults</button>
      </div>
    </div>`;
}

export function cargoHtml(game: Game): string {
  const used = game.cargoUsed();
  const cap = game.player.stats.cargo;
  const rows = CARGO_RESOURCES.map((r) => {
    const have = game.cargo[r];
    const off = have > 0 ? '' : 'disabled';
    return `<div class="trade-row cargo-row">
      <span style="color:${RESOURCE_INFO[r].color}">${RESOURCE_INFO[r].name}</span><span>${have}</span>
      <button class="btn small" data-action="jettison" data-arg="${r}:10" ${off}>Jettison 10</button>
      <button class="btn small" data-action="jettison" data-arg="${r}:all" ${off}>All</button>
    </div>`;
  }).join('');
  return `
    <div class="screen modal cargo-panel">
      <h1>Cargo hold</h1>
      <div class="cargo-cap"><span>${used} / ${cap}</span>${bar(used, cap, used >= cap ? '#ff9a5e' : '#5ee0ff')}</div>
      ${rows}
      <p class="dim small">Jettisoned cargo is vented into space and lost. Stations pay for it.</p>
      <div class="menu"><button class="btn primary" data-action="close-cargo">Close <kbd>C</kbd></button></div>
    </div>`;
}

export function deadHtml(game: Game): string {
  const st = game.stationSpot(game.lastStation);
  return `
    <div class="screen modal">
      <h1 class="neg">Ship destroyed</h1>
      <p>Your cargo spilled where you died. It's still out there if you're quick.</p>
      <p class="dim">MOTH keeps a backup of you and your ship layout. Ten percent of your credits pay for the reprint.</p>
      ${game.surveyLost > 0 ? `<p class="neg small">The backup doesn't hold survey data: ${game.surveyLost} cr of it is gone.</p>` : ''}
      <div class="menu"><button class="btn primary" data-action="respawn">Respawn at ${esc(st?.name ?? 'Graveyard Drift')}</button></div>
    </div>`;
}

function standingRow(game: Game, f: FactionId): string {
  const v = game.rep.get(f);
  const st = game.rep.standing(f);
  const info = FACTIONS[f];
  return `
    <div class="faction">
      <div class="faction-head"><b style="color:${info.color}">${esc(info.name)}</b><span style="color:${STANDING_COLOR[st]}">${st} (${v})</span></div>
      ${bar(v + 100, 200, STANDING_COLOR[st])}
      <div class="dim small">${esc(info.desc)}</div>
    </div>`;
}

export function journalHtml(game: Game): string {
  const q = game.quests;
  const active = q
    .active()
    .map(({ def, state }) => {
      const objs = def.objectives
        .map((_, i) => `<li class="${q.objectiveDone(def, state, i) ? 'done' : ''}">${esc(q.objectiveText(def, state, i))}</li>`)
        .join('');
      return `<div class="quest"><div class="q-title ${def.arc}">${esc(def.title)} <span class="dim small">· from ${esc(def.giver)}</span></div>
        <p>${esc(hints(def.summary)).replace(/\[([^\]]+)\]/g, '<kbd>$1</kbd>')}</p><ul>${objs}</ul></div>`;
    })
    .join('');
  const done = q
    .completed()
    .map((d) => `<li>${esc(d.title)}</li>`)
    .join('');
  const blueprints = [...game.unlocked].map((t) => MODULES[t].name).join(', ');
  const ex = game.explore;
  // Newest first: the log just found is the one the player wants to reread.
  const logs = [...ex.logs]
    .reverse()
    .map(({ id }) => logById(id))
    .filter((l): l is LoreLog => !!l)
    .map((l) => `<details class="log"><summary>${esc(l.title)} <span class="dim small">· ${esc(l.from)}</span></summary><p>${esc(l.text)}</p><p class="small" style="color:#8fe3ff">MOTH: ${esc(l.moth)}</p></details>`)
    .join('');
  const found = ex.marked().filter((m) => m.state === 'known').length;
  return `
    <div class="screen modal wide">
      <div class="journal">
        <div>
          <h2>Active</h2>
          ${active || '<p class="dim">Nothing right now.</p>'}
          <h2>Completed</h2>
          <ul class="done-list">${done || '<li class="dim">None yet</li>'}</ul>
        </div>
        <div>
          <h2>Standings</h2>
          ${(['guild', 'reavers', 'wayfarers', 'rust', ...(game.flags.metSentinels ? ['cartographers'] : [])] as FactionId[]).map((f) => standingRow(game, f)).join('')}
          <h2>Blueprints</h2>
          <p class="small">${esc(blueprints)}</p>
          <h2>The Deep</h2>
          <p class="small">${ex.regions.size} regions charted · ${found} sites found · ${Math.floor(ex.survey)} cr of survey data to sell (lost if you die)</p>
          ${logs ? `<h3>Recovered logs (${ex.logs.length}/${ex.logsTotal})</h3>${logs}` : '<p class="dim small">Derelicts out past the Drift still hold their logs.</p>'}
        </div>
      </div>
      <div class="menu"><button class="btn primary" data-action="close-journal">Close <kbd>J</kbd></button></div>
    </div>`;
}

export function sellPrice(game: Game, st: Station, base: number): number {
  return Math.round(base * (game.rep.allied(st.faction) ? 1.25 : 1));
}

export function buyPrice(game: Game, st: Station, base: number): number {
  return Math.round(base * (game.rep.allied(st.faction) ? 0.8 : 1));
}

/** Survey data for sale: every station buys maps of the Deep. */
function surveyRow(game: Game): string {
  const n = Math.floor(game.explore.survey);
  return `<div class="trade-row">
      <span style="color:#8fe3ff">Survey data</span><span></span><span class="dim">${n} cr</span>
      <button class="btn small" data-action="sell-survey" ${n > 0 ? '' : 'disabled'}>Sell</button><span></span>
    </div>`;
}

/** ", 2 modules to rebuild", or nothing. */
function lostText(game: Game): string {
  const n = game.player.missing.length;
  return n ? `<span class="neg"> · ${n} module${n > 1 ? 's' : ''} to rebuild</span>` : '';
}

/** Station repairs: patching costs this many credits a hit point. */
export const REPAIR_PER_HP = 0.5;

/** A station rebuilds a shot-off module for what its materials (and any refits) would fetch at market. */
export function rebuildPrice(cell: ModuleCell): number {
  return fittedValue(cell);
}

/** Credits to patch every damaged module and rebuild every missing one. */
export function repairCost(game: Game): number {
  const p = game.player;
  return Math.ceil(p.wear * REPAIR_PER_HP + p.missing.reduce((n, c) => n + rebuildPrice(c), 0));
}

export function stationHtml(game: Game, st: Station): string {
  const info = FACTIONS[st.faction];
  const standing = game.rep.standing(st.faction);
  const market = CARGO_RESOURCES.map((r) => {
    const have = game.cargo[r];
    const price = sellPrice(game, st, RESOURCE_INFO[r].price);
    return `<div class="trade-row">
      <span style="color:${RESOURCE_INFO[r].color}">${RESOURCE_INFO[r].name}</span>
      <span>${have}</span><span class="dim">${price} cr</span>
      <button class="btn small" data-action="sell" data-arg="${r}:10" ${have > 0 ? '' : 'disabled'}>Sell 10</button>
      <button class="btn small" data-action="sell" data-arg="${r}:all" ${have > 0 ? '' : 'disabled'}>Sell all</button>
    </div>`;
  }).join('');
  const cost = repairCost(game);
  const offers = st.offers
    .map((o) => {
      const owned = game.unlocked.has(o.type);
      const price = buyPrice(game, st, o.price);
      const d = MODULES[o.type];
      const tint = d.rarity === 'common' ? '' : ` style="color:${RARITY[d.rarity].color}" title="${RARITY[d.rarity].label}"`;
      return `<div class="trade-row bp">
        <span${tint}>${esc(d.name)}</span><span class="dim small">${esc(hints(d.desc))}</span>
        ${owned ? '<span class="pos">Owned</span>' : `<button class="btn small" data-action="buy" data-arg="${o.type}" ${game.cargo.credits >= price ? '' : 'disabled'}>${price} cr</button>`}
      </div>`;
    })
    .join('');
  return `
    <div class="panel side-panel station-panel">
      <h2 style="color:${info.color}">${esc(st.name)}</h2>
      <div class="small"><span style="color:${info.color}">${esc(info.name)}</span> · <span style="color:${STANDING_COLOR[standing]}">${standing}</span>${game.rep.allied(st.faction) ? ' · <span class="pos">ally prices</span>' : ''}</div>
      <p class="dim small">${esc(st.blurb)}</p>
      <div class="credits">${game.cargo.credits} credits</div>
      <h3>Market</h3>${market}${surveyRow(game)}
      <h3>Repairs</h3>
      <div class="trade-row"><span>${esc(game.player.name)}: hull ${Math.ceil(game.player.hull)}/${game.player.stats.maxHull}${lostText(game)}</span>
        <button class="btn small" data-action="repair" ${cost > 0 && game.cargo.credits > 0 ? '' : 'disabled'}>${cost > 0 ? `Repair (${cost} cr)` : 'No damage'}</button></div>
      <h3>Blueprints</h3>${offers}
      <div class="menu row">
        <button class="btn" data-action="shipyard">Shipyard <kbd>B</kbd></button>
        <button class="btn" data-action="journal">Journal</button>
        <button class="btn" data-action="map">Map</button>
        <button class="btn primary" data-action="undock">Undock <kbd>Esc</kbd></button>
      </div>
    </div>`;
}
