# Driftborn on Godot

The same game with a new picture and new sound. The rules, quests, saves and menus are the TypeScript in `src/`; Godot 4.8
paints the world with real lighting, and a new mixer in the page plays a new score and new effects. It's deployed next to
the live game, at `/godot/`, and keeps its own save there (the first time, a copy of the live game's).

**Why not all of it in Godot?** The first version ported the rules to GDScript. That would have meant writing the whole game
twice and keeping both the same. Now one set of rules runs in both versions, saves carry over by themselves, and a phone has
less to do: the browser compiles TypeScript, while GDScript runs in an interpreter. The price: this can't become a
standalone Godot app without that rewrite.

**Left to do:** switch over, by serving this version at the live game's address. It has to be the same address, because an
iPhone's home-screen app has storage of its own.

## Commands

Godot 4.8 (Windows, self-contained) and its web export templates go in `.godot-tools/editor/` (gitignored), or point
`$GODOT` at another copy. Chrome is needed for baking and testing.

| Command | What it does |
|---|---|
| `node tools/godot/build.mjs [--page]` | Builds both halves into `public/godot/` (gitignored); then `npm run dev` serves it at `/godot/index.html`. `--page`: only the TypeScript half, in a second |
| `node tools/godot/drive.mjs [--shots=folder]` | Does everything answer? Real input, thumbs and mouse, in four browsers at once |
| `node tools/godot/playthrough.mjs [chapter ...] [--mouse] [--shots=folder]` | Plays chapters of the story for minutes, like a person, and tells how it went: fights, repairs, what didn't answer, the frame rate. Look at the pictures too: they show what a log doesn't |
| `node tools/godot/same.mjs` | Do both versions still play the same? Compares the world they make and 200 fights of four kinds, in a minute and a half |
| `node tools/godot/look.mjs --run=tools/godot/scenes.mjs --only=fight,storm,... --out=folder` | Pictures of staged scenes, on a computer or a phone (`--phone`). `--run` takes scenes of your own too |
| `node tools/godot/bake.mjs [parts]` | Turns the module and rock art in `src/render/` into textures with real shape, in `godot/art/`. Run it after changing that art |
| `node tools/godot/soundcheck.mjs out.wav [--parade]`, then `audio/check_mix.py out.wav` | Renders a scripted minute, or every effect in turn, through the mixer and measures it |
| `.audio/venv/Scripts/python -I audio/port_sfx.py [effect ...]` / `port_music.py [piece ...]` | Builds the effects / the score into `godot/web/sound/`, with reports and plots in `.audio/build/` |
| `.audio/venv/Scripts/python -I tools/godot/icon.py` | Draws the app icon in every size, and the loading page's emblem |

The deploy (`.github/workflows/deploy.yml`) fetches Godot with `tools/godot/setup.sh` (pinned checksums, cached) and
builds it before the game. If that fails, the game is deployed without `/godot/` and the run shows a warning.

## How it's put together

```
src/godot/        the page (its own Vite build, vite.godot.config.ts)
  main.ts         starts the game and the engine
  page.ts         what the page does for the engine: resolution, frame pace, answers that would make Safari wait
  live.ts         the game (extends Game): a camera that suits the new picture, and hits reported to the show
  swaps/          stand-ins for files of the live game, by the same names: renderer, shipArt, rockArt, stationArt, fx, hud,
                  screens, starmap, audio. The build puts them in place of the originals; everything else is the live game's
  link.ts         steps the game once a frame and packs what there is to draw into one buffer
  picture.ts      what a picture is made of: hulls, rocks, particles, lights, beams. Three of them:
    show.ts         the flight: turns what happens into light, fire, debris and shake
    title.ts        the scene behind the title
    yard.ts         the slipway behind build mode
  hulls.ts, views.ts, places.ts, stations.ts, rocks.ts     ships, stations, wrecks and rocks as meshes, and their state
  bursts.ts, lights.ts, sky.ts, bodies.ts                  particles, lights, nebula colours, planets
  ink.ts, markers.ts, radar.ts                             names, bars, arrows and sticks over the world; the radar
  dress.ts, look.css, index.html                           the panels' new looks, and the loading page
  sound/          mixer (effects, loops, echo), score (the music), ears (listens to the game), files
godot/
  main.gd         asks the page for a frame and hands its parts on
  src/view/       stage (render passes), scene (batches and meshes), look (textures, materials)
  shaders/        one per kind of thing; common.gdshaderinc has the lighting
  art/            baked textures, and art.json, which says what is where in them
  web/            public/ is copied into the build (icons, manifest, licenses); sound/ is what the page plays
tools/godot/      building, baking and testing
```

- **One buffer a frame.** Godot's main script calls `link.frame()` and gets floats: a header, then sections it passes to the
  graphics chip without looking inside. `link.ts` and `main.gd` / `scene.gd` read the same layout: change them together.
- **The show only watches.** Once a frame `show.ts` compares the world with what it drew last. What can't be seen that way
  (what hit whom, and where) comes from the stand-ins and `Live.damageShip`. The rules don't know any of it is there.
- **A stand-in** exports the same names as the file it replaces; `export * from` the original keeps what doesn't change. Imports
  made from inside `swaps/` get the original. Beware: code outside `src/godot/` is type-checked against the original and only
  gets the stand-in when it runs. If the live game starts using something new from one of these files, the page's build stops
  at a missing export, but a missing method only shows when it's called.
- **What changes every frame** (lights, damage, mining cuts) reaches the shaders in one small texture, `frame_data`. A shader may
  read at most seven textures, that one included: Godot keeps its shared values (the clock, the number of lights) in slot 8, and a
  shader with more would read them out of a picture. `build.mjs` counts.
- **Light:** up to 32 lights. Each vertex adds them up into a direction and a colour, and the pixel shader applies that to the
  normal map. A new effect only has to call `lights.flash` or `lights.add`.
- **Colour:** world shaders are unshaded and write `sqrt(linear) * 0.6`, so brightness past white survives in 8-bit targets.
  `screen.gdshader` adds bloom, distortion and tone mapping and undoes it.
- **Hulls** are one mesh each, built once per layout. Damage, heat, recoil and turrets come from `frame_data`. New modules
  need art in `MODULE_ART` (`src/render/shipArt.ts`) as before, then a bake.
- **Particles** are MultiMesh instances holding up to 16 bits of debris each, moved in the vertex shader.
- **Quality** drops by itself (100, 75, 58, 45% of the resolution) when the frame rate stays under 56 (`pace.ts`), because most
  passes cover the whole picture. A drop that doesn't help is undone: iPhones in low-power mode run browsers at 30 fps
  whatever is drawn. While a menu is open or somebody talks, a third of the frames are drawn (`Link.frame`).
- **Keep graphics calls few:** a phone's browser hands each one to another process. That's why everything is batched, and why
  all shapes and letters over the world share one draw.
- **Nothing may be drawn for the first time in a fight.** Building a shader stops the game for a tenth of a second, so
  `link.ts` has one of everything drawn behind the loading page (`REHEARSAL`). A new shader or batch has to be in there.
- **Zoom:** normal zoom shows 760 units from top to bottom on every screen, and the player can go from 0.55 to 2.4 times that
  (− and + on the screen or the keyboard, a pinch on one half of the screen, the wheel; `zoom.ts`).

## Textures (`godot/art/`)

| Texture | R, G, B, A |
|---|---|
| `module_color`, `kit_color` | neutral colour, coverage |
| `module_shape`, `kit_shape` | normal x and y, height / 8 units, occlusion |
| `module_mask`, `kit_mask` | base, paint, second paint, gloss (0.86 and up is glass) |
| `module_glow`, `kit_glow` | trim, windows, engine, the part's own light |
| `plating`, `rock_detail` | normal x and y, tone, cavity |
| `grime` | patches, streaks, scratches, chips |
| `rock_shape` | normal x and y, height, distance to the edge |
| `rock_surface` | tone, ore vein, occlusion, crystal |
| `smoke` | normal x and y, density, wisps |
| `nebula` | clouds, filaments, dust, a second field of clouds |
| `stars` | colour, twinkle |

`module_*` are the ships' modules, `kit_*` the parts stations and beacons are made of.

## Sound

Godot's web audio can't filter or echo single sounds, so the page does it all with plain Web Audio, and Godot's own driver is
off.

- **Effects:** `audio.play(name, { at, level, pitch })`. A new one needs a builder and a level in `audio/port_sfx.py` and an entry
  in `EFFECTS` in `sound/mixer.ts` (gain, gap, voices, reach, ducking). The rules' own calls (`sfx`, `sfxAt`) are translated in
  `swaps/audio.ts`; hits are described by `struck`, which knows what hit and how hard.
- **Distance** makes a sound quieter, duller and more echoing; big blasts arrive late. Rocks nearby add hard echoes, the Hollow is
  a cavern and a dock a hangar. A bad hit muffles everything for a moment, and losing the ship shuts the world out.
- **Loops** (engines, other ships, a missile on its way, stations, storms, wells) are asked for every frame by `ears.ts`; one that
  isn't asked for again fades and is let go.
- **The score:** six pieces, written in `audio/port_scores.py`. Each is a loop in layers playing in step: `bed`, two tunes that take
  turns (`song`, `song2`), `tension` (someone's coming), `fight` and `fury` (it's going badly, or it's a big one). Drums come in on
  the beat; a fight opens and closes with a stroke. `Ears.judge` decides the danger, `MIX` in `score.ts` who is heard when, and
  `Director` which piece: the place's own first, then others, with silence between them. At most five layers are in memory.
- **Levels** in `port_sfx.py` are measured as a phone speaker plays them (320 Hz and up), and the deep layers are held to 6 dB above
  that. Compression flattens a blast, so each one is shaped afterwards with `fall`.
- Effects with notes in them (`tuned`) are shifted into the key of the piece that's playing.

## Icon

MOTH, the ship's AI (off the *Lantern*), as an armoured warship with light burning through its seams, in front of an eclipse.
It's sculpted and lit in `tools/godot/icon.py`, with the hull plating from the baked art. Phones keep the icon a page had when
it was added to the home screen: remove it and add it again to see a new one.

## Things that cost time once

- Shader varyings can't be `out` arguments, `return` isn't allowed in `vertex()` or `fragment()`, and built-ins such as `COLOR`
  can't be used in helper functions.
- **Canvas items made with `RenderingServer` need a draw index** (`Scene._next`). Without one they all have index 0, and Godot
  sorts equal ones into any order once there are more than 16: rocks ended up on top of ships.
- **A shader loop whose length comes from data needs a fixed ceiling with a `break`** (`MOST_LIGHTS`). One wrong number without it
  hung the graphics chip and took the page down.
- A 2D MultiMesh buffer is 16 floats per instance: 8 for the transform (the third column is free, read as
  `MODEL_MATRIX[2].xy`), 4 colour, 4 custom. Colour and custom arrive as half floats.
- Glowing layers in the world view use `blend_premul_alpha` with alpha 0, not `blend_add`: the view is transparent.
- `viewport_set_render_direct_to_screen` gives a black picture on the web.
- `page.ts` changes `devicePixelRatio` for the engine. Anything with a 2D canvas of its own has to use `ratio()`.
- Safari's engine runs on Windows: `npx playwright-core install webkit`. It draws the game, but has no audio, and it can't
  tell how fast the game is: an empty page only reaches 43 fps there. Compare script time per frame instead.
- Late frames in a test may only mean that this computer was busy. Trust the script's time per frame, and repeat a reading.
- Browsers accept lifting a finger as a gesture for starting sound, but not putting one down. An iPhone's silent switch
  mutes Web Audio unless `navigator.audioSession.type` is `playback`.
- **Finger numbers** start at 0 in Chrome, but iPhones hand out huge ones that can come out negative. Never use them as an
  index, or a number like -1 for "no finger": that broke MINE on a real phone while every test passed. The test's fingers are
  numbered like an iPhone's now (`FINGERS` in `hands.mjs`).
- `Input.dispatchTouchEvent` wants every finger for `touchStart` and `touchMove`, but only the one that lifts for `touchEnd`.
- iPhones can't go full screen in Safari, and in landscape they lose 59 points left and right to the notch
  (`safe-area-inset`).
