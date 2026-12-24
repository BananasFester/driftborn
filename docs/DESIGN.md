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
- **Fight**: turret weapons aim at the cursor (missiles lock onto the hostile nearest it). Every hit lands on a module, and a module shot to 0 is
  knocked offline: it stays on the ship, scorched and smouldering, and does nothing until it's patched. A hit on an
  offline module carries on into the module behind it (towards the core) at half strength. A ship dies when its core goes. Destroyed ships drop scrap,
  credits, sometimes blueprints. Knock a raider's guns out and it's driven off: it runs for home and counts as
  beaten for quests ("Defeat 5 Reaver ships"), so there's no chasing it down. Quest targets fight to the end.
  NPC gunners are sloppier than you: they fire less often, scatter wider and lead a moving target badly, so
  flying around makes you a little harder to hit (and charging straight at them doubles the damage you take).
  Reaver packs send one ship in at a time: the others circle out of range until the one ahead dies, they're shot,
  or 15 s pass (30 s for the third). Missile boats and other long-range ships go in last. Few enough Reavers roam the sector that packs rarely meet you together
  (4 during Clipping Wings, 6 after, 10 after Act I): two packs at once is far harder than two in a row, because
  knocked-out modules only come back once the shooting stops.
- **Repair**: once Cold Start is done, MOTH patches damaged modules a little at a time when nothing has hit you
  for 6 seconds (under a minute from half to full), knocked-out ones included: each comes back online once it's
  patched to 35% of its hit points. A station patches everything at once for 1 credit per 2 hit points (free at a
  station of yours with a repair bay). Dying restores the whole ship.
- **Core gun**: if every gun you fitted is knocked out, MOTH fires the core's debris cutter instead (10 damage a
  second). Weak, but a disarmed ship is never helpless.
- **Dock** (E) at friendly stations: sell cargo, repair, buy blueprints, save.
- **Jettison** (C, or the Cargo readout on touch): dump cargo out of a full hold to make room. It's lost for good.
- **Command** (F, or FLEET on touch): fleet orders, your fleet and stations, and deploying a station charter.
- **Reputation**: per-faction standing from -100 to 100. Hostile at -25 or lower, Allied at 50 or higher.

## Systems (current state)

### Ship modules

| Module | Kind | Rarity | Role | Where from |
|---|---|---|---|---|
| Command Core | frame | | Bridge, small reactor (+12 power), weak jets | Always at 0,0; cannot be removed |
| Hull Frame | frame | common | Cheap HP and structure | Start |
| Armor Plate | frame | common | Heavy HP | Graveyard Drift, Haven, drops |
| Cargo Hold | frame | common | +40 cargo | Start |
| Thruster | drive | common | Thrust + turning (speed = thrust ÷ mass) | Start |
| Reactor | drive | common | +14 power | Haven, drops |
| Mining Laser | system | common | Extracts resources | Start |
| Shield Emitter | system | common | Regenerating damage absorption, whole ship | Story reward, Gallows, drops |
| Point Defense | system | uncommon | Shoots down missiles in 240m (85% a shot) | Haven, outposts (III+), drops (IV+) |
| Weapons | weapon | all | See below | |

**Weapons.** Five kinds, each with a common-to-exotic ladder. Damage per second assumes every round lands.

| Weapon | Rarity | Kind | Damage | Range | Power | Notes |
|---|---|---|---|---|---|---|
| Blaster | common | bolt | 8 every 0.28 s (29/s) | 650 | 3 | Unlocked by story |
| Mass Cannon | common | bolt | 30 every 1.1 s (27/s) | 860 | 5 | Accurate, heavy hit |
| Flak Gun | common | flak | 7 pellets × 5 every 0.95 s (37/s) | 480 | 4 | A shotgun cone; fly in close. Pellets knock missiles down |
| Beam Laser | uncommon | beam | 30 over a 0.45 s pulse, every 1.05 s (29/s) | 560 | 5 | Sweeps after the aim (3 rad/s): easy to keep on target |
| Missile Rack | uncommon | missile | 2 × 26 every 3 s (17/s) | 1000 | 4 | Homing; splash spreads each hit over neighbouring modules |
| Railgun | uncommon | rail | 48 every 2.6 s (18/s) | 1150 | 7 | 2,600 m/s slug pierces 2 modules (−30% each); recoil |
| Storm Repeater | rare | bolt | 7 every 0.1 s (70/s) | 620 | 8 | A hose; wide scatter |
| Lance | rare | beam | 38 over 0.55 s, every 1.4 s (27/s) | 720 | 9 | A long, heavy beam |
| Swarm Rack | rare | missile | 5 × 13 every 3.6 s (18/s) | 950 | 6 | Agile missiles, a fan of five |
| Gauss Driver | rare | rail | 70 every 2.4 s (29/s) | 1350 | 10 | Pierces 4 modules |
| Cartographer Prism | exotic | beam | 34 over 0.5 s, every 1.1 s (31/s) | 640 | 8 | Jumps to 2 more hostiles within 260m at half strength |

