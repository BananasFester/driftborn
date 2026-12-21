import { audio } from '../audio/audio';
import { Vec, add, dist, fromAngle, len, norm, scale, sub } from '../core/vec';
import { rng } from '../core/rng';
import { freeStationArt } from '../render/stationArt';
import { LOGS, logById, nextLog } from '../story/lore';
import { burst, explosion } from './fx';
import type { Game } from './game';
import { staggerWingmen } from './ai';
import { BALANCE } from './balance';
import { deepGroup, sentinelGroup, spawnGroup } from './spawner';
import {
  BIOMES,
  CHUNK,
  DRIFT_EDGE,
  Region,
  SITE_INFO,
  Site,
  buildChunk,
  chunkCenter,
  chunkKey,
  chunkOf,
  regionAt,
  siteById,
  siteIn,
  sitesNear,
  tierAt,
} from './universe';

/**
 * Exploring the Deep: what's been found (saved), and the machinery that streams generated space in and out
 * around the player, picks up signals, makes discoveries and runs the anomalies.
 *
 * A site is unknown, then a `signal` (picked up on the scanner, or marked by a beacon or a Wayfarer's rumour:
 * the map shows a "?"), then `known` once the player gets close (named, logged, worth survey data). Survey data
 * sells at any station: exploring pays.
 */

export type SiteState = 'signal' | 'known';

export interface ExploreSave {
  charted: string[];
  sites: Record<string, SiteState>;
  logs: { id: string; site: string }[];
  rumored: string[];
  regions: string[];
  survey: number;
}

/** How far the scanner picks up sites (as unknown signals). */
export const SCAN_RANGE = 6000;
/** Chunks this many steps from the player's are built; ones beyond UNLOAD are dropped. */
const LOAD = 1;
const UNLOAD = 2;
/** Survey data (credits) for discovering a site, per danger tier. */
const SITE_VALUE: Record<Site['kind'], number> = { derelict: 25, outpost: 30, well: 40, storm: 40, beacon: 50, lode: 30 };
const REGION_VALUE = 30;
const CHUNK_VALUE = 3;
/** Beacons mark every site within this range on the map. */
const BEACON_RANGE = 30000;
/** Wayfarer outposts share rumours of sites within this range. */
const RUMOR_RANGE = 25000;

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI'];
export const roman = (n: number) => ROMAN[n] ?? String(n);

export interface Bolt {
  from: Vec;
  to: Vec;
  life: number;
}

export class Explorer {
  charted = new Set<string>();
  sites = new Map<string, SiteState>();
  logs: { id: string; site: string }[] = [];
  rumored = new Set<string>();
  regions = new Set<string>();
  /** Unsold survey data, in credits. */
  survey = 0;
  /** Lightning in ion storms, for the renderer. */
  bolts: Bolt[] = [];
  /** Sites in the chunks built right now (anomaly effects and drawing). */
  active: Site[] = [];

  private loaded = new Set<string>();
  private timer = 0;
  private region: Region | null | undefined = undefined;
  private strikeIn = 3;
  private wellTick = 0;

  reset(): void {
    this.charted.clear();
    this.sites.clear();
    this.logs = [];
    this.rumored.clear();
    this.regions.clear();
    this.survey = 0;
    this.bolts = [];
    this.active = [];
    this.loaded.clear();
    this.region = undefined;
    this.timer = 0;
  }

  load(d: ExploreSave): void {
    this.reset();
    for (const c of d.charted) this.charted.add(c);
    for (const [id, s] of Object.entries(d.sites)) this.sites.set(id, s);
    this.logs = d.logs.filter((l) => logById(l.id));
    for (const r of d.rumored) this.rumored.add(r);
    for (const r of d.regions) this.regions.add(r);
    this.survey = d.survey;
  }

  save(): ExploreSave {
    return {
      charted: [...this.charted],
      sites: Object.fromEntries(this.sites),
      logs: [...this.logs],
      rumored: [...this.rumored],
      regions: [...this.regions],
      survey: Math.floor(this.survey),
    };
  }

  state(id: string): SiteState | undefined {
    return this.sites.get(id);
  }

