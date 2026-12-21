import { audio, VolumeKind } from '../audio/audio';
import { FACTIONS, STANDING_COLOR } from '../game/factions';
import type { Game } from '../game/game';
import { MODULES, RARITY } from '../game/modules';
import type { Station } from '../game/entities';
import { BAY_REACH, type PlayerBase } from '../game/base';
import { FLEET_MAX, ORDER_LABEL, PER_YARD, type FleetOrder } from '../game/fleet';
import { HULLS, MAX_HULL, type HullClass } from '../game/hulls';
import { CARGO_RESOURCES, FactionId, ModuleType, RESOURCE_INFO, costText } from '../game/types';
import { dist } from '../core/vec';
import { controlsHtml, device, hints, isIPhone, isStandalone } from './controls';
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
  // Your own trading post takes a cut for the Wayfarers who run it.
  if (st.hulk) return Math.max(1, Math.round(base * 0.85));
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

/** ", 2 modules offline", or nothing. */
function lostText(game: Game): string {
  const n = game.player.offline.length;
  return n ? `<span class="neg"> · ${n} module${n > 1 ? 's' : ''} offline</span>` : '';
}

/** Station repairs: patching costs this many credits a hit point (knocked-out modules too). */
export const REPAIR_PER_HP = 0.5;

/** Credits to patch every damaged module, knocked-out ones included. */
export function repairCost(game: Game): number {
  return Math.ceil(game.player.wear * REPAIR_PER_HP);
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
      <h3>Blueprints</h3>${offers}${charterRow(game, st)}
      <div class="menu row">
        <button class="btn" data-action="shipyard">Shipyard <kbd>B</kbd></button>
        <button class="btn" data-action="journal">Journal</button>
        <button class="btn" data-action="map">Map</button>
        <button class="btn primary" data-action="undock">Undock <kbd>Esc</kbd></button>
      </div>
    </div>`;
}

/** A station charter for sale (Haven and Wayfarer outposts, once the Guild trusts the player). */
function charterRow(game: Game, st: Station): string {
  if (!game.charterOffered() || (st.id !== 'haven' && st.faction !== 'wayfarers')) return '';
  const price = game.charterPrice();
  const held = Number(game.flags.charters ?? 0);
  return `<div class="trade-row bp">
      <span style="color:#9be37a">Station charter</span><span class="dim small">The right to plant a station hub anywhere quiet and build it out.${held ? ` You hold ${held}.` : ''}</span>
      <button class="btn small" data-action="charter" ${game.cargo.credits >= price ? '' : 'disabled'}>${price} cr</button>
    </div>`;
}

/** One of the player's own stations, docked: storage, construction, the shipyard and the fleet. */
export function baseHtml(game: Game, b: PlayerBase): string {
  const g = game;
  const h = b.hulk;
  const has = (t: ModuleType) => b.count(t) > 0;
  const storage = CARGO_RESOURCES.map((r) => {
    const hold = g.cargo[r];
    const kept = b.storage[r];
    return `<div class="trade-row">
      <span style="color:${RESOURCE_INFO[r].color}">${RESOURCE_INFO[r].name}</span>
      <span title="In your hold">${hold}</span><span class="dim" title="In storage">${kept}</span>
      <button class="btn small" data-action="deposit" data-arg="${r}" ${hold > 0 && b.free > 0 ? '' : 'disabled'}>Store</button>
      <button class="btn small" data-action="withdraw" data-arg="${r}" ${kept > 0 && g.cargoFree() > 0 ? '' : 'disabled'}>Take</button>
    </div>`;
  }).join('');
  const market = has('market')
    ? `<h3>Trading post <span class="dim small">85% of market</span></h3>` +
      CARGO_RESOURCES.map((r) => {
        const have = g.cargo[r];
        return `<div class="trade-row">
        <span style="color:${RESOURCE_INFO[r].color}">${RESOURCE_INFO[r].name}</span>
        <span>${have}</span><span class="dim">${sellPrice(g, b.dock, RESOURCE_INFO[r].price)} cr</span>
        <button class="btn small" data-action="sell" data-arg="${r}:10" ${have > 0 ? '' : 'disabled'}>Sell 10</button>
        <button class="btn small" data-action="sell" data-arg="${r}:all" ${have > 0 ? '' : 'disabled'}>Sell all</button>
      </div>`;
      }).join('') +
      surveyRow(g)
    : '';
  const cost = repairCost(g);
  const services = [
    has('refinery') ? `refinery ×${b.count('refinery')} (smelts stored ore into credits)` : '',
    has('dronebay') ? `mining drones ×${b.count('dronebay')}` : '',
    has('repairbay') ? `repair bay (free repairs; patches your ships within ${BAY_REACH} m)` : '',
    has('yard') ? `shipyard ×${b.count('yard')}` : '',
    has('market') ? 'trading post' : '',
  ].filter(Boolean);
  const offline = h.offline.length ? ` · <span class="neg">${h.offline.length} offline</span>` : '';
  return `
    <div class="panel side-panel station-panel">
      <h2 style="color:${FACTIONS.player.color}">${esc(b.name)}</h2>
      <div class="small">Your station · hull ${Math.ceil(h.hull)}/${h.stats.maxHull}${offline} · power ${h.stats.powerUse}/${h.stats.powerGen}${h.stats.dps ? ` · ${h.stats.dps.toFixed(0)} dps` : ' · <span class="neg">no guns</span>'}</div>
      <p class="dim small">${services.length ? `Running: ${services.join(', ')}.` : 'Just a hub so far. Build it out: storage, a refinery, drones, a shipyard, guns.'}</p>
      <div class="credits">${g.cargo.credits} credits</div>
      <h3>Storage <span class="dim small">${b.stored} / ${b.capacity}</span></h3>
      <div class="dim small">Builds and refits here draw on storage as well as your hold.</div>
      ${storage}
      <div class="menu row"><button class="btn small" data-action="deposit" data-arg="all" ${g.cargoUsed() > 0 && b.free > 0 ? '' : 'disabled'}>Store everything</button></div>
      ${market}
      <h3>Repairs</h3>
      <div class="trade-row"><span>${esc(g.player.name)}: hull ${Math.ceil(g.player.hull)}/${g.player.stats.maxHull}${lostText(g)}</span>
        <button class="btn small" data-action="repair" ${cost > 0 && (has('repairbay') || g.cargo.credits > 0) ? '' : 'disabled'}>${cost <= 0 ? 'No damage' : has('repairbay') ? 'Repair (free)' : `Repair (${cost} cr)`}</button></div>
      ${yardHtml(g, b)}
      <div class="menu row">
        <button class="btn" data-action="build-station">Construction</button>
        <button class="btn" data-action="shipyard">Shipyard <kbd>B</kbd></button>
        <button class="btn" data-action="command">Command</button>
        <button class="btn" data-action="map">Map</button>
        <button class="btn primary" data-action="undock">Undock <kbd>Esc</kbd></button>
      </div>
    </div>`;
}

/** The shipyard's fleet section: new hulls, ships to edit, and lost ships to rebuild. */
function yardHtml(g: Game, b: PlayerBase): string {
  const f = g.fleet;
  if (!b.count('yard')) {
    return `<h3>Fleet</h3><p class="dim small">Build a shipyard here to start a fleet: each one lets you command ${PER_YARD} ships (up to ${FLEET_MAX}).</p>`;
  }
  const cap = f.cap(g);
  const room = f.ships.length < cap;
  const hulls = ([0, 1, 2] as HullClass[])
    .map((c) => {
      const info = HULLS[c];
      const ok = room && g.canAfford(info.cost);
      const size = `${info.limit * 2 + 1}×${info.limit * 2 + 1}`;
      return `<div class="trade-row" title="${esc(info.blurb)}"><span>${info.name} <span class="dim small">${size}</span></span>
        <button class="btn small" data-action="commission" data-arg="${c}" ${ok ? '' : 'disabled'}>${esc(costText(info.cost))}</button></div>`;
    })
    .join('');
  const ships = f.ships
    .map((s, i) => {
      const near = dist(s.pos, b.hulk.pos) < 2500;
      return `<div class="trade-row wide"><span>${esc(s.name)} <span class="dim small">${HULLS[s.hullClass].name} · ${s.design.length} modules · ${s.stats.dps.toFixed(0)} dps</span></span>
        <span class="dim small">${Math.ceil(s.hull)}/${s.stats.maxHull}</span>
        <button class="btn small" data-action="edit-ship" data-arg="${i}" ${near ? '' : 'disabled'} title="${near ? '' : 'Bring it to the station first'}">Build</button>
        <button class="btn small" data-action="scrap-ship" data-arg="${i}" ${near ? '' : 'disabled'}>Scrap</button></div>`;
    })
    .join('');
  const lost = f.lost
    .map((l, i) => {
      const cost = f.rebuildCost(l);
      return `<div class="trade-row wide"><span class="neg">${esc(l.name)} <span class="dim small">${HULLS[l.hullClass].name} · lost</span></span><span></span>
        <button class="btn small" data-action="rebuild" data-arg="${i}" ${room && g.canAfford(cost) ? '' : 'disabled'}>Rebuild · ${esc(costText(cost))}</button>
        <button class="btn small" data-action="forget-ship" data-arg="${i}">Forget</button></div>`;
    })
    .join('');
  const up = g.player.hullClass < MAX_HULL ? `<div class="dim small">Refit your own hull to a bigger class from the shipyard's sidebar.</div>` : '';
  return `<h3>Fleet <span class="dim small">${f.ships.length} / ${cap} ships</span></h3>
    ${ships || '<p class="dim small">No ships yet. Commission a hull, then build it out like your own.</p>'}
    ${lost}
    <h3>New hull</h3>${room ? '' : `<div class="neg small">Fleet full: build another shipyard to command ${PER_YARD} more.</div>`}${hulls}${up}`;
}

