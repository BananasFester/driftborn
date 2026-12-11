# Driftborn: notes for Claude

Top-down 2D space game. TypeScript + Vite + Canvas 2D, no game engine, no runtime dependencies.
Design, story and roadmap live in `docs/DESIGN.md`. Keep it updated when adding content.

## Commands

- `npm run dev`: dev server
- `npm run typecheck`: `tsc --noEmit` (run after every change)
- `npm run build`: typecheck and bundle

In dev, `window.game` exposes the `Game` instance for console poking (for example `game.cargo.scrap = 500`).

## Architecture

```
src/
  core/      engine-agnostic utilities: vec math, seeded RNG, input, camera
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
  render/        canvas drawing (renderer.ts = world pass, draw.ts = ships/rocks/stations)
  ui/            DOM overlay: HUD, dialogue, build mode, station/journal/title screens
```

### Key conventions

- **Events drive quests.** Gameplay code emits `GameEvent`s on `game.bus`; `QuestManager.handle` consumes them. New objective types go in `story/quests.ts` (type + handling + `objectiveText`).
- **Quest `setup`** runs on quest start *and* on save-load for active quests. Spawn quest targets there and make it idempotent using `state.progress`. Tag spawned ships with `questTag`.
- **Story flags** (`game.flags`) gate spawner pressure and world state (`reaverPressure`, `rustAwake`, `act1Complete`).
- **Ship-local space:** +x is the bow. Module cells are `CELL` (14) world units apart. The core is at (0,0).
- **UI** panels are HTML strings with `data-action` buttons routed through `UI.action`. Panels pause the simulation (`game.paused`).
- **Saving** is `localStorage` (`SAVE_KEY`). The world regenerates from a seed; only player, quests, rep, flags and unlocks persist. Bump `SaveData.v` on breaking changes.
- **Originality:** inspired by modular space ARPGs, but all names, factions, story and art must stay original.