  /** Known and signalled sites, for the map and the radar. */
  marked(): { site: Site; state: SiteState }[] {
    const out: { site: Site; state: SiteState }[] = [];
    for (const [id, state] of this.sites) {
      const site = siteById(id);
      if (site) out.push({ site, state });
    }
    return out;
  }

  get logsTotal(): number {
    return LOGS.length;
  }

  update(game: Game, dt: number): void {
    const p = game.player;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.4;
      this.stream(game);
      if (!p.dead) {
        this.chart(game);
        this.scan(game);
      }
    }
    if (!p.dead) this.anomalies(game, dt);
    for (const b of this.bolts) b.life -= dt;
    this.bolts = this.bolts.filter((b) => b.life > 0);
  }

  // --------------------------------------------------------------------------------- streaming

  /** Build the chunks around the player and drop the ones left behind. */
  private stream(game: Game): void {
    const [pcx, pcy] = chunkOf(game.player.pos);
    for (let dy = -LOAD; dy <= LOAD; dy++) {
      for (let dx = -LOAD; dx <= LOAD; dx++) this.loadChunk(game, pcx + dx, pcy + dy);
    }
    for (const key of [...this.loaded]) {
      const [cx, cy] = key.split(',').map(Number);
      if (Math.max(Math.abs(cx - pcx), Math.abs(cy - pcy)) > UNLOAD) this.unloadChunk(game, key);
    }
    this.active = [...this.loaded].map((k) => siteIn(...(k.split(',').map(Number) as [number, number]))).filter((s): s is Site => !!s);
  }

  private loadChunk(game: Game, cx: number, cy: number): void {
    const key = chunkKey(cx, cy);
    if (this.loaded.has(key)) return;
    this.loaded.add(key);
    // Entirely inside the Drift: nothing generated here.
    const c = chunkCenter(cx, cy);
    if (len(c) + CHUNK * 0.75 < DRIFT_EDGE) return;
    const content = buildChunk(cx, cy, (t) => !game.unlocked.has(t));
    game.rocks.push(...content.rocks);
    game.stations.push(...content.stations);
    // Derelicts in the blight and the graveyards are guarded until someone finds them: by their old crews, of a
    // sort, once the Rust is awake, and by Reaver salvagers before that.
    const site = siteIn(cx, cy);
    if (site?.kind === 'derelict' && this.state(site.id) !== 'known' && (site.region.biome === 'blight' || site.region.biome === 'boneyard') && site.tier >= 2) {
      const group = deepGroup(site.tier, game.flags.rustAwake ? 1 : 0);
      const ships = spawnGroup(game, group.templates, group.faction, site.pos, 250, 450, group.role);
      if (group.faction === 'reavers') staggerWingmen(ships, BALANCE.wingmanWait);
      for (const s of ships) s.roamer = true;
    }
    // From tier IV out, the Cartographers' sentinels still keep watch over their beacons until someone reaches
    // one. They hold their ground round it (see the sentinel role in ai.ts).
    if (site?.kind === 'beacon' && this.state(site.id) !== 'known' && site.tier >= 4) {
      const group = sentinelGroup(site.tier, true);
      const ships = spawnGroup(game, group.templates, group.faction, site.pos, 180, 420, group.role);
      for (const s of ships) {
        s.roamer = true;
        s.ai!.home = { ...site.pos };
      }
    }
  }

  private unloadChunk(game: Game, key: string): void {
    this.loaded.delete(key);
    game.rocks = game.rocks.filter((r) => r.chunk !== key);
    const site = siteIn(...(key.split(',').map(Number) as [number, number]));
    if (site?.kind === 'outpost' && game.dockedAt?.id !== site.id) {
      game.stations = game.stations.filter((s) => s.id !== site.id);
      freeStationArt(site.id);
    }
  }

  // --------------------------------------------------------------------------------- discovery

  private chart(game: Game): void {
    const p = game.player.pos;
    const tier = tierAt(p);
    const [cx, cy] = chunkOf(p);
    const key = chunkKey(cx, cy);
    if (tier > 0 && !this.charted.has(key)) {
      this.charted.add(key);
      this.survey += CHUNK_VALUE * tier;
      if (this.charted.size === 1) {
        game.msg('MOTH: Past the Drift. I\'m charting as we go: any station buys survey data, but my backups don\'t keep it. If we die, it dies with us.', '#8fe3ff');
      }
    }
    const region = regionAt(p);
    if (region?.id === this.region?.id && this.region !== undefined) return;
    const first = this.region === undefined;
    this.region = region;
    if (!region) {
      if (!first) game.msg('Back in the Drift. Haven is in range.', '#8fe3ff');
      return;
    }
    const info = BIOMES[region.biome];
    game.msg(`${region.name} · ${info.label} · Danger ${roman(region.tier)}`, info.color);
    if (!this.regions.has(region.id)) {
      this.regions.add(region.id);
      this.survey += REGION_VALUE * region.tier;
      if (!first) audio.sfx('quest_start');
    }
  }

  private scan(game: Game): void {
    const p = game.player.pos;
    let signals = 0;
    for (const site of sitesNear(p, SCAN_RANGE)) {
      const st = this.sites.get(site.id);
      if (st === 'known') continue;
      if (dist(site.pos, p) < site.radius) {
        this.discover(game, site);
        continue;
      }
      if (!st) {
        this.sites.set(site.id, 'signal');
        signals++;
      }
    }
    if (signals) {
      audio.sfx('comm');
      game.msg(`MOTH: ${signals > 1 ? `${signals} unknown signals` : 'An unknown signal'} on the scanner. Marked on the map.`, '#8fe3ff');
    }
  }

  private discover(game: Game, site: Site): void {
    this.sites.set(site.id, 'known');
    const info = SITE_INFO[site.kind];
    const value = SITE_VALUE[site.kind] * site.tier;
    this.survey += value;
    audio.sfx('blueprint');
    game.msg(`Discovered: ${site.name} (${info.label.toLowerCase()}) · +${value} cr survey data`, info.color);
    switch (site.kind) {
      case 'derelict': {
        const log = nextLog(new Set(this.logs.map((l) => l.id)), site.tier);
        if (log) {
          this.logs.push({ id: log.id, site: site.id });
          game.ui.dialogue.show([
            { speaker: 'MOTH', text: `Pulling what's left of the ${site.name.replace('Wreck of the ', '')}'s memory. One log survived: "${log.title}".` },
            { speaker: log.from, text: log.text },
            { speaker: 'MOTH', text: log.moth },
          ]);
        } else {
          game.msg('MOTH: Nothing left in its memory banks. Plenty left in its hull.', '#8fe3ff');
        }
        break;
      }
      case 'beacon': {
        const n = this.reveal(sitesNear(site.pos, BEACON_RANGE));
        game.ui.dialogue.show([
          { speaker: 'MOTH', text: `It's one of the old beacons. It's singing coordinates. ${n ? `${n} new place${n > 1 ? 's' : ''} marked on your map.` : 'Nothing we haven\'t already found.'}` },
        ]);
        break;
      }
      case 'well':
        game.msg('MOTH: Gravity well. Crystal in orbit, and something at the centre that will eat us. Stay out of the middle.', '#8fe3ff');
        break;
      case 'storm':
        game.msg('MOTH: Ion storm. Our shields won\'t hold a charge in there, and the lightning is not decorative.', '#8fe3ff');
        break;
      case 'lode':
        game.msg(`MOTH: Rich deposits. ${site.tier >= 2 ? 'Void glass, too. Haven pays very well for that.' : 'Fill the hold.'}`, '#8fe3ff');
        break;
      case 'outpost':
        game.msg(`MOTH: A Wayfarer outpost. They trade, they repair, and they buy maps.`, '#8fe3ff');
        break;
    }
  }

  /** Mark sites on the map as signals. Returns how many were new. */
  reveal(sites: Site[]): number {
    let n = 0;
    for (const s of sites) {
      if (this.sites.has(s.id)) continue;
      this.sites.set(s.id, 'signal');
      n++;
    }
    return n;
  }

  /** A Wayfarer outpost shares what it's heard (once): the nearest few places the player hasn't found. */
  rumors(game: Game, stationId: string): string | null {
    if (this.rumored.has(stationId)) return null;
    const st = game.station(stationId);
    if (!st) return null;
    this.rumored.add(stationId);
    const unknown = sitesNear(st.pos, RUMOR_RANGE)
      .filter((s) => !this.sites.has(s.id) && s.id !== stationId)
      .sort((a, b) => dist(a.pos, st.pos) - dist(b.pos, st.pos))
      .slice(0, 3);
    if (!unknown.length) return null;
    this.reveal(unknown);
    return unknown.map((s) => `${SITE_INFO[s.kind].label.toLowerCase()}`).join(', ');
  }

  /** Sell all survey data at a station. Returns the credits paid. */
  sellSurvey(game: Game): number {
    const paid = Math.floor(this.survey);
    if (paid <= 0) return 0;
    this.survey -= paid;
    game.cargo.credits += paid;
    return paid;
  }

  // --------------------------------------------------------------------------------- anomalies

  /** Inside a gravity well's pull or an ion storm. */
  inAnomaly(p: Vec): boolean {
    return this.active.some((s) => (s.kind === 'well' || s.kind === 'storm') && dist(s.pos, p) < s.radius);
  }

  private anomalies(game: Game, dt: number): void {
    const p = game.player;
    this.wellTick -= dt;
    const tick = this.wellTick <= 0;
    if (tick) this.wellTick = 0.5;
    for (const site of this.active) {
      if (site.kind === 'well') {
        const R = site.radius;
        // Pull everything that flies (and loose pickups) toward the centre.
        for (const s of game.ships) {
          if (s.dead || s.anchored) continue;
          const d = dist(s.pos, site.pos);
          if (d > R || d < 1) continue;
          // Never stronger than the ship's own engines: one that turns and burns always crawls back out (slowly, if
          // it's heavy). One that doesn't falls in, and the throat tears hulls.
          const pull = Math.min(240 * (1 - d / R) ** 1.4 + 20, s.stats.accel * 0.7);
          s.vel = add(s.vel, scale(norm(sub(site.pos, s.pos)), pull * dt));
          if (d < 110 && tick) {
            game.damageShip(s, 9 + site.tier * 2, null, s.pos);
            if (s.isPlayer) game.warn('well', 'MOTH: We are in the well\'s throat. Thrust out. Now.', '#ff9a5e', 4);
          } else if (s.isPlayer && d < R * 0.5) {
            game.warn('well-pull', 'MOTH: The well has us. Burn away from the middle and keep burning.', '#ff9a5e', 10);
          }
        }
        for (const pk of game.pickups) {
          const d = dist(pk.pos, site.pos);
          if (d < R && d > 1) pk.vel = add(pk.vel, scale(norm(sub(site.pos, pk.pos)), 120 * (1 - d / R) * dt));
        }
      } else if (site.kind === 'storm' && dist(p.pos, site.pos) < site.radius) {
        // No shields in an ion storm, and lightning now and then.
        p.shield = 0;
        game.warn('storm', 'Ion storm: shields down.', '#e0c060', 12);
        this.strikeIn -= dt;
        if (this.strikeIn <= 0) {
          this.strikeIn = rng.range(2.2, 5);
          const at = add(p.pos, fromAngle(rng.range(0, Math.PI * 2), rng.range(0, 420)));
          this.bolts.push({ from: add(at, fromAngle(rng.range(0, Math.PI * 2), rng.range(250, 500))), to: at, life: 0.35 });
          burst(game, at, '#fff3b0', 14, 160, 0.4, 2);
          audio.sfxAt('explode_small', at, 0.5);
          if (dist(at, p.pos) < 150) {
            game.damageShip(p, 10 + site.tier * 3, null, at);
            explosion(game, at, 1, p.vel);
          }
        }
      }
    }
  }
}

/** Everything the save keeps of exploring, for a fresh game. */
export function emptyExplore(): ExploreSave {
  return { charted: [], sites: {}, logs: [], rumored: [], regions: [], survey: 0 };
}
