class_name Status
extends Hud
## The slower part of the display, redrawn a few times a second: ship diagram, bars, cargo, radar, speed readout.

const RADAR := 1500.0
var _age := 0.0


func _process(dt: float) -> void:
	_age += dt
	if _age > 0.09:
		_age = 0.0
		visible = game.state != &"title"
		if visible:
			queue_redraw()


func _draw() -> void:
	draw_set_transform(Vector2.ZERO, 0.0, Vector2(u, u))
	var sim: Sim = game.sim
	var p := sim.player
	var at := Vector2(pad.x + 12, pad.y + 12)
	var box := Rect2(at, Vector2(262, 88))
	plate(box)
	_diagram(p, Rect2(at + Vector2(8, 8), Vector2(74, 72)))
	var x := at.x + 92.0
	_bar(Vector2(x, at.y + 14), "HULL", p.hull / p.max_hull, "%d" % ceili(p.hull), Color(0.94, 0.70, 0.36) if p.hull > p.max_hull * 0.3 else FOE)
	_bar(Vector2(x, at.y + 33), "SHLD", p.shield / maxf(1.0, p.max_shield), "%d" % ceili(p.shield), Color(0.42, 0.72, 1.0))
	var full := sim.cargo_free() <= 0
	_bar(Vector2(x, at.y + 52), "HOLD", sim.cargo_used() / maxf(1.0, p.cargo_room), "%d" % sim.cargo_used(), Color(1.0, 0.6, 0.3) if full else Color(0.55, 0.62, 0.68))
	var cx := x
	for k: StringName in Show.KINDS:
		var c: Color = Show.PRICE[k]
		draw_colored_polygon(PackedVector2Array([Vector2(cx + 4, at.y + 70), Vector2(cx + 8, at.y + 74), Vector2(cx + 4, at.y + 78), Vector2(cx, at.y + 74)]), c)
		write(Vector2(cx + 11, at.y + 78), str(sim.cargo[k]), 11, Color(c, 0.95), HORIZONTAL_ALIGNMENT_LEFT, null, false)
		cx += 39.0
	_radar(sim, p, Vector2(css.x - pad.z - 66, pad.y + 66), 52.0)
	var fps: String = "%d fps  %d%%" % [game.fps, roundi(game.SHARP[game.quality] * 100)]
	write(Vector2(css.x - pad.z - 14, pad.y + 138), fps, 11, DIM if game.fps >= 50 else Color(1.0, 0.65, 0.35), HORIZONTAL_ALIGNMENT_RIGHT)
	write(Vector2(css.x - pad.z - 14, pad.y + 166), "sound on" if game.sound.on else "sound off", 11, DIM, HORIZONTAL_ALIGNMENT_RIGHT)


func _bar(at: Vector2, label: String, part: float, value: String, c: Color) -> void:
	write(at + Vector2(0, 8), label, 10, DIM, HORIZONTAL_ALIGNMENT_LEFT, null, false)
	draw_rect(Rect2(at + Vector2(34, 1), Vector2(98, 7)), Color(1, 1, 1, 0.08))
	draw_rect(Rect2(at + Vector2(34, 1), Vector2(98 * clampf(part, 0, 1), 7)), c)
	for i in range(1, 7):
		draw_rect(Rect2(at + Vector2(34 + i * 14, 1), Vector2(1, 7)), Color(0.03, 0.05, 0.085, 0.8))
	write(at + Vector2(158, 8), value, 11, INK, HORIZONTAL_ALIGNMENT_RIGHT, null, false)


## The ship from above, cell by cell: sound, damaged, knocked out.
func _diagram(p: Ship, r: Rect2) -> void:
	var lo := Vector2(99, 99)
	var hi := -lo
	for m in p.parts:
		lo = lo.min(Vector2(m.cell))
		hi = hi.max(Vector2(m.cell))
	var span := hi - lo + Vector2.ONE
	var k := minf(r.size.x / span.y, r.size.y / span.x)
	var o := r.get_center() - Vector2(span.y, span.x) * k * 0.5
	for m in p.parts:
		# Bow up.
		var c := o + Vector2(m.cell.y - lo.y, hi.x - m.cell.x) * k
		var left := m.hp / m.def.hp
		var tint := Color(0.36, 0.47, 0.56).lerp(Color(1.0, 0.58, 0.22), clampf((1.0 - left) * 1.4, 0, 1))
		if m.down:
			tint = Color(0.45, 0.10, 0.11)
		draw_rect(Rect2(c + Vector2(0.8, 0.8), Vector2(k - 1.6, k - 1.6)), tint)
		if m.down:
			draw_line(c + Vector2(3, 3), c + Vector2(k - 3, k - 3), FOE, 1.2, true)
			draw_line(c + Vector2(k - 3, 3), c + Vector2(3, k - 3), FOE, 1.2, true)
		elif m.def.weapon or m == p.core:
			draw_circle(c + Vector2(k, k) * 0.5, k * 0.17, Color(1, 1, 1, 0.55) if m == p.core else Color(0.03, 0.05, 0.08, 0.7))


func _radar(sim: Sim, p: Ship, at: Vector2, r: float) -> void:
	draw_circle(at, r, Color(0.03, 0.05, 0.085, 0.72))
	draw_arc(at, r, 0, TAU, 56, LINE, 1.0, true)
	draw_arc(at, r * 0.5, 0, TAU, 40, Color(LINE, 0.10), 1.0, true)
	var k := r / RADAR
	for q in sim.rocks:
		var d := (q.pos - p.pos) * k
		if d.length() < r - 2.0:
			draw_circle(at + d, maxf(1.1, q.radius * k * 1.1), Color(0.35, 0.85, 1.0, 0.8) if q.kind == &"crystal" else Color(0.56, 0.52, 0.47, 0.75))
	for q in sim.pickups:
		var d := (q.pos - p.pos) * k
		if d.length() < r - 2.0:
			draw_circle(at + d, 1.0, Color(1.0, 0.84, 0.4))
	for s in sim.ships:
		if s != p and not s.dead:
			draw_circle(at + ((s.pos - p.pos) * k).limit_length(r - 3.0), 2.6, FOE)
	var f := Vector2.from_angle(p.angle)
	draw_colored_polygon(PackedVector2Array([at + f * 6, at - f * 4 + f.orthogonal() * 3.6, at - f * 2, at - f * 4 - f.orthogonal() * 3.6]), ACCENT)
