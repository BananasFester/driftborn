class_name Patrol
extends RefCounted
## When the next Reavers turn up, and who. The preview has no map to go looking for trouble on, so trouble comes by
## itself, but only when the ship is fit for it: never while somebody's still shooting, never before the last fight's
## damage is mended, and always after some quiet to mine and look around.

const FIRST := 45.0 ## Seconds of quiet after launch.
const REST := 40.0 ## The least between two fights, however little damage there was.
const WHOLE := 15.0 ## And the least of it with the ship in one piece.
const FAR := 3200.0 ## Hostiles this far off have lost the player and are dropped.
const PACKS: Array[Array] = [
	["reaver_scout"], ["reaver_raider"], ["reaver_raider", "reaver_scout"], ["reaver_raider"], ["reaver_brute"], ["reaver_raider", "reaver_raider"],
]

var fights := 0
var quiet := true ## No armed hostile about.
var calm := 0.0 ## Seconds of that.
var whole := 0.0 ## Seconds of it since the hull was mended.


## The ships to send in now, if any.
func step(sim: Sim, dt: float) -> Array:
	var p := sim.player
	quiet = true
	for s in sim.ships:
		if s.dead or s.faction == p.faction:
			continue
		if s.pos.distance_squared_to(p.pos) > FAR * FAR:
			s.dead = true
		elif not s.routed:
			quiet = false
	calm = calm + dt if quiet else 0.0
	whole = whole + dt if quiet and p.hull > p.max_hull * 0.99 else 0.0
	if p.dead or calm < (REST if fights else FIRST) or whole < WHOLE:
		return []
	return next()


func next() -> Array:
	calm = 0.0
	whole = 0.0
	fights += 1
	return PACKS[(fights - 1) % PACKS.size()]
