# Driftborn

A top-down space salvage game. Start as a derelict, build your ship module by module, mine, loot, fight pirates,
earn allies, and find out what's growing inside the Hollow.

**Play it:** https://bananasfester.github.io/driftborn/ (deployed automatically from `main` by GitHub Actions)

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
```

## Controls

| Input | Action |
|---|---|
| `W` / `S` | Thrust / reverse |
| `A` / `D` | Turn |
| Left mouse | Fire weapons (turrets aim at the cursor) |
| Right mouse | Mining laser: ore from asteroids, scrap from wrecks |
| `B` | Construction mode |
| `E` | Dock at a station |
| `J` | Journal: quests, faction standings, blueprints |
| Mouse wheel | Zoom |
| `Esc` | Pause / close panels |

Progress saves automatically when you dock and when you finish a quest.

## Status

**v0.1, Act I playable:** 11 story quests, 3 factions with reputation, 10 ship modules, mining, combat, loot,
blueprints, two stations, save/continue. See [docs/DESIGN.md](docs/DESIGN.md) for the design and roadmap.
