class_name Demo
extends RefCounted
## Scripted scenes, for pictures and speed tests: fly, mine, fight, burst (a Reaver blown apart), crowd.
## In the browser, add ?demo=crowd to the address.

var main: Node
var scene: String
var touch := false ## Draws the sticks as if thumbs were on them.


func _init(of: Node, name: String) -> void:
	main = of
	scene = name
	main.scripted = true
	main.state = &"title" if name == "title" else &"fly"
	main.closeup = 1.0 if name == "title" else 0.0


func begin() -> void:
	main.next_foe = 1e9
	if scene in ["fight", "burst"]:
		main.spawn(["reaver_raider"], 300, 320)
		var foe: Ship = main.sim.ships[1]
		foe.pos = main.sim.player.pos + Vector2(250, -60)
	if scene == "crowd":
		main.spawn(["reaver_raider", "reaver_raider", "reaver_raider"], 420, 520)


func act(t: float) -> void:
	var sim: Sim = main.sim
	var p := sim.player
	var c := sim.controls
	c.fire = false
	c.mine = false
	c.thrust = 0.0
	c.turn = 0.0
	if touch:
		_thumbs(t)
	match scene:
		"fly":
			c.thrust = 1.0
			c.turn = sin(t * 0.8) * 0.35
			c.aim = p.pos + Vector2.from_angle(p.angle + sin(t) * 0.7) * 300.0
		"mine":
			var best: Rock = null
			for r in sim.rocks:
				if not best or r.pos.distance_to(p.pos) < best.pos.distance_to(p.pos):
					best = r
			var to := best.pos - p.pos
			c.turn = clampf(wrapf(to.angle() - p.angle, -PI, PI) * 3.0, -1.0, 1.0)
			c.thrust = 0.6 if to.length() > best.radius + 130.0 else -0.4 if p.vel.length() > 25.0 else 0.0
			if to.length() < best.radius + 230.0:
				c.mine = true
				c.mine_at = best.pos + Vector2(0, sin(t * 0.7) * best.radius * 0.5)
		"fight", "burst", "crowd":
			var foe: Ship = null
			for s in sim.ships:
				if s != p and not s.dead and (not foe or s.pos.distance_to(p.pos) < foe.pos.distance_to(p.pos)):
					foe = s
			if foe:
				var to := foe.pos - p.pos
				c.turn = clampf(wrapf(to.angle() + 1.1 - p.angle, -PI, PI) * 3.0, -1.0, 1.0)
				c.thrust = 0.7
				c.fire = true
				c.fire_at = foe.pos + (foe.vel - p.vel * 0.5) * to.length() / p.bolt_speed
				c.aim = c.fire_at
				if scene == "burst" and t > 0.8 and t < 0.83:
					sim.damage(foe, 99999.0, p, foe.core)


func _thumbs(t: float) -> void:
	var s: Sticks = main.sticks
	s.on = true
	if s.steer.finger < 0:
		s.press(0, s.rest(false) + Vector2(10, 6))
		s.press(1, s.rest(true) + Vector2(-6, 4))
	s.drag(0, s.steer.base + Vector2.from_angle(-0.6 + sin(t) * 0.4) * 48.0)
	s.drag(1, s.aim.base + Vector2.from_angle(-2.4 + cos(t) * 0.3) * 44.0)
