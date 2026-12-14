# Driftborn — Design Document

*Working title. Living document: update it as the game changes.*

## Pitch

You wake up inside the last intact chunk of a destroyed ship, with a sarcastic ship AI, a mining laser and nothing else.
Cut scrap from the wreckage, bolt it into a real ship, and claw your way into a sector run by miners and pirates
just as something far worse wakes up in the dark.

**Genre:** top-down 2D space action-RPG (salvage, modular ship building, faction reputation, story quests).
**Inspirations (mechanics only):** modular ship builders, open-sector space ARPGs, faction-reputation sandboxes.
All characters, factions, story and art are original.

## Design pillars

1. **From nothing to something.** The fantasy is growth: a derelict that becomes a warship. Every module the player bolts on should visibly change the ship and how it flies.
2. **Your ship is your character sheet.** No skill trees (yet): stats come from the modules you place and where you place them. Mass versus thrust, power budget, cargo versus guns.
3. **Factions remember.** Who you shoot, who you trade with and who you help changes who shoots back. Alliances are earned, and enemies can become partners.
4. **Story frames the sandbox.** A main storyline gives direction; side quests and emergent fights fill the space between.

## Core loop

```
 salvage/mine ──► build/upgrade ──► fight/explore ──► loot + reputation ──┐
      ▲                                                                   │
      └───────────────────── sell, buy blueprints, take quests ◄──────────┘
```

- **Mine** asteroids for ore and crystal, cut wrecks for scrap (hold right mouse, or hold MINE on touch). The laser
  carves chunks out of whatever it cuts: the pieces tumble away, ore streaks into the hold, and a mined-out rock
  breaks apart (a wreck into hull sections).
- **Build** (B): place modules on a grid attached to your core. Costs resources. Removing refunds 50%.
- **Fight**: turret weapons aim at the cursor. Every hit lands on a module, and a module shot to pieces breaks off
  (with anything that was attached through it). A ship dies when its core goes. Destroyed ships drop scrap,
  credits, sometimes blueprints. Shoot a raider's guns off and it's driven off: it runs for home and counts as
  beaten for quests ("Defeat 5 Reaver ships"), so there's no chasing it down. Quest targets fight to the end.
  NPC gunners are sloppier than you: they fire less often, scatter wider and lead a moving target badly, so
  flying around makes you a little harder to hit (and charging straight at them doubles the damage you take).
  Reaver packs send one ship in at a time: the others circle out of range until the one ahead dies, they're shot,
  or 15 s pass (30 s for the third). Few enough Reavers roam the sector that packs rarely meet you together
  (4 during Clipping Wings, 6 after, 10 after Act I): two packs at once is far harder than two in a row, because
  shot-off modules only come back at a station.
- **Repair**: once Cold Start is done, MOTH patches damaged modules a little at a time when nothing has hit you
  for 6 seconds (under a minute from half to full). Shot-off modules stay lost until you rebuild them: in build
  mode they show as ghosts you can refit for their usual cost (or drop from the design), and a station rebuilds
  them as part of the repair bill, at what their materials would fetch at market (patching is 1 credit per
  2 hit points). Dying restores the whole ship.
- **Core gun**: if every gun you fitted is shot off, MOTH fires the core's debris cutter instead (10 damage a
  second). Weak, but a disarmed ship is never helpless.
- **Dock** (E) at friendly stations: sell cargo, repair, buy blueprints, save.
- **Jettison** (C, or the Cargo readout on touch): dump cargo out of a full hold to make room. It's lost for good.
- **Reputation**: per-faction standing from -100 to 100. Hostile at -25 or lower, Allied at 50 or higher.

## Systems (current state)

### Ship modules

| Module | Role | Notes |
|---|---|---|
| Command Core | Bridge, small reactor (+12 power), weak jets | Always at 0,0; cannot be removed |
| Hull Frame | Cheap HP and structure | |
| Armor Plate | Heavy HP | Blueprint |
| Thruster | Thrust + turning | Speed = thrust ÷ mass |
| Cargo Hold | +40 cargo | |
| Mining Laser | Extracts resources | |
| Blaster | Fast, short-range turret | Unlocked by story |
| Mass Cannon | Slow, long-range, heavy hit | Blueprint |
| Shield Emitter | Regenerating damage absorption | Blueprint, story reward |
| Reactor | +14 power | Blueprint |

