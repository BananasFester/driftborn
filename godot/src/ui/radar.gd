class_name Radar
extends Hud
## What's around the ship, a few times a second, and the small print below it: frame rate, resolution and script time;
## a switch for the sound; and one that calls a Reaver, for those who'd rather not wait.

const REACH := 2200.0

var _age := -0.05 ## Half a step behind the ship's plate, so that they don't fall in the same frame.


func _process(dt: float) -> void:
	_age += dt
	if _age > 0.1:
		_age = 0.0
		visible = game.state != &"title" and not upright()
		words.visible = visible
		if visible:
			refresh()


func _draw() -> void:
	draw_set_transform(Vector2.ZERO, 0.0, Vector2(u, u))
	var sim: Sim = game.sim
	_scope(sim, sim.player, Vector2(css.x - pad.z - 66, pad.y + 66), 52.0)
	var steady: bool = game.fps >= 56
	var x := css.x - pad.z - 14
	# 28 pixels apart, and all but the first can be tapped (`_line_tapped` in main.gd).
	write(Vector2(x, pad.y + 138), "%d fps  %d%%  %d ms" % [game.fps, roundi(game.SHARP[game.quality] * 100), roundi(game.busy)], 11, DIM if steady else Color(1.0, 0.65, 0.35), HORIZONTAL_ALIGNMENT_RIGHT)
	write(Vector2(x, pad.y + 166), "sound on" if game.sound.on else "sound off", 11, DIM, HORIZONTAL_ALIGNMENT_RIGHT)
	write(Vector2(x, pad.y + 194), "call a Reaver", 11, Color(FOE, 0.75), HORIZONTAL_ALIGNMENT_RIGHT)


func _scope(sim: Sim, p: Ship, at: Vector2, r: float) -> void:
	mark(Ink.ROUND, at, r, Color(0.03, 0.05, 0.085, 0.72))
	mark(Ink.ROUND, at, r, LINE, 1.0)
	mark(Ink.ROUND, at, r * 0.5, Color(LINE, 0.10), 1.0)
	var k := r / REACH
	var rim := r - 2.0
	for q in sim.rocks:
		var d := (q.pos - p.pos) * k
		if d.length_squared() < rim * rim:
			mark(Ink.ROUND, at + d, maxf(1.0, q.radius * k * 1.2), Color(0.35, 0.85, 1.0, 0.8) if q.kind == &"crystal" else Color(0.56, 0.52, 0.47, 0.75))
	for q in sim.pickups:
		var d := (q.pos - p.pos) * k
		if d.length_squared() < rim * rim:
			mark(Ink.ROUND, at + d, 1.0, Color(1.0, 0.84, 0.4))
	for s in sim.ships:
		if s != p and not s.dead:
			mark(Ink.ROUND, at + ((s.pos - p.pos) * k).limit_length(r - 3.0), 2.6, FOE)
	mark(Ink.DART, at, 6.0, ACCENT, 0.0, p.angle)
