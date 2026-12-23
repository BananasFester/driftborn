class_name Hud
extends Control
## What's drawn over the world each frame: markers, reticle, messages, touch sticks, and the start and end screens.
## Everything is laid out in CSS pixels; `u` scales it to the screen's real ones so text stays sharp.

const INK := Color(0.86, 0.90, 0.94)
const DIM := Color(0.54, 0.60, 0.66)
const ACCENT := Color(0.37, 0.88, 1.0)
const LINE := Color(0.37, 0.88, 1.0, 0.24)
const BACK := Color(0.03, 0.05, 0.085, 0.78)
const FOE := Color(1.0, 0.36, 0.36)
const GOOD := Color(0.61, 0.89, 0.48)

var game: Node
var u := 1.0
var css := Vector2(1280, 720)
var pad := Vector4.ZERO
var font: Font
var caps: FontVariation


func _init(of: Node) -> void:
	game = of
	mouse_filter = MOUSE_FILTER_IGNORE
	set_anchors_preset(PRESET_FULL_RECT)
	font = ThemeDB.fallback_font
	caps = FontVariation.new()
	caps.base_font = font
	caps.spacing_glyph = 2


func write(at: Vector2, text: String, size_px: float, color: Color, align := HORIZONTAL_ALIGNMENT_LEFT, f: Font = null, shadow := true) -> void:
	var g := f if f else font
	var px := maxi(1, roundi(size_px * u))
	var w := g.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, px).x
	var p := at * u
	if align == HORIZONTAL_ALIGNMENT_CENTER:
		p.x -= w * 0.5
	elif align == HORIZONTAL_ALIGNMENT_RIGHT:
		p.x -= w
	p = p.round()
	draw_set_transform(Vector2.ZERO)
	if shadow:
		draw_string(g, p + Vector2(0, maxf(1.0, u)), text, HORIZONTAL_ALIGNMENT_LEFT, -1, px, Color(0, 0, 0, color.a * 0.75))
	draw_string(g, p, text, HORIZONTAL_ALIGNMENT_LEFT, -1, px, color)
	draw_set_transform(Vector2.ZERO, 0.0, Vector2(u, u))


## A plate with two cut corners, like the hull panels.
func plate(r: Rect2, fill := BACK, line := LINE, cut := 9.0) -> void:
	var a := r.position
	var b := r.end
	var p := PackedVector2Array([a + Vector2(cut, 0), Vector2(b.x, a.y), Vector2(b.x, b.y - cut), b - Vector2(cut, 0), Vector2(a.x, b.y), a + Vector2(0, cut)])
	draw_colored_polygon(p, fill)
	p.append(p[0])
	draw_polyline(p, line, 1.0, true)


func _draw() -> void:
	draw_set_transform(Vector2.ZERO, 0.0, Vector2(u, u))
	if game.state == &"fly":
		_markers()
		_gains()
		_messages()
		if game.sticks.on:
			_touch()
		else:
			_reticle()
	elif game.state == &"title":
		_title()
	elif game.state == &"lost":
		_messages()
		_lost()
	if game.sticks.on and css.y > css.x and css.x < 600.0:
		draw_rect(Rect2(Vector2.ZERO, css), Color(0.015, 0.027, 0.05, 0.94))
		write(css * 0.5, "Turn your phone sideways to fly.", 17, INK, HORIZONTAL_ALIGNMENT_CENTER)


func _spot(world: Vector2) -> Vector2:
	return game.frame.to_screen(world) / u


