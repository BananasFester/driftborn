extends SceneTree
## Headless fights with the same scripted pilots as the TypeScript simulator (tools/fightsim.ts), for checking that
## both versions of the game fight alike:
##
##   godot --headless --path godot -s test/fights.gd -- raider circle ok 60 [seed]
##
## Instead of `raider` or `pair`, name any ships: reaver_raider+reaver_scout.
## Prints one JSON line: win rate, hull left when winning, lowest hull, seconds per fight.

const PACKS := {"raider": ["reaver_raider"], "pair": ["reaver_raider", "reaver_raider"]}
const NOISE := {"good": 0.03, "ok": 0.07, "poor": 0.13}
const LEAD := {"good": 0.95, "ok": 0.6, "poor": 0.0}
const DT := 1.0 / 60.0

var orbit := 1.0


func _init() -> void:
	var a := OS.get_cmdline_user_args()
	var pack: Array = PACKS[a[0]] if PACKS.has(a[0]) else Array(a[0].split("+"))
	var style := a[1]
	var skill := a[2]
	var n := int(a[3])
	seed(int(a[4]) if a.size() > 4 else 1)
	Pilot.aggro = 2000.0
	var wins := 0
	var left := 0.0
	var lowest := 0.0
	var secs := 0.0
	var t0 := Time.get_ticks_msec()
	for i in n:
		var r := _fight(pack, style, skill)
		lowest += r.lowest
		secs += r.time
		if r.win:
			wins += 1
			left += r.hull
	print(JSON.stringify({"n": n, "winRate": snappedf(float(wins) / n, 0.01), "hullLeft": snappedf(left / maxi(1, wins), 0.01),
		"lowest": snappedf(lowest / n, 0.01), "time": snappedf(secs / n, 0.01), "ms": Time.get_ticks_msec() - t0}))
	quit()


func _fight(pack: Array, style: String, skill: String) -> Dictionary:
	var sim := Sim.new(Events.new())
	orbit = 1.0 if randf() < 0.5 else -1.0
	sim.player = Ship.new("Player", &"player", Vector2.ZERO, Rules.ACT1)
	sim.player.shield = 0.0 # as in the TypeScript simulator, which refits a ship that had no shield
	sim.ships.append(sim.player)
	var foes := sim.add_pack(pack, 800, 950)
	for f in foes:
		f.target = sim.player
	var p := sim.player
	var low := p.hull
	while sim.time < 240.0 and not p.dead and not foes.all(func(f: Ship) -> bool: return f.dead or f.guns.is_empty() or (f.fleeing and f.pos.distance_to(p.pos) > 2000.0)):
		_pilot(sim, foes, style, skill)
		sim.step(DT)
		low = minf(low, p.hull)
	var win := not p.dead and sim.time < 240.0
	return {"win": win, "hull": p.hull / p.max_hull, "lowest": maxf(0.0, low / p.max_hull), "time": sim.time}


func _pilot(sim: Sim, foes: Array[Ship], style: String, skill: String) -> void:
	var p := sim.player
	var c := sim.controls
	c.thrust = 0.0
	c.turn = 0.0
	c.fire = false
	var best: Ship = null
	var bd := INF
	for f in foes:
		if f.dead or f.fleeing:
			continue
		var v := f.pos.distance_to(p.pos) + (400.0 if f.hold_for else 0.0)
		if v < bd:
			bd = v
			best = f
	if not best:
		return
	var to := best.pos - p.pos
	var d := to.length()
	var head := to.angle()
	if style == "circle":
		if d > 520.0: _steer(c, p, head, 1.0)
		elif d < 300.0: _steer(c, p, head + orbit * PI * 0.7, 1.0)
		else: _steer(c, p, head + orbit * PI * 0.5, 0.8)
	elif style == "charge":
		_steer(c, p, head, 1.0 if d > 250.0 else 0.2)
	var ahead: float = d / p.bolt_speed * LEAD[skill]
	var aim := best.pos + (best.vel - p.vel * 0.5) * ahead
	var wobble: float = randfn(0.0, 1.0) * NOISE[skill]
	var a := (aim - p.pos).angle() + wobble
	c.fire_at = p.pos + Vector2.from_angle(a) * p.pos.distance_to(aim)
	c.aim = c.fire_at
	c.fire = d < (p.weapon_reach if not p.guns.is_empty() else 560.0)


func _steer(c: Sim.Controls, p: Ship, angle: float, power: float) -> void:
	var diff := wrapf(angle - p.angle, -PI, PI)
	c.turn = clampf(diff * 3.0, -1.0, 1.0)
	c.thrust = power if absf(diff) < 0.8 else power * 0.2