Rare weapons cost Void Glass to build. Commons sell at the Drift's stations (flak at Gallows Rock); uncommons at
Haven (point defense, the laser), Gallows Rock (missiles) and outposts from tier II-III, and Reavers and the Rust
drop them from tier II-IV. Rares come only from the Deep: tier IV+ outposts now and then sell one (950-1,350 cr),
derelicts carry them from tier IV, sentinels drop the lance from tier V and the gauss driver at VI, Brood Hulks
carry a swarm rack or repeater a third of the time, and Warlords and Colossi carry one 85% of the time. The prism
is only found on Arbiters (half their blueprints). Blueprint pickups and names are tinted by rarity (common grey,
uncommon green, rare blue, exotic gold).

Measured head to head (`sim.trial`: the end-of-Act-I frame with three of one weapon, against a Brute and against
two Raiders and a Scout), every rare beats every common, the uncommons sit with the cannon, and the prism is best
against groups. Flak needs to be flown in close.

**Refits.** Docked, the shipyard's Refit tab upgrades a fitted module to Mk II and Mk III for crystal and Void Glass
(the price scales with the module's value: a blaster's Mk II is 5 crystal and 1 Void Glass, a gauss driver's Mk III
53 crystal and 11 Void Glass). Each level adds hit points (×1.35, ×1.75) and improves what the module does
(damage ×1.25/×1.55; thrust, power and cargo ×1.2-1.5; shields ×1.3/×1.65; point defense fires faster) at the same
power draw. Refits show as chevrons on the module and count in its rebuild and refund price.

**Paint and name.** The Paint tab renames the ship (the name shows in the shipyard and at stations) and picks a
hull paint (8), trim lights and engine flame (6) and a stripe pattern (4). Free, docked or out in space.

Rules: modules must touch the frame (edge-adjacent); the ship must stay connected; total power use cannot exceed generation;
the build grid is set by the hull class (11×11 for a corvette, see below); you can't build with armed hostiles within 1,100m (ones whose guns have
been knocked out don't count, so a disarmed ship can always fit a new gun).

Each module has its own hit points. A hit damages the module it lands on (shields soak damage first, for the whole
ship); at 0 the module is knocked offline. It stays bolted on, blackened, with an ember guttering in the breach and
smoke trailing off it. Stats come from the working modules, so a knocked-out thruster slows you and a knocked-out
reactor can leave you underpowered (an offline hold still holds its cargo, so nothing spills). Hits on an offline
module pass inward at half strength (`BALANCE.passThrough`), so a ship can still be cut down to its core. The ship
dies when its core is destroyed. See Repair above for getting modules back. NPC gunners pick a module
of yours to aim at and switch every few seconds, so damage spreads over the ship rather than drilling to the core.

### Hull classes

How far a ship can be built out from its core (`game/hulls.ts`). Every ship starts as a corvette; a shipyard at a
station of yours refits your hull to the next class, and builds fleet ships of any class.

| Class | Build grid | Refit / new hull |
|---|---|---|
| Corvette | 11×11 | 40 scrap, 30 ore, 300 cr |
| Frigate | 15×15 | 250 scrap, 180 ore, 50 crystal, 2,000 cr |
| Destroyer | 21×21 | 600 scrap, 450 ore, 120 crystal, 15 void glass, 6,000 cr |

A bigger frame is only room: mass, power and cost still decide what goes in it. Big frames show in build mode as
the ship plus a margin when the whole grid wouldn't fit at a usable size.

### Stations of your own