func _markers() -> void:
	var sim: Sim = game.sim
	var area := Rect2(pad.x + 26, pad.y + 26, css.x - pad.x - pad.z - 52, css.y - pad.y - pad.w - 52)
	for s in sim.ships:
		if s == sim.player or s.dead:
			continue
		var p := _spot(s.pos)
		if area.has_point(p):
			var r: float = s.radius * game.frame.zoom / u + 12.0
			var c := Color(FOE, 0.75 if not s.routed else 0.35)
			var k := r * 0.32
			for q: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)]:
				var e := p + q * r * 0.8
				draw_polyline(PackedVector2Array([e - Vector2(q.x * k, 0), e, e - Vector2(0, q.y * k)]), c, 1.5, true)
			var w := r * 1.3
			var o := p + Vector2(-w * 0.5, -r * 0.8 - 9.0)
			draw_rect(Rect2(o, Vector2(w, 3)), Color(0, 0, 0, 0.6))
			draw_rect(Rect2(o, Vector2(w * clampf(s.hull / s.max_hull, 0, 1), 3)), c)
			if s.max_shield > 0.0:
				draw_rect(Rect2(o - Vector2(0, 4), Vector2(w * clampf(s.shield / s.max_shield, 0, 1), 2)), Color(0.45, 0.8, 1.0, 0.8))
			if game.show.lead_lock == s:
				draw_arc(p, r * 0.98, 0, TAU, 40, Color(1.0, 0.82, 0.4, 0.55), 1.5, true)
		else:
			var mid := css * 0.5
			var d := p - mid
			var t := minf(area.size.x * 0.5 / maxf(1.0, absf(d.x)), area.size.y * 0.5 / maxf(1.0, absf(d.y)))
			var e := area.get_center() + d * t
			var n := d.normalized()
			var side := n.orthogonal()
			draw_colored_polygon(PackedVector2Array([e + n * 9, e - n * 6 + side * 8, e - n * 2, e - n * 6 - side * 8]), Color(FOE, 0.9))
			write(e - n * 20 + Vector2(0, 4), "%d" % roundi(s.pos.distance_to(sim.player.pos)), 11, Color(FOE, 0.9), HORIZONTAL_ALIGNMENT_CENTER)


func _gains() -> void:
	var sim: Sim = game.sim
	var at := _spot(sim.player.pos) + Vector2(sim.player.radius * game.frame.zoom / u + 20.0, -14.0)
	for k: StringName in game.show.gains:
		var g: Vector2 = game.show.gains[k]
		var t := sim.time - g.y
		if t < 1.6:
			write(at - Vector2(0, t * 6.0), "+%d %s" % [g.x, k], 13, Color(Show.PRICE[k], clampf((1.6 - t) * 2.5, 0, 1)))
			at.y += 17.0


func _messages() -> void:
	var y := pad.y + 82.0 # below the off-screen markers
	for m: Dictionary in game.show.said:
		var t: float = game.sim.time - m.at
		if t < 4.5:
			write(Vector2(css.x * 0.5, y), m.text, 15, Color(m.color as Color, clampf((4.5 - t) * 1.5, 0, 1) * clampf(t * 8.0, 0, 1)), HORIZONTAL_ALIGNMENT_CENTER)
			y += 21.0


func _reticle() -> void:
	var p := get_viewport().get_mouse_position() / u
	var gun: float = 0.0
	for g: Ship.Part in game.sim.player.guns:
		gun = maxf(gun, g.cooldown / g.reload if g.def.weapon.damage > 20.0 else 0.0)
	var c := Color(ACCENT, 0.9)
	for i in 4:
		var d := Vector2.from_angle(i * PI / 2)
		draw_line(p + d * 6.0, p + d * 12.0, Color(0, 0, 0, 0.5), 3.5, true)
		draw_line(p + d * 6.0, p + d * 12.0, c, 1.5, true)
	draw_circle(p, 1.4, c)
	if gun > 0.02: # the cannon reloading
		draw_arc(p, 16.0, -PI / 2, -PI / 2 + TAU * (1.0 - gun), 28, Color(1.0, 0.82, 0.4, 0.75), 1.6, true)


