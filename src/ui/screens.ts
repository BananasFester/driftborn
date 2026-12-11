import { audio } from '../audio/audio';
import { FACTIONS, STANDING_COLOR } from '../game/factions';
import type { Game } from '../game/game';
import { MODULES } from '../game/modules';
import type { Station } from '../game/entities';
import { CARGO_RESOURCES, FactionId, RESOURCE_INFO } from '../game/types';
import { controlsHtml, hints, isIPhone, isStandalone } from './controls';
import { bar, esc } from './html';

export function titleHtml(hasSave: boolean, confirmNew: boolean): string {
  return `
    <div class="screen title-screen">
      <div class="title-logo">DRIFTBORN</div>
      <div class="title-sub">salvage · build · survive</div>
      <div class="menu">
        ${hasSave ? '<button class="btn primary" data-action="continue">Continue</button>' : ''}
        <button class="btn ${hasSave ? '' : 'primary'}" data-action="new">${confirmNew ? 'Overwrite save and start over?' : 'New Game'}</button>
      </div>
      ${controlsHtml()}
      <div class="dim small">Progress saves when you dock and when you finish a quest.</div>
      ${isIPhone && !isStandalone() ? '<div class="tip small">For fullscreen, tap <b>Share</b> then <b>Add to Home Screen</b>, and launch Driftborn from there.</div>' : ''}
    </div>`;
}

export function pauseHtml(): string {
  const now = audio.nowPlaying() ?? (audio.volume.music > 0 ? 'Silence between pieces' : 'Music off');
  return `
    <div class="screen modal">
      <h1>Paused</h1>
      <div class="menu">
        <button class="btn primary" data-action="resume">Resume</button>
        <button class="btn" data-action="journal">Journal</button>
        <button class="btn" data-action="quit">Save and quit to title</button>
      </div>
      <div class="sound-settings">
        <label><span>Music</span><input type="range" min="0" max="100" step="1" value="${Math.round(audio.volume.music * 100)}" data-volume="music" aria-label="Music volume"></label>
        <label><span>Effects</span><input type="range" min="0" max="100" step="1" value="${Math.round(audio.volume.sfx * 100)}" data-volume="sfx" aria-label="Effects volume"></label>
        <div class="now-playing"><span class="dim">Now playing</span> <b data-now-playing>${esc(now)}</b>
          <button class="btn small" data-action="next-track" ${audio.canSkip() ? '' : 'disabled'}>Next</button></div>
      </div>
      ${controlsHtml()}
    </div>`;
}

export function deadHtml(game: Game): string {
  const st = game.lastStation ? game.station(game.lastStation) : undefined;
  return `
    <div class="screen modal">
      <h1 class="neg">Ship destroyed</h1>
      <p>Your cargo spilled where you died. It's still out there if you're quick.</p>
      <p class="dim">MOTH keeps a backup of you and your ship layout. Ten percent of your credits pay for the reprint.</p>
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
          ${(['guild', 'reavers', 'rust'] as FactionId[]).map((f) => standingRow(game, f)).join('')}
          <h2>Blueprints</h2>
          <p class="small">${esc(blueprints)}</p>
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

export function repairCost(game: Game): number {
  return Math.ceil((game.player.stats.maxHull - game.player.hull) / 2);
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
      return `<div class="trade-row bp">
        <span>${esc(MODULES[o.type].name)}</span><span class="dim small">${esc(hints(MODULES[o.type].desc))}</span>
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
      <h3>Market</h3>${market}
      <h3>Repairs</h3>
      <div class="trade-row"><span>Hull ${Math.ceil(game.player.hull)}/${game.player.stats.maxHull}</span>
        <button class="btn small" data-action="repair" ${cost > 0 && game.cargo.credits > 0 ? '' : 'disabled'}>${cost > 0 ? `Repair (${cost} cr)` : 'No damage'}</button></div>
      <h3>Blueprints</h3>${offers}
      <div class="menu row">
        <button class="btn" data-action="shipyard">Shipyard <kbd>B</kbd></button>
        <button class="btn" data-action="journal">Journal</button>
        <button class="btn primary" data-action="undock">Undock <kbd>Esc</kbd></button>
      </div>
    </div>`;
}
