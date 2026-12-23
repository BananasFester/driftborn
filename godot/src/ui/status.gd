class_name Status
extends Hud
## The ship's plate, redrawn a few times a second: diagram, bars, cargo, and how the repairs are going.

var _age := 0.0
var _clear := 0.0 ## 1 while a hostile is behind the plate, so that it can be seen.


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
	var p := sim.player
	var at := Vector2(pad.x + 12, pad.y + 12)
	var r := Rect2(at, Vector2(262, 88))
	var behind := false
	for s in sim.ships:
		if s != p and not s.dead and r.grow(14.0).has_point(_spot(s.pos)):
			behind = true
	_clear = move_toward(_clear, 1.0 if behind else 0.0, 0.34)
	plate(r, Color(BACK, lerpf(BACK.a, 0.22, _clear)))
	_diagram(p, Rect2(at + Vector2(8, 8), Vector2(74, 72)))
	var x := at.x + 92.0
	var mending := sim.repairing()
	_bar(Vector2(x, at.y + 14), "HULL", p.hull / p.max_hull, "%d" % ceili(p.hull), FOE if p.hull < p.max_hull * 0.3 else GOOD if mending else Color(0.94, 0.70, 0.36))
	_bar(Vector2(x, at.y + 33), "SHLD", p.shield / maxf(1.0, p.max_shield), "%d" % ceili(p.shield), Color(0.42, 0.72, 1.0))
	_bar(Vector2(x, at.y + 52), "HOLD", sim.cargo_used() / maxf(1.0, p.cargo_room), "%d" % sim.cargo_used(), Color(1.0, 0.6, 0.3) if sim.cargo_free() <= 0 else Color(0.55, 0.62, 0.68))
	var cx := x
	for k: StringName in Show.KINDS:
		var c: Color = Show.PRICE[k]
		mark(Ink.GEM, Vector2(cx + 4, at.y + 74), 4.0, c)
		write(Vector2(cx + 11, at.y + 78), str(sim.cargo[k]), 11, Color(c, 0.95), HORIZONTAL_ALIGNMENT_LEFT, null, false)
		cx += 39.0
	var out := 0
	for m in p.parts:
		if m.down:
			out += 1
	var parts := "%d module%s out. " % [out, "" if out == 1 else "s"] if out else ""
	if mending:
		write(at + Vector2(2, 104), parts + ("MOTH is patching" if out else "Repairing hull"), 11, GOOD)
	elif out and not p.dead:
		write(at + Vector2(2, 104), parts + "Patched after the fight", 11, Color(1.0, 0.65, 0.4))


func _bar(at: Vector2, label: String, part: float, value: String, c: Color) -> void:
	write(at + Vector2(0, 8), label, 11, DIM, HORIZONTAL_ALIGNMENT_LEFT, null, false)
	box(Rect2(at + Vector2(34, 1), Vector2(98, 7)), Color(1, 1, 1, 0.08))
	box(Rect2(at + Vector2(34, 1), Vector2(98 * clampf(part, 0, 1), 7)), c)
	for i in range(1, 7):
		box(Rect2(at + Vector2(34 + i * 14, 1), Vector2(1, 7)), Color(0.03, 0.05, 0.085, 0.8))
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
		box(Rect2(c + Vector2(0.8, 0.8), Vector2(k - 1.6, k - 1.6)), tint)
		var mid := c + Vector2(k, k) * 0.5
		if m.down:
			mark(Ink.CROSS, mid, k * 0.5 - 3.0, FOE, 1.5)
		elif m.def.weapon or m == p.core:
			mark(Ink.ROUND, mid, k * 0.17, Color(1, 1, 1, 0.55) if m == p.core else Color(0.03, 0.05, 0.08, 0.7))