Rules: modules must touch the frame (edge-adjacent); the ship must stay connected; total power use cannot exceed generation;
the build grid is 11×11 around the core; you can't build with armed hostiles within 1,100m (ones whose guns have
been shot off don't count, so a disarmed ship can always fit a new gun).

Each module has its own hit points. A hit damages the module it lands on (shields soak damage first, for the whole
ship); at 0 the module breaks off and tumbles away, and so does anything cut off from the core with it. Stats come
from the modules still attached, so losing a thruster slows you and losing a reactor can leave you underpowered.
The ship dies when its core is destroyed. Your ship's design is kept: see Repair above. NPC gunners pick a module
of yours to aim at and switch every few seconds, so damage spreads over the ship rather than drilling to the core.

### Factions

| Faction | Starts | Relationships |
|---|---|---|
| **Miners Guild** | Neutral (0) | Enemies of the Reavers and the Rust. Home: Haven Outpost |
| **Ashen Reavers** | Hostile (-60) | Enemies of the Guild and the Rust. Home: Gallows Rock |
| **The Rust** | Always hostile | Enemy of everything. Spreads from the Hollow |
| **Wayfarers** | Neutral (0) | Enemies of the Reavers and the Rust. Drifters who keep small outposts out in the Deep |

- Killing a faction's ship: that faction −6 (Guild −15); its enemies +2.
- Shooting a non-hostile faction: −1 per hit, and they shoot back.
- Selling cargo at a station: +1 standing per 60 credits earned.
- **Allied:** that faction's ships defend you, and its stations pay 25% more and charge 20% less.
- **Pirate path (emergent):** grind the Reavers above −25 (by hunting Guild and Rust ships) and Gallows Rock opens for trade.

### Home: "The Drift"

The 14,000m-wide home sector, hand-placed, where Act I plays out. Key locations:

- **Graveyard Drift**: start area, the Lantern's debris (scrap and a hidden armor blueprint).
- **Haven Outpost**: Guild station; safe harbour with turrets.
- **Eastern Belt**: rich ore field, Reaver hunting ground.
- **Gallows Rock**: Reaver den. Hostile until you've earned their respect.
- **The Hollow**: a colossal wreck to the southwest. Source of the Rust.

There's no wall at the Drift's edge (7,800m from Haven, a faint dashed line): fly past it into the Deep.

### The Deep (open space)

Space beyond the Drift is endless and generated from the world seed (`game/universe.ts`), streamed in 5,000m
chunks around the player (`game/explore.ts`). Pillars: adventure, the unknown, discovery.

- **Regions**: space is divided into named regions (a Voronoi of jittered points 18,000m apart), each with a biome
  that sets its rocks, its sky and what lives there: asteroid shoals, crystal fields, wreck graveyards, storm veils,
  empty dark, and blighted space. Entering a new region names it ("Harrow Shoals · Asteroid shoals · Danger I").
- **Risk rises with distance**: the danger tier goes up every 15,000m from Haven (to VI), and roaming groups grow
  with it (`DEEP_REAVERS` / `DEEP_RUST` in spawner.ts). How many roam near you depends on the biome (the blight is
  worst, the empty dark nearly safe). Roamers keep to where they spawned (you can steer around them on the radar)
  and are culled once far behind you. No fuel: the pull home is risk, cargo and unsold survey data.

  | Tier | Reavers | Rust (once awake) | End of Act I ship wins (Reavers / Rust) |
  |---|---|---|---|
  | I | 1-2, scouts and a raider | a husk | 100% / 100% |
  | II | 1-3 | 1-2 husks | 100% / 100% |
  | III | 1-3, brutes join | 1-3, hulks join | 93% / 82% |
  | IV | 2-3 | 2-3 | 93% / 68% |
  | V | 2-4, raiders and brutes | 2-4 | 57% / 45% |
  | VI | 3-4, mostly brutes | 3-4, mostly hulks | 23% / 13% (a late 23-module ship: 95% / 78%) |

  The Rust stays in the Hollow until The Quiet Wreck wakes it; before that Reavers roam its country instead.
