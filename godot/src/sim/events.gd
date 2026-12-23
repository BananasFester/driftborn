class_name Events
extends RefCounted
## What the simulation reports as it happens. The game overrides these to draw and sound them; tests leave them empty.

func shot(_ship: Ship, _part: Ship.Part, _gun: Rules.Weapon, _shot: Sim.Shot) -> void: pass
func shot_gone(_shot: Sim.Shot) -> void: pass
func ship_hit(_ship: Ship, _part: Ship.Part, _at: Vector2, _shot: Sim.Shot, _shielded: bool) -> void: pass
func rock_hit(_rock: Rock, _at: Vector2, _shot: Sim.Shot) -> void: pass
func part_down(_ship: Ship, _part: Ship.Part) -> void: pass
func ship_routed(_ship: Ship) -> void: pass
func ship_destroyed(_ship: Ship) -> void: pass
## It's no longer in the game: wrecked, or too far off to matter.
func ship_left(_ship: Ship) -> void: pass
func bump(_ship: Ship, _at: Vector2, _speed: float) -> void: pass
func mining(_ship: Ship, _from: Vector2, _to: Vector2, _dir: Vector2, _rock: Rock, _touching: bool, _dt: float) -> void: pass
func rock_cut(_rock: Rock, _cut: Rock.Cut) -> void: pass
func rock_gain(_rock: Rock, _at: Vector2, _units: int) -> void: pass
func rock_gone(_rock: Rock) -> void: pass
func pickup_added(_p: Sim.Pickup) -> void: pass
func collected(_kind: StringName, _amount: int, _at: Vector2) -> void: pass
func warn(_key: StringName) -> void: pass
