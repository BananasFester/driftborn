extends SceneTree
## Ten minutes of the preview at a time, with no drawing: a scripted pilot mines while it's quiet and fights when the
## Reavers come. Checks the pace: is there time to mend and to mine between fights, and does anything get stuck?
##
##   godot --headless --path godot -s test/session.gd -- ok 1 [minutes]      (aim: good, ok or poor; then a seed)

const NOISE := {"good": 0.03, "ok": 0.07, "poor": 0.13}
const LEAD := {"good": 0.95, "ok": 0.6, "poor": 0.0}
const DT := 1.0 / 60.0

var orbit := 1.0


func _init() -> void:
	var a := OS.get_cmdline_user_args()
	var skill := a[0]
	seed(int(a[1]))
	var sim := Sim.new(Events.new())
	var patrol := Patrol.new()
	sim.player = Ship.new("Driftborn", &"player", Vector2.ZERO, Rules.ACT1)
	sim.ships.append(sim.player)
	Field.populate(sim, JSON.parse_string(FileAccess.get_file_as_string("res://art/art.json")).rocks.profiles, 1337)
	var p := sim.player
	var pauses: Array[float] = []
	var starts: Array[float] = []
	var lows: Array[float] = []
	var lengths: Array[float] = []
	var quiet_since := 0.0
	var since := 0.0
	var fighting := false
	var low := 1.0
	var mended := 0.0
	var sold := 0
	var most := 0
	while sim.time < (float(a[2]) if a.size() > 2 else 10.0) * 60.0 and not p.dead:
		var pack := patrol.step(sim, DT)
		if pack:
			pauses.append(snappedf(sim.time - quiet_since, 0.1))
			starts.append(snappedf(p.hull / p.max_hull, 0.01))
			since = sim.time
			fighting = true
			low = 1.0
			orbit = 1.0 if randf() < 0.5 else -1.0
			Pilot.aggro = 1500.0
			for s in sim.add_pack(pack, 1300, 1500):
				s.target = p
		elif fighting and patrol.quiet:
			fighting = false
			quiet_since = sim.time
			lengths.append(snappedf(sim.time - since, 0.1))
			lows.append(snappedf(low, 0.01))
		low = minf(low, p.hull / p.max_hull)
		most = maxi(most, sim.ships.size() - 1)
		if sim.repairing():
			mended += DT
		if sim.cargo_free() <= 0:
			sim.sell()
			sold += 1
		_pilot(sim, skill)
		sim.step(DT)
	print(JSON.stringify({"aim": skill, "minutes": snappedf(sim.time / 60.0, 0.1), "alive": not p.dead, "fights": patrol.fights, "kills": sim.kills,
		"shortest_pause": pauses.min(), "pauses": pauses, "hull_at_start": starts.min(), "lowest_hull": lows, "longest_fight": lengths.max() if lengths else 0.0,
		"stuck": fighting and sim.time - since > 90.0, "most_foes": most, "mending": roundi(mended), "holds_sold": sold, "credits": sim.cargo[&"credits"]}))
	quit()


func _pilot(sim: Sim, skill: String) -> void:
	var p := sim.player
	var c := sim.controls
	c.thrust = 0.0
	c.turn = 0.0
	c.fire = false
	c.mine = false
	var foe: Ship = null
	for s in sim.ships:
		if s != p and not s.dead and not s.routed and s.pos.distance_to(p.pos) < 1300.0 and (not foe or s.pos.distance_to(p.pos) < foe.pos.distance_to(p.pos)):
			foe = s
	if foe:
		var to := foe.pos - p.pos
		var d := to.length()
		var off := 0.0 if d > 520.0 else orbit * PI * (0.7 if d < 300.0 else 0.5)
		_steer(c, p, to.angle() + off, 1.0 if d > 520.0 or d < 300.0 else 0.8)
		var aim := foe.pos + (foe.vel - p.vel * 0.5) * (d / p.bolt_speed * float(LEAD[skill]))
		var wobble: float = randfn(0.0, 1.0) * NOISE[skill]
		c.fire_at = p.pos + Vector2.from_angle((aim - p.pos).angle() + wobble) * p.pos.distance_to(aim)
		c.aim = c.fire_at
		c.fire = d < (p.weapon_reach if not p.guns.is_empty() else 560.0)
		return
	var best: Rock = null
	for r in sim.rocks:
		if not best or r.pos.distance_to(p.pos) - r.radius < best.pos.distance_to(p.pos) - best.radius:
			best = r
	if best:
		var gap := best.pos.distance_to(p.pos) - best.radius
		var there := gap < 90.0 + p.vel.length() * 0.8
		_steer(c, p, (best.pos - p.pos).angle(), 0.0 if there else 1.0)
		c.mine = gap < 200.0 and p.miner != null
		c.mine_at = best.pos


func _steer(c: Sim.Controls, p: Ship, angle: float, power: float) -> void:
	var diff := wrapf(angle - p.angle, -PI, PI)
	c.turn = clampf(diff * 3.0, -1.0, 1.0)
	c.thrust = power if absf(diff) < 0.8 else power * 0.2