- **Sites**: at most one per chunk (42%). The scanner (6,000m) shows a site as an unknown signal (`?` on the radar,
  the map and the screen edge) until you fly close enough to discover it:
  - **Derelicts**: wrecks with salvage and a recovered log (16 logs, see Lore). In graveyards and the blight from
    tier II they're guarded until found: by Reaver salvagers, or by their old crews once the Rust is awake.
  - **Wayfarer outposts**: dock to trade, repair, buy a blueprint, sell survey data, and hear rumours (they mark
    nearby sites on your map). Each is drawn uniquely from its id.
  - **Gravity wells**: pull ships and loot in; the throat tears hulls. The pull is never stronger than a ship's own
    engines (70% of its thrust at most), so turning and burning always gets you out, slowly in a heavy ship. NPCs
    don't know that: lure them in. Crystal and Void Glass orbit them.
  - **Ion storms**: shields can't hold a charge inside, and lightning strikes.
  - **Cartographer beacons**: reveal every site within 30,000m.
  - **Rich lodes**: dense ore and crystal, and Void Glass.
- **Void Glass**: a rare violet crystal found only in the Deep (lodes, wells, crystal fields). Sells for 30.
- **Survey data**: charting new space, regions and sites earns survey data, worth more at higher tiers. Sell it at any
  station (Haven or an outpost). It's lost if you die (MOTH's backups don't hold it), so outposts are where you bank
  a trip. A ten-minute run out from the Drift earns about 350-2,000 cr.
- **Star map** (M, or tap the radar): every chunk you've flown through tinted by region, region names and danger,
  sites found and signals, stations and the quest waypoint. Drag to pan, wheel or pinch to zoom.
- The journal lists regions charted, sites found, unsold survey data, and every log recovered (reread them there).

### Lore: the recovered logs

Sixteen logs (`story/lore.ts`), unlocked in order as you find derelicts, some only at higher danger tiers. Threads:
the *Morning Bell* and the Lantern's convoy; Meridian Underwriters and "Asset R-7" (the sealed container); the
Cartographers who built the beacons; where the Rust came from; who the Wayfarers are; a Reaver quartermaster's
ledger. The last log, deep out, hints that MOTH and the Rust have met before. MOTH comments on each.

### Audio

Dark, gritty sci-fi: an orchestra in a cold hall (horns, low brass, low strings, choir, taiko and timpani), with
distorted guitar, tape saturation and a faint wind-and-static bed for grit. The cold and the eerie come from
celesta, music box, bowed glass and tremolo strings. Everything is rendered from real instrument samples and
recordings; there are no synth beeps.

| Piece | Plays | Character |
|---|---|---|
| Driftborn (main theme) | Title screen, then occasionally while exploring | D minor; a lone horn, then the full orchestra |
| Graveyard Drift | Exploring | A minor; sparse piano and celesta over drones |
| Cold Iron | Exploring | E minor; a pizzicato ostinato, cello theme, horn answer |
| Reaver Run | Hostiles within 1000 units; loops seamlessly | D Phrygian, 140 bpm; trombones, taiko, guitars, brass stabs |
| Haven | Docked | F major, 3/4; piano and cello, the one warm piece |
| The Hollow | Inside the Hollow | An E pedal under shifting chords; music box, bells, tremolo |

- **Exploration music** comes with 20–45 s of silence between pieces and doesn't repeat the last one.
- **Combat** fades in within half a second of hostiles arriving. It leaves after 6 s of calm, and the interrupted
  piece resumes where it stopped.
- **Stings** (quest start and completion, blueprint found, death, respawn) are not fanfares. They use low brass,
  distorted guitars and war drums on open fifths (no third, so never a cheery major), mixed with foley: a bolt
  slamming home, a burst of data chatter, the reprint machinery spooling up, a comm signal breaking up. They duck
  the music for their length.
- **Effects** are industrial: heavy metal, hydraulics, relays and radio static, driven hard. UI and story sounds
  are also bit-crushed. Weapons and explosions never are, and never use pitched laser sweeps, because both sound
  like an old arcade game. Those are layered like film sound instead: a recorded gunshot crack, a drum-and-punch
  boom, a broadband blast that darkens as it fades, a rolling roar and a tail of falling debris. A wreck cut apart
  groans, crunches and clatters. No bells, chimes or coin jingles.
