# Driftborn on Godot

The game is being moved from Canvas 2D to Godot 4.8 for real lighting and heavier sound. The TypeScript game in `src/`
stays the live one until the Godot version can do everything it does. Until then the Godot version is a preview,
deployed next to it at `/godot/`.

**State: playable slice.** Fly, mine, and fight Reavers, on PC and phones. Not ported yet: build mode, stations, quests,
the Deep, fleet, weapons other than blaster and cannon, saves.

Two things stand in for what's missing. `Patrol` sends the Reavers, since there's no map to find them on: one group at a
time, after at least 40 s of quiet and 15 s with the ship fully mended ("call a Reaver" under the radar, or F3, skips the
wait). And a full hold is sold on the spot, at the current game's prices, since there's nowhere to dock.

**The plan:** (1) this slice, (2) try it on a real phone and decide, (3) the rest of the rules, (4) the rest of the art,
(5) the interface, (6) the rest of the sound and music, (7) switch over, carrying saves across.

## Commands

Godot 4.8 (Windows, self-contained) and its web export templates go in `.godot-tools/editor/` (gitignored), or point
`$GODOT` at another copy. Chrome is needed for baking and testing.

| Command | What it does |
|---|---|
| `node tools/godot/build.mjs` | Exports the web build to `public/godot/` (gitignored); then `npm run dev` serves it at `/godot/index.html` |
| `node tools/godot/drive.mjs [--touch] [--iphone] [--shots=folder]` | Plays the web build with real input for a minute and checks it: start, sound, flying, mining, zoom, a fight, turning the phone. `--iphone` numbers the fingers like an iPhone |
| `node tools/godot/playthrough.mjs [--minutes=4] [--mouse] [--reckless]` | Plays on for minutes like a person and logs it: every fight, the quiet and the hull between them, whether MINE answered, the processor time a frame takes. Look at its `--shots` too: they showed bugs the log didn't. `--reckless` loses ships, to test starting again |
| `node tools/godot/play.mjs crowd --phone --cpu=4 [--shot=x.png]` | Frame times of a scripted scene (`fly`, `mine`, `fight`, `burst`, `crowd`, `title`), with the CPU slowed. `--software` imitates a weak graphics card, `--cap=30` low-power mode, `--gpu` times each pass, `--url=` tests the live page |
| `node tools/godot/parity.mjs 200` | The same fights in both versions, side by side. Run it after touching rules in either |
| `<godot> --headless --path godot -s test/session.gd -- poor 1` | Ten minutes of the preview in a few seconds, to check the pace of fights and repairs (aim, then a seed). `test/fights.gd` does single fights |
| `node tools/godot/bake.mjs [parts]` | Art and numbers from the TypeScript game into `godot/art/` and `godot/data/rules.json` |
| `node tools/godot/soundcheck.mjs out.wav`, then `audio/check_mix.py out.wav` | Renders a scripted minute through the mixer and measures it (loudness, phone speaker, panning, distance) |
| `.audio/venv/Scripts/python -I audio/port_sfx.py` / `port_music.py` | Builds the effects / the score into `godot/web/public/`, with reports in `.audio/build/port_sfx` and `port_music` |
| `.audio/venv/Scripts/python -I tools/godot/icon.py` | Draws the app icon in every size, and the loading page's emblem, into `godot/web/public/icons/` |

The deploy (`.github/workflows/deploy.yml`) fetches Godot with `tools/godot/setup.sh` (pinned checksums, cached) and
builds it before the game. If that fails, the game is deployed without `/godot/` and the run shows a warning.

## How it's put together

```
godot/
  main.gd        states (title, fly, lost), input, zoom, automatic quality, the rehearsal behind the loading page
  src/sim/       the rules, with no drawing: ship, rock, sim (step), pilot (AI), patrol (when Reavers come); tells
                 `Events` what happened
  src/view/      show.gd turns events into light, particles, shake and sound; frame.gd owns the render passes;
                 ship_view, rock_view, lights, bursts, look (shared meshes, materials, textures)
  src/ui/        hud (every frame), status and radar (ten times a second), sticks (touch); ink (shapes), words (text)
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
- **Quality** drops by itself (100, 75, 58, 45% of the resolution) when the frame rate stays under 56. It shrinks the
  page's canvas, because most passes cover the whole picture. (`play.mjs --gpu` times them, but not in a way that says
  much about a phone: a fast card gives the same times at four times the pixels, and the last pass includes waiting for
  the screen.) A drop that doesn't help is undone: iPhones in low-power mode run browsers at 30 fps whatever is drawn.
  The readout under the radar shows the frame rate, the resolution and the milliseconds of script in a frame.
- **Keep graphics calls few:** a phone's browser hands each one to another process. A fight took 5,300 a frame, now
  1,600. (What they cost on a real phone hasn't been measured.)
  - The display draws shapes with `box`, `mark` and `plate` (`hud.gd`), never Godot's `draw_circle`, `draw_arc`,
    `draw_polyline` or polygons: those cost a draw and new buffers each, every frame. All shapes share one shader
    (`ink.gdshader`) and go out in one draw; text goes through `write`, one draw per letter size, so stick to sizes in use.
  - `shell.html` answers the questions Godot and Emscripten put to the graphics chip. In Safari each of the 18 or so a
    frame waited for another process (`sendSync` in WebKit's `RemoteGraphicsContextGLProxyFunctionsGenerated.cpp`).
    It also has the engine draw straight into the canvas instead of a copy, and halves the rate of 120 Hz phone screens.
  - `item_buffer_size` in `project.godot` caps the rects and letters in one view at 2,048. Anything past that goes missing.
- **Nothing may be drawn for the first time in a fight.** Building a shader stops the game for a tenth of a second, so
  `Show.warm` draws one of everything and `main.gd` rehearses a fight behind the loading page. Add new effects to `warm`.
- **Zoom:** normal zoom shows 760 units from top to bottom on every screen, and the player can go from 0.55 to 2.4 times
  that (− and +, a pinch on one half of the screen, the wheel). It's kept in `driftborn.preview.zoom`.
- **Everything needs touch.** Sizes are in CSS pixels; `u` scales them to the screen. Check 844x390. When a button can't
  do its job, it has to say why (`show.warn`).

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
- Safari's engine runs on Windows: `npx playwright-core install webkit`. It draws the game, but has no audio, and it can't
  tell how fast the game is: an empty page only reaches 43 fps there. Compare script time per frame instead.
- Late frames in a test may only mean that this computer was busy: other programs have held a frame up for a second.
  Trust `playthrough.mjs`'s processor time a frame, which counts only the game's own work.
- `Show.sync` skips whatever is off screen, so it also has to hide it. A view that isn't updated stays where it was last
  seen (or at the world's origin, if it's new), as a ghost.
- **Finger numbers** (`InputEventScreenTouch.index`) start at 0 in Chrome, but iPhones hand out huge ones that can come
  out negative. Never use them as an index, or a number like -1 for "no finger": that broke MINE on a real phone while
  every test passed. `drive.mjs --iphone` covers it.