Once Clipping Wings is done, Haven (and any Wayfarer outpost) sells **station charters**: 1,500 cr, and 1,000 more
for each station after the first. Deploy one from the command panel anywhere quiet: 2,500 m clear of other stations,
not in the Hollow, a gravity well or an ion storm, with no armed hostiles within 1,500 m. A **station hub** unfolds
ahead of the ship. Stations live in `game/base.ts`: each is a ship that never moves (`Ship.anchored`), built on a
17×17 grid from station modules and the ship modules that make sense on a station (frame, reactors, every weapon,
shields, point defense), with a Station entry beside it for docking. Station modules need no blueprint.

| Module | Does | Cost |
|---|---|---|
| Station Hub | Docking, +24 power, 300 storage. Can't be removed, and is never destroyed (it holds at 1 hp) | charter |
| Truss | Cheap reach (140 hp) | 12 scrap |
| Bulwark | Heavy armour (480 hp) | 20 scrap, 30 ore |
| Storage Silo | +600 storage | 30 scrap, 20 ore |
| Solar Array | +18 power, fragile | 20 scrap, 6 crystal |
| Refinery | Smelts stored ore (1 per 1.2 s, 5 cr each) or crystal into credits, banked until you dock | 60 scrap, 40 ore, 10 crystal |
| Drone Bay | +0.5 ore/s into storage (8% crystal), and a mining drone you can watch at work | 50 scrap, 30 ore, 8 crystal |
| Repair Bay | Free repairs docked; patches your ships within 700 m at 3%/s | 60 scrap, 40 ore, 10 crystal |
| Shipyard | Hull refits, new fleet ships, and command of 2 more ships | 120 scrap, 80 ore, 30 crystal |
| Trading Post | Sell cargo and survey data here at 85% | 40 scrap, 30 ore, 6 crystal |

- **Docked at your station**: store and take cargo, and builds, refits and new hulls there draw on storage as
  well as your hold (storage first). Refunds go back into storage. The station is your respawn point, and saves.
- **Construction** (the station panel) edits the station like build mode edits your ship.
- **Upkeep**: the hub's crews patch the station once nothing has hit it for 8 seconds (faster with repair bays).
  Knocked-out station modules come back the same way as yours.
- **Raids**: every 5-8 minutes spent within 5,000 m of a station, a group like the ones roaming there comes for it
  (a Reaver pack in the Drift). MOTH warns you. The station's own guns fight back. Nothing raids a station while
  you're away, and its income runs all the time.

### Fleet

Ships you design and build yourself (`game/fleet.ts`). At a station of yours with a shipyard, **commission** a hull
of any class: it slides out beside the station as a bare core, and build mode opens on it, the same grid and
modules as your own ship. Each working shipyard lets you command 2 ships, up to 8.

- **Orders** (command panel): *Follow me* (formation on you, fighting whatever comes at you or them), *Engage at
  will* (hunt every hostile within 1,700 m of you), *Hold here*, *Return to station*. A fleet ship with no working
  guns stays out of fights until it's patched.
- Fleet ships patch themselves between fights like yours, and regroup on you when you respawn. One left more than
  6,000 m behind catches up out of sight. Their kills count as yours (reputation, quests, loot).
- A fleet ship that's destroyed is **lost**, but its design stays on file: rebuild it at any of your shipyards for
  half its materials and half its hull fee. Scrap a ship at the station for half its materials back.
- Fleet ships and stations wear your paint; rename them in their build mode's Name tab.

### Factions

