# Driftborn: notes for Claude

Top-down 2D space game. TypeScript + Vite + Canvas 2D, no game engine, no runtime dependencies.
Design, story and roadmap live in `docs/DESIGN.md`. Keep it updated when adding content.

## Commands

- `npm run dev`: dev server
- `npm run typecheck`: `tsc --noEmit` (run after every change)
- `npm run build`: typecheck and bundle
- `tools/device.html?w=844&h=390` (dev server): the game in a phone-sized frame, forced into phone mode
- `tools/make-icons.sh`: re-render `public/icons/*` from the game's art with headless Chrome (needs the dev server)

In dev, `window.game` exposes the `Game` instance for console poking (for example `game.cargo.scrap = 500`).

## Architecture

```
src/
  core/      engine-agnostic utilities: vec math, seeded RNG, input, camera
    platform.ts  device class (coarse pointer = phone/tablet), ART_SCALE for sprite resolution, freeCanvas
  game/      simulation
    game.ts      Game: owns all state, the frame loop, player control, docking, inventory, save/load
    ship.ts      Ship + module grid + stats computed from modules (computeStats)
    modules.ts   MODULE definitions (stats, costs, weapon defs)  <- add new modules here
    templates.ts NPC ship layouts                                <- add new enemy designs here
    factions.ts  faction info + Reputation (hostility rules)
    ai.ts        NPC behaviour (raider / miner / guard / husk roles)
    combat.ts    weapons, projectiles, station turrets
    spawner.ts   population caps driven by story flags
    world.ts     sector generation (seeded): stations, POIs, rocks
    loot.ts, fx.ts, events.ts, save.ts, entities.ts, types.ts
  story/
    quests.ts    QuestManager + data types (objectives: collect/kill/build/dock/reach/reputation)
    act1.ts      Act I quest data                                <- add quests here (or a new file)
  render/        canvas drawing
    renderer.ts  world pass: draw order, particles, pickups, beams, projectiles, overlay
    shipArt.ts   procedural ship sprites: hull plating, per-module hardware, faction palettes,
                 grime pass, emissive layer, live turret heads / engine plumes / nav lights / damage
    rockArt.ts   lit asteroid + crystal sprites (height-field shading), broken-wreck sprites
    stationArt.ts  Haven and Gallows Rock, built from the rock and ship generators
    spaceArt.ts  tiling painted nebulae (blended by region), star layers, planets, sun, vignette
    glow.ts, noise.ts  glow/smoke sprites; seeded value noise, fbm, colour helpers
  ui/            DOM overlay: HUD, dialogue, build mode, station/journal/title screens
    touch.ts     touch controls: floating twin sticks (drawn on canvas), MINE/DOCK/top-bar buttons, portrait block
    controls.ts  current control scheme (device.touch), device-specific hint text, control lists, fullscreen
```

### Key conventions

- **Events drive quests.** Gameplay code emits `GameEvent`s on `game.bus`; `QuestManager.handle` consumes them. New objective types go in `story/quests.ts` (type + handling + `objectiveText`).
- **Quest `setup`** runs on quest start *and* on save-load for active quests. Spawn quest targets there and make it idempotent using `state.progress`. Tag spawned ships with `questTag`.
- **Story flags** (`game.flags`) gate spawner pressure and world state (`reaverPressure`, `rustAwake`, `act1Complete`).
- **Ship-local space:** +x is the bow. Module cells are `CELL` (20) world units apart. The core is at (0,0).
- **Art is procedural and cached.** Ship sprites are keyed by layout + style (`shipSprite`), rocks by id, stations by id, so generation cost is paid once. A new module type needs an entry in `MODULE_ART` (shipArt.ts). Faction looks live in `PALETTES`. Light comes from the upper left everywhere; keep new art consistent with that.
- **UI** panels are HTML strings with `data-action` buttons routed through `UI.action`. Panels pause the simulation (`game.paused`).
- **Every input path needs a touch equivalent.** PC uses keys and mouse (`core/input.ts` reads mouse pointer events only);
  touch goes through `ui/touch.ts`, and `Game.controlTouch` turns sticks into steering, aim assist and mining lock.
  Story text must not name keys directly: put a `{token}` in it and give the desktop and touch wording in `HINTS`
  (`ui/controls.ts`). Any UI text naming a key needs a touch variant (check `device.touch`). Panels must stay usable
  at 844x390 (phone landscape): test with `tools/device.html`.
- **Phones get lighter art.** Sprite resolution is multiplied by `ART_SCALE` and caches are smaller on coarse-pointer
  devices; evicted or one-off canvases are released with `freeCanvas` (iOS Safari has a hard canvas-memory cap).
  Rock sprites are rationed to one new sprite per frame (`artFrame`/`prefetchRocks`); keep new per-pixel generators
  off the per-frame path the same way.
- **Saving** is `localStorage` (`SAVE_KEY`). The world regenerates from a seed; only player, quests, rep, flags and unlocks persist. Bump `SaveData.v` on breaking changes.
- **Originality:** inspired by modular space ARPGs, but all names, factions, story and art must stay original.
