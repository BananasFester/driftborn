# Driftborn on Godot

The game is being moved from Canvas 2D to Godot 4.8 for real lighting and heavier sound. The TypeScript game in `src/`
stays the live one until the Godot version can do everything it does. Until then the Godot version is a preview,
deployed next to it at `/godot/`.

**State: playable slice.** Fly, mine, and fight Reavers that keep coming, on PC and phones. Not ported yet: build mode,
stations, quests, the Deep, fleet, weapons other than blaster and cannon, saves.

**The plan:** (1) this slice, (2) try it on a real phone and decide, (3) the rest of the rules, (4) the rest of the art,
(5) the interface, (6) the rest of the sound and music, (7) switch over, carrying saves across.

## Commands

Godot 4.8 (Windows, self-contained) and its web export templates go in `.godot-tools/editor/` (gitignored), or point
`$GODOT` at another copy. Chrome is needed for baking and testing.

| Command | What it does |
|---|---|
| `node tools/godot/build.mjs` | Exports the web build to `public/godot/` (gitignored); then `npm run dev` serves it at `/godot/index.html` |
| `node tools/godot/drive.mjs [--touch] [--shots=folder]` | Plays the web build with real input for a minute and checks it: start, sound, flying, mining, a fight, turning the phone |
| `node tools/godot/play.mjs crowd --phone --cpu=4 [--shot=x.png]` | Frame times of a scripted scene (`fly`, `mine`, `fight`, `burst`, `crowd`, `title`), with the CPU slowed. `--software` imitates a weak graphics card, `--cap=30` low-power mode, `--gpu` times each pass, `--url=` tests the live page |
| `node tools/godot/parity.mjs 200` | The same fights in both versions, side by side. Run it after touching rules in either |
| `node tools/godot/bake.mjs [parts]` | Art and numbers from the TypeScript game into `godot/art/` and `godot/data/rules.json` |
| `node tools/godot/soundcheck.mjs out.wav`, then `audio/check_mix.py out.wav` | Renders a scripted minute through the mixer and measures it (loudness, phone speaker, panning, distance) |
| `.audio/venv/Scripts/python -I audio/port_sfx.py` / `port_music.py` | Builds the effects / the score into `godot/web/public/`, with reports in `.audio/build/port_sfx` and `port_music` |
| `.audio/venv/Scripts/python -I tools/godot/icon.py` | Draws the app icon in every size, and the loading page's emblem, into `godot/web/public/icons/` |

The deploy (`.github/workflows/deploy.yml`) fetches Godot with `tools/godot/setup.sh` (pinned checksums, cached) and
builds it before the game. If that fails, the game is deployed without `/godot/` and the run shows a warning.

## How it's put together

```
godot/
  main.gd        states (title, fly, lost), input, spawning, automatic quality
  src/sim/       the rules, with no drawing: ship, rock, sim (step), pilot (AI); tells `Events` what happened
  src/view/      show.gd turns events into light, particles, shake and sound; frame.gd owns the render passes;
                 ship_view, rock_view, lights, bursts, look (shared meshes, materials, textures)
  src/ui/        hud (every frame), status (a few times a second), sticks (touch)
  src/sound.gd   collects sounds and sends them to the page once a frame; judges how dangerous things are
  shaders/       one per kind of thing; `common.gdshaderinc` has the lighting
  web/           shell.html (loading page); public/ is copied next to the export: audio.js, sfx.json, music/, icons/, the app manifest, licenses.txt
```

- **Rules come from the TypeScript game.** Don't type module stats, layouts or balance into Godot: change them in
  `src/game/` and bake `rules`.
- **Light:** up to 32 lights sit in a small texture. Each vertex adds them up into a direction and a colour, and the
  pixel shader applies that to the normal map. A new effect only has to call `lights.flash` or `lights.add`.
- **Colour:** world shaders are unshaded and write `sqrt(linear) * 0.6`, so brightness past white survives in 8-bit
  targets. `screen.gdshader` adds bloom, distortion and tone mapping and undoes it.
- **Particles** are single MultiMesh instances holding up to 16 bits of debris, moved in the vertex shader. Nothing
  about them runs in GDScript after they're fired.
- **Quality** drops by itself (100, 75, 58, 45% of the resolution) when the frame rate stays under 50. It shrinks the
  page's canvas, because the full-screen passes are nearly all of the work (`play.mjs --gpu` times them) and the world
  itself about 5%. A drop that doesn't help is undone: iPhones in low-power mode run browsers at 30 fps whatever is
  drawn. The readout under the radar shows both numbers; tapping it (or F3) sends in another Reaver as a stress test.
- **Everything needs touch.** Sizes are in CSS pixels; `u` scales them to the screen. Check 844x390.

## Icon

MOTH, the ship's AI (off the *Lantern*), as an armoured warship with light burning through its seams, in front of an eclipse.
It's sculpted and lit in `tools/godot/icon.py`, with the hull plating from the baked art. Phones keep the icon a page had when
it was added to the home screen: remove it and add it again to see a new one. An iPhone's home-screen app has its own
storage, apart from Safari's, so the switch-over has to happen at the live game's address or saves are left behind.

## Sound

Godot's web audio can't filter or echo single sounds, so the page does it (`web/public/audio.js`, plain Web Audio) and
Godot's own driver is off. Desktop runs of the project are therefore silent.

- `sound.at(name, position, level, pitch)` for the world, `sound.ui(name)` for the cockpit. A new effect needs a builder
  and a level in `audio/port_sfx.py` and an entry in `EFFECTS` in `audio.js` (gain, gap, voices, reach, ducking).
- Distance makes a sound quieter, duller and more echoing; big blasts arrive late. Rocks nearby add hard echoes, a bad
  hit muffles everything for a moment, and losing the ship shuts the world out.
- Levels in `port_sfx.py` are measured as a phone speaker plays them (320 Hz and up), and the deep layers are held to
  6 dB above that. Compression flattens a blast, so each one is shaped afterwards with `fall`.
- The score is one 40 s loop in five layers playing in step: `bed` and `song` (alone), `tension` (someone's coming),
  `fight`, `fury` (outnumbered, badly hurt, or nearly won). They come in on the beat, and a fight opens and closes with
  a stroke. `MIX` in `audio.js` sets who is heard when; `Sound._judge` decides the danger.
- Volumes are read from the current game's Options (`driftborn.audio`).

## Things that cost time once

- Shader varyings can't be `out` arguments, and `return` isn't allowed in `vertex()` or `fragment()`.
- A 2D MultiMesh buffer is 16 floats per instance: 8 for the transform (the third column is free, read as
  `MODEL_MATRIX[2].xy`), 4 colour, 4 custom. Colour and custom arrive as half floats.
- Values out of untyped dictionaries need an explicit type (`var d: float = x.y`).
- `web/public/.gdignore` keeps Godot from importing the music as game assets.
- Browsers accept lifting a finger as a gesture for starting sound, but not putting one down.
- An iPhone's silent switch mutes Web Audio unless `navigator.audioSession.type` is `playback`.
- `viewport_set_render_direct_to_screen` gives a black picture on the web.
- Safari's engine runs on Windows: `npx playwright-core install webkit`. It draws the game, but has no audio.
