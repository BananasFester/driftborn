# Driftborn: notes for Claude

Top-down 2D space game. TypeScript + Vite + Canvas 2D, no game engine, no runtime dependencies.
Design, story and roadmap live in `docs/DESIGN.md`. Keep it updated when adding content.

A second version of the game, served at `/godot/`, has a new picture (Godot 4.8, `godot/`) and new sound (`src/godot/sound/`).
It runs the same rules, quests, saves and menus from `src/`, with stand-ins for what draws and plays (`src/godot/swaps/`).
Read `docs/GODOT.md` before working on it. A change to the rules or menus reaches both versions; a change to
`render/`, `game/fx.ts`, `ui/hud.ts`, `ui/starmap.ts` or `audio/audio.ts` usually needs one in its stand-in as well (check with
`node tools/godot/drive.mjs`), and after changing module or rock art run `node tools/godot/bake.mjs`.

## Commands

- `npm run dev`: dev server
- `npm run typecheck`: `tsc --noEmit` (run after every change)
- `npm run build`: typecheck and bundle
- `tools/device.html?w=844&h=390` (dev server): the game in a phone-sized frame, forced into phone mode
- `tools/make-icons.sh`: re-render `public/icons/*` from the game's art with headless Chrome (needs the dev server)
- `tools/fightsim.ts`: headless fight simulator for balance work. From the dev console:
  `sim = await import('/tools/fightsim.ts')`, then `sim.batch({ build: sim.BUILDS.m7, foes: 'pairs' }, 60)` for win
  rate and hull left (see the file's header for pilots, builds and foes). Reload the page after a code change first,
  and import it only once `window.game` is the game (until the game starts, it's the `<canvas id="game">`).
  For the Deep: `foes: 'deep', tier: 4, rust: 0.5` rolls a roaming group the way the spawner does, `foes: 'sentinels'`
  a beacon's guard, a template list with `faction: 'rust'` any group you like, and
  `sim.voyage({ build: sim.BUILDS.act1, seconds: 600 })` flies a long run out (discoveries, fights, deaths by cause).
  `sim.trial('lance')` is the end-of-Act-I frame with three of one weapon, for comparing weapons head to head.

- `node tools/trailer/record.mjs all` (dev server on port 5199, Chrome): renders the 60 s trailer from live gameplay to
  `tools/trailer/out/driftborn-trailer.mp4` (gitignored), H.264 + AAC, with no ffmpeg needed. Shots live in
  `tools/trailer/director.ts`, the music edit in `cut.json` (whole bars of the score), the soundtrack in `mix.py` (the
  `.audio` venv). `record.mjs stills 600 640 …` renders preview frames (it simulates every frame from the first to the
  last); `/tools/trailer/?play` plays the cut live, silently. Footage relies on `game.cinematic` (no labels or
  overlays) and `ART_BUDGET` (no stand-in rocks). Shots that hold a weapon's fire use `hold()`, which also keeps its
  turret from drawing recoil.

In dev, `window.game` exposes the `Game` instance for console poking (for example `game.cargo.scrap = 500`, or
`game.flags.charters = 1` to found a station; `game.bases` and `game.fleet` hold the player's stations and fleet),
`window.audio` the sound system (`audio.debug()` for its state, `audio.level()` for the output level in dBFS), and
`window.balance` the difficulty knobs from `game/balance.ts`, live (for example `balance.npcFireRate = 0.5`).
Import those from the console through these handles: after a hot update, `import('/src/...')` can return a second
copy of a module that the game doesn't use.

### Audio pipeline (Python, run from the project root)

- `.audio/venv/Scripts/python -I audio/render_music.py [slug ...]`: render the score (all pieces, or the named ones)
  to `public/audio/music/*.mp3` and regenerate `src/audio/musicData.ts`
- `.audio/venv/Scripts/python -I audio/render_sfx.py`: rebuild every effect into `public/audio/sfx.json`
- `audio/port_music.py [piece ...]` and `audio/port_sfx.py [effect ...]`: the same for the Godot version, into
  `godot/web/sound/` (the pieces are written in `audio/port_scores.py`; see `docs/GODOT.md`)

These need the gitignored `.audio/` folder (paths are in `audio/dsp.py`): a venv with numpy, scipy, matplotlib,
mido, pyloudnorm and soundfile; `sf/GeneralUser-GS.sf2`; the FluidSynth 2.x Windows build under `fluidsynth/`; and
Kenney's CC0 Impact Sounds and RPG Audio packs as `kenney-impact/` and `kenney-rpg/`. `audio/sf2_presets.py`
lists the soundfont's presets. You can't listen to the results, so check them by measurement instead: each run
writes reports and plots to `.audio/build/` (`<slug>/report.txt` with stem levels and the loudness curve,
`<slug>/<slug>.png`, `sfx/report.txt`, `sfx/waveforms.png`).

## Architecture

```
src/
  core/      engine-agnostic utilities: vec math, seeded RNG, input, camera
    platform.ts  device class (coarse pointer = phone/tablet), ART_SCALE for sprite resolution, freeCanvas
  game/      simulation
    game.ts      Game: owns all state, the frame loop, player control, docking, inventory, save/load
    ship.ts      Ship: design (the layout as built) + working and offline modules with their own HP, stats computed from
                 the working ones (computeStats), hit tests, damage (knock-out, pass-through), repair, hull class
    modules.ts   MODULE definitions (stats, costs, weapon defs, rarity; `station` modules)  <- add new modules here
                 refit levels (Mk II/III scaling, refitCost); `defOf(cell)` gives a fitted module's stats
    hulls.ts     hull classes (corvette/frigate/destroyer): build grid reach and refit cost; the station grid
    base.ts      PlayerBase: a station of the player's (an anchored Ship + a Station to dock at), storage,
                 refinery/drone income, upkeep, repair-bay aura, raids; charters and founding live in Game
    fleet.ts     Fleet: the player's own ships, orders (follow/engage/hold/home), formation slots, commission,
                 losses kept on file for rebuilds
    balance.ts   difficulty knobs: NPC gunnery (fire rate, scatter, lead), Reaver pack staging, field repair
    templates.ts NPC ship layouts, with stance (close/mid/long), elite flagships, brood ships  <- add new enemy designs here
    factions.ts  faction info + Reputation (hostility rules)
    ai.ts        NPC behaviour (raider / miner / guard / husk / carrier / sentinel), and the player's own: escort
                 (fleet ships), station (a station's guns), drone (a station's mining drone)
    combat.ts    weapons by kind (bolt, flak, rail, missile, beam), point defense, projectiles, station turrets
    mining.ts    mining laser contact: finds the cut surface, carves cuts, sparks/dust/nuggets, mined-out breakup
    spawner.ts   population caps driven by story flags
    world.ts     the Drift's generation (seeded): stations, POIs, rocks
    universe.ts  the Deep, pure generation from the seed: chunks, regions + biomes, danger tiers, sites, chunk contents
    explore.ts   Explorer: streams chunks in and out around the player, scanner/discovery, survey data, rumours,
                 anomaly effects (wells, storms); its state saves as `explore`
    loot.ts, fx.ts, events.ts, save.ts, entities.ts, types.ts
  story/
    quests.ts    QuestManager + data types (objectives: collect/kill/build/dock/reach/reputation)
    act1.ts      Act I quest data                                <- add quests here (or a new file)
    lore.ts      the derelict logs, in order (minTier gates the late ones)
  render/        canvas drawing
    renderer.ts  world pass: draw order, particles, pickups, beams, projectiles, overlay
    shipArt.ts   procedural ship sprites: hull plating, per-module hardware, faction palettes,
                 grime pass, emissive layer, live turret heads / engine plumes / nav lights / damage
    rockArt.ts   lit asteroid + crystal sprites (height-field shading), broken-wreck sprites; carves mining cuts
                 into them and cuts out the pieces that fly off
    pieces.ts    fixed pool of small canvases for pieces cut off rocks (reused round-robin)
    stationArt.ts  Haven, Gallows Rock and Wayfarer outposts (rolled from the id), from the rock and ship generators
    siteArt.ts   gravity wells, ion storms, beacons and lightning, drawn live (no sprites)
    spaceArt.ts  tiling painted nebulae (blended by region), star layers, planets, sun, vignette
    livery.ts    the player's paint presets (hull paint, glow, stripe), applied through repaintPlayer
    glow.ts, noise.ts  glow/smoke sprites; seeded value noise, fbm, colour helpers
  audio/
    audio.ts     the sound system: effects (sfx / sfxAt), engine and mining loops, music director (moods,
                 combat takeover), volume settings, iOS gesture unlock, pause when hidden
    musicData.ts generated by audio/render_music.py (titles, lengths, combat loop points)
  ui/            DOM overlay: HUD, dialogue, build mode, station/journal/title screens
    build.ts     build mode, for a `BuildTarget`: the player's ship, a fleet ship or a station (station palette)
    screens.ts   panel HTML: title, pause, journal, NPC station, your station (`baseHtml`), command panel
    starmap.ts   the star map panel (canvas; drag, wheel, pinch)
    minimap.ts   the player-centred radar (tap it for the star map)
    touch.ts     touch controls: floating twin sticks (drawn on canvas), MINE/DOCK/top-bar buttons, portrait block
    controls.ts  current control scheme (device.touch), device-specific hint text, control lists, fullscreen
```

### Key conventions

- **Events drive quests.** Gameplay code emits `GameEvent`s on `game.bus`; `QuestManager.handle` consumes them. New objective types go in `story/quests.ts` (type + handling + `objectiveText`).
- **Quest `setup`** runs on quest start *and* on save-load for active quests. Spawn quest targets there and make it idempotent using `state.progress`. Tag spawned ships with `questTag`.
- **Story flags** (`game.flags`) gate spawner pressure and world state (`reaverPressure`, `rustAwake`, `act1Complete`).
- **Balance:** tune fights in `game/balance.ts`, not per weapon: NPCs fire `npcFireRate` as often as the player with
  `npcScatter` times the spread, and lead a moving target imperfectly (they always allow for their own motion).
  Beams and missiles have their own knobs (`npcBeamError`, `npcBeamTrack`, `npcMissileTurn`).
  Groups are staged with `staggerWingmen` (ai.ts): each wingman circles out of range until the ship ahead of it dies,
  it's shot, or its wait runs out; long-stance ships go last. Reaver packs do this (`wingmanWait`), and so does Uninvited Guests. Pack sizes by
  story stage are in `reaverPack` (spawner.ts). Quest targets (`questTag`) never flee; other raiders are driven off once their guns
  are knocked out (`Ship.routed`: they run, and count as a kill for quests the moment it happens). With per-module damage a ship with one gun can be disarmed in a few hits, which is why the player's
  core fires a weak gun (`CORE_GUN`) when all theirs are gone.
  Check a balance change by simulating the fight rather than by feel, with `tools/fightsim.ts`: compare win rates
  and hull left before and after, for good, average and poor aim.
- **Ship-local space:** +x is the bow. Module cells are `CELL` (20) world units apart. The core is at (0,0).
- **Module stats come from `defOf(cell)`** (or `moduleDef(type, mk)`), which applies the module's refit level;
  `MODULES[type]` is the Mk I base, fine for names, costs, rarity and "is it a weapon". Rebuild and refund prices
  use `fittedCost`, which counts refits. A weapon's `kind` picks its behaviour in `fireModule`, `updateProjectiles`
  and `updateBeams` (combat.ts): a new kind goes there, with a `sound`, a `MODULE_ART` entry and a turret head
  (`newHead`, shipArt.ts). Beams are drawn from `game.beams`, rebuilt every frame (entries with `life` linger).
  Missile splash spreads a hit's damage over nearby modules; it never adds to it. Check a new weapon against the
  others with `sim.trial` before shipping it, and a new enemy design with `sim.damageTaken` and a 1v1 `sim.batch`.
- **Art is procedural and cached.** Ship sprites are keyed by layout + style (`shipSprite`), rocks by id, stations by id, so generation cost is paid once. A new module type needs an entry in `MODULE_ART` (shipArt.ts). Faction looks live in `PALETTES`; the player's paint is `game.livery` (`setLivery`), and `repaintPlayer` drops their cached sprites. Light comes from the upper left everywhere; keep new art consistent with that.
  Mining carves rocks: each cut is a `Scar` on the `Rock`, cut out of the cached sprite (and replayed if the sprite
  is regenerated), and the cut-out material flies off as a `piece` particle from the `render/pieces.ts` pool. The
  laser stops at `Rock.profile`, the surface read from the sprite the first time a laser touches the rock and
  lowered by every cut.
- **UI** panels are HTML strings with `data-action` buttons routed through `UI.action`. Panels pause the simulation (`game.paused`).
  Settings belong in Options (`optionsHtml`, reachable from the title screen and the pause menu); the volumes persist
  in `localStorage` (`driftborn.audio`, versioned).
- **Keys:** B build, E dock, J journal, M map, C cargo, F command (fleet orders, stations; FLEET on touch), Esc/P pause.
- **Every input path needs a touch equivalent.** PC uses keys and mouse (`core/input.ts` reads mouse pointer events only);
  touch goes through `ui/touch.ts`, and `Game.controlTouch` turns sticks into steering, aim assist and mining lock.
  Story text must not name keys directly: put a `{token}` in it and give the desktop and touch wording in `HINTS`
  (`ui/controls.ts`). Any UI text naming a key needs a touch variant (check `device.touch`). Panels must stay usable
  at 844x390 (phone landscape): test with `tools/device.html`.
- **Phones get lighter art.** Sprite resolution is multiplied by `ART_SCALE` and caches are smaller on coarse-pointer
  devices; evicted or one-off canvases are released with `freeCanvas` (iOS Safari has a hard canvas-memory cap).
  Rock sprites are rationed to one new sprite per frame (`artFrame`/`prefetchRocks`); keep new per-pixel generators
  off the per-frame path the same way.
- **Every event gets a sound.** Use `audio.sfx(name)` for the player's own actions and UI, and
  `audio.sfxAt(name, worldPos, vol)` for anything happening out in the world: it pans by screen position and fades
  out off screen. A new sound needs a builder in `ONESHOTS` (`audio/render_sfx.py`), its name in the `Sfx` type and
  an entry in `SFX` in `src/audio/audio.ts` (level, minimum repeat gap, pitch spread, music ducking), then a rebuild.
  Sounds are made from recordings (foley and the soundfont's recorded effects) or the soundfont orchestra, never
  oscillators. Keep them dark and gritty: no bells, celesta, harp, chimes or major-key fanfares (stings sit on open
  fifths). The soundfont's effect samples render about 20 dB below Kenney's foley, so pass sources through `nz()`
  before layering or they vanish; check every new effect in `.audio/build/sfx/waveforms.png`.
  Weapons and explosions get no pitched sweeps and no bit-crush (both read as an 80s arcade game): layer them from
  the `crack`, `boom`, `wnoise` + `darken` and `crackle` helpers. The soundfont's Explosion and Gun Shot samples
  have almost nothing above 4 kHz, so they only work as body under those broadband layers.
- **Music** follows `Game.audioFrame()`: a mood (title, explore, docked, hollow) picks the piece, and hostiles
  within 1000 units bring in the looping combat piece over it. Pieces are written by hand in `audio/songs.py`
  (`NOTE:beats` melodies, chord charts, a per-section dynamics map); `render_music.py` checks every bar's length and
  that long strong-beat notes fit the chord.
- **The Deep is generated, not stored.** Everything beyond the Drift comes from `universe.ts` as a pure function of
  chunk coordinates (cached), so a chunk can be dropped and rebuilt identically. Rocks and outposts carry the chunk
  key (`Rock.chunk`) and are removed when it streams out (two chunks away); never keep references to them.
  Only what the player learned persists (`explore`: charted chunks, site states, logs, rumours, survey value).
  Ships spawned out there are `roamer`s: the Drift's caps ignore them and they're culled 9,000m behind the player.
  New site kinds need an entry in `SITE_INFO`, content in `buildChunk`, a discovery line in `Explorer.discover`,
  and art (siteArt.ts) if they aren't rocks or a station. Discovery sounds reuse `comm`, `blueprint`, `quest_start`.
- **Saving** is `localStorage` (`SAVE_KEY`). The world regenerates from a seed; only player (design with refit levels,
  module states, hull class, ship name, livery), quests, rep, flags (charters held), unlocks, exploration, the
  player's stations (`bases`) and fleet persist (save v3). New optional fields need no
  version bump: load them with a default.
  On a breaking change, bump `SAVE_VERSION` and add a step to `MIGRATIONS` (save.ts) that upgrades the previous
  version, so players keep their progress.
- **Module damage:** `Ship.design` is the layout as built (build mode edits it, saves keep it). Every designed module
  is always on the ship: `Ship.modules` are the working ones (everything functional reads these: guns, miners, bays,
  stats) and `Ship.offline` the knocked-out ones (`down`), which are still hit, drawn and hold cargo. `ship.parts` is
  both, for hit tests; `partAt` / `holds` look across both, `moduleAt` only at working ones. A module at 0 hp goes
  offline; a hit on an offline module passes inward towards the core at `BALANCE.passThrough`; `heal` brings one
  back online at `BALANCE.onlineAt`. The core (always the cell at 0,0) dying kills the ship, except an `anchored`
  station's hub, which holds at 1 hp. `ship.hull` sums every part's HP and `stats.maxHull` counts the whole design.
  Damage goes through `game.damageShip(ship, amount, from, at)` with the module hit (or a contact point); never
  change module lists directly outside `Ship`'s methods (`fit`, `unfit`, `refit`, `restore`, `heal`, `repairWith`,
  `setAttached`). Saves store `saveState()` (hp, `off`).
- **The player's side:** fleet ships, stations and drones are `faction: 'player'` ships that aren't `isPlayer`.
  Their kills count as the player's (`by.faction === 'player'`), they drop no loot, and a lost fleet ship goes to
  `fleet.lost`. A station is `anchored`: it never moves, collisions push only the other ship, wells don't pull it,
  and its Station entry (`Station.hulk`) is skipped by station art and projectile/beam station checks (rounds hit the
  hulk's modules instead). Docked at your own station, `game.funds` / `canAfford` / `pay` / `receive` pool the hold
  with the station's storage. New station modules: `station: true` in MODULES, an entry in `STATION_ORDER`, art in
  `MODULE_ART`, and behaviour in `PlayerBase.update` (read counts with `base.count(type)`, working modules only).
- **Originality:** inspired by modular space ARPGs, but all names, factions, story and art must stay original.
