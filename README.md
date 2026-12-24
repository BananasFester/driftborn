# Driftborn

A top-down space salvage game. Start as a derelict, build your ship module by module, mine, loot, fight pirates,
earn allies, and find out what's growing inside the Hollow.

**Play it:** https://bananasfester.github.io/driftborn/ (deployed automatically from `main` by GitHub Actions)

The same game with a new picture (real lighting, drawn by Godot) and new sound is at
https://bananasfester.github.io/driftborn/godot/ ([how it's built](docs/GODOT.md)). It starts from a copy of your save and
keeps its own from then on.

Works on PC (keyboard and mouse), phones and tablets (touch, in landscape). On a phone or tablet, use your
browser's **Add to Home Screen** for a fullscreen app with no browser bars. Saves are kept per device, and on
iPhone the home-screen app keeps its own save, separate from Safari's.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
```

With the dev server running, `tools/device.html?w=844&h=390` shows the game in a phone-sized frame with phone
settings (the touch layout and the lower-resolution art phones get). `tools/make-icons.sh` re-renders the app icons
from the game's own art.

## Controls

**Keyboard and mouse**

| Input | Action |
|---|---|
| `W` / `S` | Thrust / reverse |
| `A` / `D` | Turn |
| Left mouse | Fire weapons (turrets aim at the cursor) |
| Right mouse | Mining laser: ore from asteroids, scrap from wrecks |
| `B` | Construction mode |
| `E` | Dock at a station |
| `J` | Journal: quests, faction standings, blueprints |
| `C` | Cargo hold: jettison cargo to make room |
| Mouse wheel | Zoom |
| `Esc` | Pause / close panels |

**Touch**

| Input | Action |
|---|---|
| Left thumbstick (anywhere on the left half) | Fly: the ship turns toward the stick and thrusts as it lines up |
| Right thumbstick (anywhere on the right half) | Aim and fire, locking onto hostiles near your aim |
| `MINE` (hold) | Mining laser, locked onto the nearest rock or wreck in range |
| `DOCK` | Appears next to a friendly station |
| `⏏ Cargo` (top left) | Cargo hold: jettison cargo to make room |
| Top bar | Pause, journal, build, zoom, fullscreen (where the browser allows it) |
| Build mode | Tap a free cell to fit a module, tap a module twice to remove it |

The game switches between the two schemes on its own: touching the screen shows the touch controls, and using
the keyboard or a mouse hides them.

Progress saves automatically when you dock and when you finish a quest.

## Sound

An original score and sound effects, built from real instrument samples and recorded foley rather than
synthesizers, aiming for a dark, gritty sci-fi feel. There are six pieces:

- the main theme (horn, low strings and choir over war drums)
- two exploration pieces, with silence between them
- a combat piece that takes over when pirates close in
- a docking theme for Haven
- an eerie piece for the Hollow

Around thirty effects cover weapons, impacts, explosions, mining, engines, docking clamps, pickups, construction
and story moments, built from heavy metal, hydraulics, relays and radio static. **Options** (on the title screen
and in the pause menu) has Master, Music and Effects volume, the piece now playing, and a Next button. Sound
starts with your first tap or key press, as browsers require, and pauses when you switch away.

The sources are Python scripts in `audio/`, with the melodies written by hand in `audio/songs.py`; `CLAUDE.md`
explains how to rebuild them.

Credits: instrument samples and some effect recordings from
[GeneralUser GS](https://github.com/mrbumpy409/GeneralUser-GS) by S. Christian Collins; foley from Kenney's
[Impact Sounds](https://kenney.nl/assets/impact-sounds) and [RPG Audio](https://kenney.nl/assets/rpg-audio) (CC0).

## Status

**v0.1, Act I playable:** 11 story quests, 3 factions with reputation, 10 ship modules, mining, combat, loot,
blueprints, two stations, save/continue, music and sound. See [docs/DESIGN.md](docs/DESIGN.md) for the design and roadmap.