- **World sounds** (other ships' fire, explosions, hits) are panned by screen position and fade out off screen.
- **Loops:** the engine hum follows thrust, and the mining laser crackles while it cuts rock.
- **Low-hull alarm:** sounds while under fire at below a quarter hull.
- **Options** has Master, Music and Effects volume (music defaults to 40%, well under the effects).

## Story

### Cast

- **The Captain** (player): survivor of the *Lantern*, a salvage hauler destroyed under mysterious circumstances.
- **MOTH**: the *Lantern*'s ship AI, now living in the command core. Dry, anxious, loyal. Comic relief and guide.
- **Ilsa Varga**: Foreman of Haven Outpost. Pragmatic, blunt, protective of her people.
- **The Rust**: a self-replicating nanite colony that grows inside dead ships and pilots them like shells.

### Act I: "Cold Start" (implemented)

1. **Cold Start**: wake up; cut 15 scrap from the wreckage.
2. **Learning to Walk**: fit two thrusters.
3. **Teeth**: MOTH rebuilds a blaster schematic; fit one.
4. **Uninvited Guests**: two Reaver scouts arrive; destroy them. The second hangs back out of range until the
   first goes down (or 40 s pass, or you shoot it), so the first fight is one at a time. Quest targets never flee.
5. **Signal in the Dark**: follow a beacon to Haven Outpost and dock.
6. **Earn Your Keep**: mine 40 ore for the Guild.
7. **Clipping Wings**: destroy 5 Reavers. Reward: shield blueprint. MOTH points out that a reactor (sold at Haven)
   would power a second blaster. Until this quest, Reavers roam as lone scouts; during it, in ones and twos
   (never two raiders); after it, in packs of up to three.
8. **The Quiet Wreck**: investigate the Hollow, where a Guild survey crew went silent.
9. **Rust**: the wreck wakes up. Destroy 4 Rust husks.
10. **Bad News Travels**: report to Ilsa.
11. **Common Cause**: reach Allied standing with the Guild. Reward: mass cannon blueprint. *End of Act I.*

### Act II: "Common Cause" (outline, not implemented)

- The Rust spreads: infected wrecks appear across the Drift, and the Rust starts converting destroyed ships of any faction.
- Ilsa wants the Reavers wiped out first; MOTH argues the Reavers are needed against the Rust.
- **Key choice:** broker a truce between the Guild and the Reavers (diplomacy and favour quests on both sides), or crush Gallows Rock with the Guild.
- Discovery: the *Lantern* wasn't destroyed by pirates. It was carrying a Rust sample under a corporate contract. MOTH has redacted memories.
- New sector(s) via a jump gate; a third faction appears (a corporate or naval power that wants the Rust as a weapon).

### Act III: "Driftborn" (outline)

- Assault on the Rust's heart inside the Hollow's core: a capital-ship-sized nanite "mother hull".
- Allied fleets join the final battle depending on Act II choices.
- MOTH's last secret: part of MOTH is Rust-derived, which is how the Captain survived the first attack.
- Endings vary with alliances and whether MOTH is trusted.

### Side quests (planned, not implemented)

The quest system already supports `arc: 'side'`. Ideas:

- **Bounty board** at stations: repeatable "kill X of faction Y" with scaling rewards.
- **Lost haulers**: escort or recover Guild cargo from Reaver ambush sites.
- **The Reaver who wants out**: a pirate defector asks for passage to Haven (escort, affects both standings).
- **MOTH's fragments**: find memory cores in special wrecks to piece together the *Lantern*'s last voyage (lore and Act II hooks).
- **Crystal fever**: a prospector's map leads to a hidden crystal field, which turns out to be guarded.
- **Ghost signal**: a distress call that's actually a Rust lure.

## Roadmap

**Next up**
- [x] Per-module damage and destruction (modules break off, along with anything cut off from the core)
- [x] Open space beyond the Drift: regions, sites, anomalies, Wayfarer outposts, lore logs, star map
- [ ] Deep-space quests: Wayfarer jobs, log-chain rewards (a Cartographer vault?), named Rust hives at tier V+
- [ ] Side-quest batch #1 and station bounty boards
- [ ] Wingmen: hire allied ships at Haven once Allied
- [ ] More weapons: missiles, flak, tractor beam; module rotation for directional weapons

**Later**
- [ ] Act II content (the Deep now gives it room: Meridian's people can come from out there)
- [ ] Captain progression (perks earned from story milestones)
- [ ] Ship blueprints: save/load your favourite layouts
- [ ] Station capture or outpost building
- [ ] Gamepad support

## Tech

TypeScript + Vite, HTML5 Canvas 2D, no engine. DOM overlay for UI. Save in `localStorage`.
See `CLAUDE.md` for architecture.