| Faction | Starts | Relationships |
|---|---|---|
| **Miners Guild** | Neutral (0) | Enemies of the Reavers and the Rust. Home: Haven Outpost |
| **Ashen Reavers** | Hostile (-60) | Enemies of the Guild and the Rust. Home: Gallows Rock |
| **The Rust** | Always hostile | Enemy of everything. Spreads from the Hollow |
| **Wayfarers** | Neutral (0) | Enemies of the Reavers and the Rust. Drifters who keep small outposts out in the Deep |
| **Cartographer Sentinels** | Always hostile | Enemy of everything. Machines left to guard the beacons, met from tier IV |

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
  | II | 1-3, lancers join | 1-2 husks | 100% / 100% |
  | III | 1-3, stingers and brutes join | 1-3, spitters and hulks join | 91% / 84% |
  | IV | 2-3, marauders join | 2-3 | 76% / 71% |
  | V | 2-4; 12% are a Warlord and one escort | 2-4, Brood Hulks join; 12% a Brood Hulk and one escort | 57% / 49% |
  | VI | 3-4, mostly brutes; 25% a Warlord | 3-4, mostly hulks; 25% a Colossus and one escort | 23% / 9% |

  The Reaver designs: **Scout** (one blaster), **Raider** (two), **Lancer** (two beam lasers, fast),
  **Stinger** (a missile boat that hangs back at long range and gives ground when chased, but never faster than its
  pursuer), **Brute** (cannon, blasters, shield), **Marauder** (a flak brawler with a shield: it comes straight in)
  and the **Warlord** flagship (railgun, lasers, missiles, two point-defense turrets, two shields). The Rust's: **Husk**,
  **Spitter** (a husk grown round a flak gun), **Hollow Hulk**, **Brood Hulk** (hangs back and lets out up to two
  **Mites** at a time from its holds) and the **Colossus** flagship (cannon, flak, lasers, and it broods too).
  Long-range ships (stingers, brood hulks, keepers) hold still to fire, so they can be hit, and go in last in a
  staged pack. NPC missiles turn at 60% of the launcher's rate (`npcMissileTurn`), so a ship that keeps moving makes
  some overshoot; point defense and flak shoot them down.

  Later ships, by sim (`late`: four blasters, two cannons, two shields; `lateRare`: a lance, a gauss driver, a swarm
  rack and point defense in place of some of that): at tier VI they win 93% / 99% against Reavers and 66% / 89%
  against the Rust; against a flagship and its escort about 45% / 65-93%. An end-of-Act-I ship can't beat a flagship.
- **Cartographer sentinels**: from tier IV, a few roaming groups are sentinels (6% of groups at IV, 12% at V, 18% at
  VI), and every undiscovered beacon at tier IV+ is guarded by a group a tier stronger: **Wisps** (fast pickets with
  a beam laser), **Keepers** (a lance, shields and point defense, at long range) and, at tier V-VI beacons, now and
  then an **Arbiter** (two prisms and a gauss driver) with one escort. Sentinels never leave their post by more than
  2,200m. Beacon guards: the end-of-Act-I ship wins 87% at tier IV and about 25% further out; `late` / `lateRare`
  win 85% / 88% at tier VI. They drop crystal, Void Glass and the Deep's best blueprints.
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
  groans, crunches and clatters. No bells, chimes or coin jingles. Each weapon kind has its own voice: a beam is an
  arc of crackling interference over a low power hum, a missile a clamp release, an ignition pop and a jet's roar
  tearing away, flak a blast and a spray of shrapnel, a rail an electromagnetic crack on a deep boom with the rails
  ringing; point defense is a quick rattle over a motor's whirr, and a refit a hydraulic press, clamps, a weld and a
  locking clunk. Weapons of a kind share a sound, pitched by their size.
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
- [x] Per-module damage (now: knocked offline rather than broken off)
- [x] Open space beyond the Drift: regions, sites, anomalies, Wayfarer outposts, lore logs, star map
- [ ] Deep-space quests: Wayfarer jobs, log-chain rewards (a Cartographer vault?), named Rust hives at tier V+
- [ ] Side-quest batch #1 and station bounty boards
- [x] Fleets: design and build your own ships at a shipyard, with orders (follow, engage, hold, return)
- [x] Hull classes: corvette, frigate, destroyer
- [x] Stations of your own: charters, station modules, storage, income, raids
- [x] Knocked-out modules stay on the ship and come back with field repair (no more break-off)
- [x] More weapons (flak, beam lasers, missiles, railguns, point defense; rare and exotic tiers), rarity, refits
  (Mk II/III), paint and ship name; new Reaver and Rust designs for the Deep, flagships, Cartographer sentinels
- [ ] Tractor beam; module rotation for directional weapons; weapon mods and fire groups
- [ ] Move to Godot: real lighting, heavier sound, an adaptive score (the whole game runs at `/godot/`; the switch-over is
  left; see `GODOT.md`)

**Later**
- [ ] Act II content (the Deep now gives it room: Meridian's people can come from out there)
- [ ] Captain progression (perks earned from story milestones)
- [ ] Ship blueprints: save/load your favourite layouts
- [ ] Station capture; per-ship fleet orders; fleet ships that mine or haul; station defence quests
- [ ] Gamepad support

## Tech

TypeScript + Vite, HTML5 Canvas 2D, no engine. DOM overlay for UI. Save in `localStorage`.
See `CLAUDE.md` for architecture, and `GODOT.md` for the version with Godot's picture and the new sound.