/** The command panel: fleet orders, the fleet, your stations, and deploying a charter. */
export function commandHtml(game: Game): string {
  const g = game;
  const f = g.fleet;
  const orders = (Object.keys(ORDER_LABEL) as FleetOrder[])
    .map((o) => `<button class="btn ${f.order === o ? 'primary' : ''}" data-action="order" data-arg="${o}" ${o === 'home' && !g.bases.length ? 'disabled' : ''}>${ORDER_LABEL[o]}</button>`)
    .join('');
  const ships = f.ships
    .map((s) => {
      const far = Math.round(dist(s.pos, g.player.pos));
      const state = s.ai?.target ? `<span class="neg">fighting</span>` : `${far} m away`;
      return `<div class="faction"><div class="faction-head"><b>${esc(s.name)}</b><span class="dim small">${HULLS[s.hullClass].name} · ${state}${s.offline.length ? ` · <span class="neg">${s.offline.length} offline</span>` : ''}</span></div>
        ${bar(s.hull, s.stats.maxHull, s.hull < s.stats.maxHull * 0.3 ? '#ff4d5e' : '#9be37a')}</div>`;
    })
    .join('');
  const bases = g.bases
    .map((b) => {
      const far = Math.round(dist(b.hulk.pos, g.player.pos));
      return `<div class="trade-row"><span><b>${esc(b.name)}</b> <span class="dim small">${far.toLocaleString()} m · storage ${b.stored}/${b.capacity}${b.bank >= 1 ? ` · ${Math.floor(b.bank)} cr banked` : ''}</span></span>
        <span class="dim small">${Math.ceil(b.hulk.hull)}/${b.hulk.stats.maxHull}</span></div>`;
    })
    .join('');
  const charters = Number(g.flags.charters ?? 0);
  const why = charters ? g.foundCheck() : '';
  const found = charters
    ? `<p class="small">You hold ${charters} station charter${charters > 1 ? 's' : ''}.</p>
       <button class="btn ${why ? '' : 'primary'}" data-action="found" ${why ? 'disabled' : ''}>Deploy a station here</button>
       ${why ? `<div class="neg small">${esc(why)}</div>` : ''}`
    : g.charterOffered()
      ? '<p class="dim small">Buy a station charter at Haven or a Wayfarer outpost to found a station of your own.</p>'
      : '<p class="dim small">Prove yourself to the Guild and they\'ll sell you a charter to found a station of your own.</p>';
  return `
    <div class="screen modal wide command-panel">
      <div class="journal">
        <div>
          <h2>Fleet <span class="dim small">${f.ships.length} / ${f.cap(g)}</span></h2>
          ${f.ships.length ? `<div class="menu row orders">${orders}</div>` : ''}
          ${ships || '<p class="dim small">No fleet yet. A shipyard at a station of yours builds ships to fly with you.</p>'}
          ${f.lost.length ? `<p class="neg small">${f.lost.length} lost ship${f.lost.length > 1 ? 's' : ''} on file for a rebuild.</p>` : ''}
        </div>
        <div>
          <h2>Stations</h2>
          ${bases || '<p class="dim small">None yet.</p>'}
          ${found}
        </div>
      </div>
      <div class="menu"><button class="btn primary" data-action="close-command">Close ${device.touch ? '' : '<kbd>F</kbd>'}</button></div>
    </div>`;
}