func _touch() -> void:
	var s: Sticks = game.sticks
	for right: bool in [false, true]:
		var k: Sticks.Stick = s.aim if right else s.steer
		var live := k.finger >= 0
		var base := k.base if live else s.rest(right)
		var knob := k.knob if live else base
		var c := Color(1.0, 0.62, 0.42) if right else ACCENT
		draw_circle(base, Sticks.REACH, Color(c, 0.07 if live else 0.035))
		draw_arc(base, Sticks.REACH, 0, TAU, 48, Color(c, 0.42 if live else 0.20), 1.5, true)
		if live and k.value.length() > 0.02:
			var a := k.value.angle()
			draw_arc(base, Sticks.REACH, a - 0.4, a + 0.4, 14, Color(c, 0.95), 3.5, true)
		draw_circle(knob, 24.0, Color(c, 0.30 if live else 0.12))
		draw_arc(knob, 24.0, 0, TAU, 32, Color(c, 0.8 if live else 0.35), 1.5, true)
		if not live:
			write(base + Vector2(0, 4), "AIM" if right else "STEER", 10, Color(c, 0.6), HORIZONTAL_ALIGNMENT_CENTER, caps, false)
	var m := s.mine_at()
	var held := s.mine_finger >= 0
	var ready: bool = game.sim.player.miner != null
	var g := Show.LASER if ready else DIM
	draw_circle(m, 33.0, Color(g, 0.30 if held else 0.10))
	draw_arc(m, 33.0, 0, TAU, 40, Color(g, 0.95 if held else 0.5), 2.0 if held else 1.5, true)
	write(m + Vector2(0, 4), "MINE", 12, Color(g, 0.95), HORIZONTAL_ALIGNMENT_CENTER, caps, false)


func _title() -> void:
	# Darker behind the words, clear over the ship.
	var ink := Color(0.01, 0.02, 0.035)
	draw_polygon(PackedVector2Array([Vector2.ZERO, Vector2(css.x * 0.78, 0), Vector2(css.x * 0.62, css.y), Vector2(0, css.y)]),
		PackedColorArray([Color(ink, 0.80), Color(ink, 0.0), Color(ink, 0.0), Color(ink, 0.80)]))
	var small := css.y < 480.0
	var x := pad.x + css.x * 0.07
	var y := css.y * (0.32 if small else 0.36)
	var big := FontVariation.new()
	big.base_font = font
	big.spacing_glyph = roundi((9.0 if small else 14.0) * u)
	write(Vector2(x, y), "DRIFTBORN", 40 if small else 60, Color(0.95, 0.97, 1.0), HORIZONTAL_ALIGNMENT_LEFT, big)
	write(Vector2(x + 2, y + (24 if small else 34)), "GODOT PREVIEW", 12, ACCENT, HORIZONTAL_ALIGNMENT_LEFT, caps)
	var lines: Array = ["Left thumb steers. Right thumb aims and fires.", "Hold MINE near a rock to cut it up."] if game.sticks.on else ["W A S D to fly. Aim with the mouse, left button fires.", "Hold the right button on a rock to mine it.", "M turns the sound off."]
	y += 66.0 if small else 92.0
	for l: String in lines:
		write(Vector2(x + 2, y), l, 15, INK)
		y += 23.0
	var pulse := 0.65 + 0.35 * sin(Time.get_ticks_msec() * 0.004)
	write(Vector2(x + 2, y + (26 if small else 40)), "Tap to start" if game.sticks.on else "Click to start", 19, Color(1.0, 0.82, 0.45, pulse))


func _lost() -> void:
	var t: float = clampf((game.sim.time - game.lost_at - 1.4) * 1.6, 0, 1)
	draw_rect(Rect2(Vector2.ZERO, css), Color(0.05, 0.005, 0.01, 0.45 * t))
	write(Vector2(css.x * 0.5, css.y * 0.44), "SHIP LOST", 34, Color(1.0, 0.45, 0.42, t), HORIZONTAL_ALIGNMENT_CENTER, caps)
	write(Vector2(css.x * 0.5, css.y * 0.44 + 32), "%d Reaver%s beaten" % [game.sim.kills, "" if game.sim.kills == 1 else "s"], 15, Color(INK, t), HORIZONTAL_ALIGNMENT_CENTER)
	write(Vector2(css.x * 0.5, css.y * 0.44 + 76), "Tap to fly again" if game.sticks.on else "Click to fly again", 18, Color(1.0, 0.82, 0.45, t), HORIZONTAL_ALIGNMENT_CENTER)
