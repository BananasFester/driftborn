class_name Hud
extends Control
## What's drawn over the world each frame: markers, reticle, messages, touch controls, and the start and end screens.
## Everything is laid out in CSS pixels; `u` scales it to the screen's real ones so text stays sharp.
## Shapes are drawn here, each as one rect (ink.gd); text goes to `words`, which lies above the shapes of every display.

const INK := Color(0.86, 0.90, 0.94)
const DIM := Color(0.54, 0.60, 0.66)
const ACCENT := Color(0.37, 0.88, 1.0)
const LINE := Color(0.37, 0.88, 1.0, 0.24)
const BACK := Color(0.03, 0.05, 0.085, 0.78)
const FOE := Color(1.0, 0.36, 0.36)
const GOOD := Color(0.61, 0.89, 0.48)

var game: Node
var words := Words.new()
var u := 1.0
var css := Vector2(1280, 720)
var pad := Vector4.ZERO
var font: Font
var caps: FontVariation


func _init(of: Node) -> void:
	game = of
	Ink.setup()
	material = Ink.paint
	mouse_filter = MOUSE_FILTER_IGNORE
	set_anchors_preset(PRESET_FULL_RECT)
	font = ThemeDB.fallback_font
	caps = FontVariation.new()
	caps.base_font = font
	caps.spacing_glyph = 2


func refresh() -> void:
	queue_redraw()
	words.queue_redraw()


func write(at: Vector2, text: String, size_px: float, color: Color, align := HORIZONTAL_ALIGNMENT_LEFT, f: Font = null, shadow := true) -> void:
	var g := f if f else font
	var px := maxi(1, roundi(size_px * u))
	var p := at * u
	if align != HORIZONTAL_ALIGNMENT_LEFT:
		var w := g.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, px).x
		p.x -= w * 0.5 if align == HORIZONTAL_ALIGNMENT_CENTER else w
	words.add(px, g, p.round(), text, color, maxf(1.0, u) if shadow else 0.0)


func box(r: Rect2, color: Color) -> void:
	draw_texture_rect_region(Ink.blank, r, Ink.region(Ink.SOLID, 0.0), color, false, false)


## A shape around a point: filled, or drawn as a line `line` pixels wide.
func mark(kind: int, at: Vector2, half: float, color: Color, line := 0.0, turned := 0.0) -> void:
	var r := Vector2(half + Ink.PAD, half + Ink.PAD)
	if turned == 0.0:
		draw_texture_rect_region(Ink.blank, Rect2(at - r, r * 2.0), Ink.region(kind, line), color, false, false)
		return
	draw_set_transform(at * u, turned, Vector2(u, u))
	draw_texture_rect_region(Ink.blank, Rect2(-r, r * 2.0), Ink.region(kind, line), color, false, false)
	draw_set_transform(Vector2.ZERO, 0.0, Vector2(u, u))


## A plate with two cut corners, like the hull panels.
func plate(r: Rect2, fill := BACK, line := LINE) -> void:
	draw_texture_rect_region(Ink.blank, r.grow(Ink.PAD), Ink.region(Ink.PLATE, 0.0), fill, false, false)
	draw_texture_rect_region(Ink.blank, r.grow(Ink.PAD), Ink.region(Ink.PLATE, 1.0), line, false, false)


## A phone held upright: there's no room to fly in.
func upright() -> bool:
	return game.sticks.on and css.y > css.x and css.x < 600.0


func _draw() -> void:
	draw_set_transform(Vector2.ZERO, 0.0, Vector2(u, u))
	if upright():
		box(Rect2(Vector2.ZERO, css), Color(0.015, 0.027, 0.05, 0.94))
		write(css * 0.5, "Turn your phone sideways to fly.", 17, INK, HORIZONTAL_ALIGNMENT_CENTER)
	elif game.state == &"fly":
		if game.sticks.on:
			_touch()
		_markers()
		_gains()
		_messages()
		if not game.sticks.on:
			_reticle()
	elif game.state == &"title":
		_title()
	elif game.state == &"lost":
		_messages()
		_lost()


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
			mark(Ink.CORNERS, p, r * 0.8, c, 1.5)
			var w := r * 1.3
			var o := p + Vector2(-w * 0.5, -r * 0.8 - 9.0)
			box(Rect2(o, Vector2(w, 3)), Color(0, 0, 0, 0.6))
			box(Rect2(o, Vector2(w * clampf(s.hull / s.max_hull, 0, 1), 3)), c)
			if s.max_shield > 0.0:
				box(Rect2(o - Vector2(0, 4), Vector2(w * clampf(s.shield / s.max_shield, 0, 1), 2)), Color(0.45, 0.8, 1.0, 0.8))
			if game.show.lead_lock == s:
				mark(Ink.ROUND, p, r * 0.98, Color(1.0, 0.82, 0.4, 0.55), 1.5)
		else:
			var d := p - css * 0.5
			var t := minf(area.size.x * 0.5 / maxf(1.0, absf(d.x)), area.size.y * 0.5 / maxf(1.0, absf(d.y)))
			var e := area.get_center() + d * t
			var n := d.normalized()
			mark(Ink.ARROW, e, 9.0, Color(FOE, 0.9), 0.0, n.angle())
			write(e - n * 20 + Vector2(0, 4), "%d" % roundi(s.pos.distance_to(sim.player.pos)), 11, Color(FOE, 0.9), HORIZONTAL_ALIGNMENT_CENTER)
	# The rock MINE would cut, or is cutting.
	var rock: Rock = game.in_reach
	if rock and not rock.dead and game.sticks.on:
		mark(Ink.CORNERS, _spot(rock.pos), rock.radius * game.frame.zoom / u + 5.0, Color(Show.LASER, 0.8 if game.sticks.mining else 0.34), 1.5)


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
	var p := (get_viewport().get_mouse_position()).round() / u
	var gun: float = 0.0
	for g: Ship.Part in game.sim.player.guns:
		gun = maxf(gun, g.cooldown / g.reload if g.def.weapon.damage > 20.0 else 0.0)
	for over: bool in [false, true]:
		var c := Color(ACCENT, 0.9) if over else Color(0, 0, 0, 0.5)
		var w := 0.75 if over else 1.75
		for side: float in [-1.0, 1.0]:
			box(Rect2(p + Vector2(side * 9.0 - 3.0, -w), Vector2(6.0, w * 2.0)), c)
			box(Rect2(p + Vector2(-w, side * 9.0 - 3.0), Vector2(w * 2.0, 6.0)), c)
	mark(Ink.ROUND, p, 1.4, Color(ACCENT, 0.9))
	if gun > 0.02: # the cannon reloading: a ring of ticks fills up
		for i in roundi(20.0 * (1.0 - gun)):
			draw_set_transform(p * u, -PI / 2 + TAU * i / 20.0, Vector2(u, u))
			box(Rect2(15.0, -0.8, 3.0, 1.6), Color(1.0, 0.82, 0.4, 0.75))
		draw_set_transform(Vector2.ZERO, 0.0, Vector2(u, u))


func _touch() -> void:
	var s: Sticks = game.sticks
	for right: bool in [false, true]:
		var k := s.aim if right else s.steer
		var base := k.base if k.held else s.rest(right)
		var knob := k.knob if k.held else base
		var c := Color(1.0, 0.62, 0.42) if right else ACCENT
		mark(Ink.ROUND, base, Sticks.REACH, Color(c, 0.07 if k.held else 0.035))
		mark(Ink.ROUND, base, Sticks.REACH, Color(c, 0.42 if k.held else 0.20), 1.5)
		if k.held and k.value.length() > 0.02:
			mark(Ink.ARC, base, Sticks.REACH, Color(c, 0.95), 3.5, k.value.angle())
		mark(Ink.ROUND, knob, 24.0, Color(c, 0.30 if k.held else 0.12))
		mark(Ink.ROUND, knob, 24.0, Color(c, 0.8 if k.held else 0.35), 1.5)
		if not k.held:
			write(base + Vector2(0, 4), "AIM" if right else "STEER", 11, Color(c, 0.6), HORIZONTAL_ALIGNMENT_CENTER, caps, false)
	# MINE lights up when there's a rock to cut.
	var m := s.mine_at()
	var g := Show.LASER if game.sim.player.miner else DIM
	var near: bool = game.in_reach != null
	mark(Ink.ROUND, m, 33.0, Color(g, 0.34 if s.mining else 0.16 if near else 0.05))
	mark(Ink.ROUND, m, 33.0, Color(g, 0.95 if s.mining else 0.75 if near else 0.32), 2.0 if s.mining or near else 1.5)
	write(m + Vector2(0, 4), "MINE", 11, Color(g, 0.95 if near or s.mining else 0.6), HORIZONTAL_ALIGNMENT_CENTER, caps, false)
	for closer: bool in [true, false]:
		var b := s.zoom_at(closer)
		var end: bool = game.zoom >= game.CLOSE - 0.01 if closer else game.zoom <= game.WIDE + 0.01
		mark(Ink.ROUND, b, 18.0, BACK)
		mark(Ink.ROUND, b, 18.0, Color(ACCENT, 0.15 if end else 0.4), 1.5)
		mark(Ink.PLUS if closer else Ink.MINUS, b, 7.0, Color(INK, 0.3 if end else 0.9), 2.0)


func _title() -> void:
	# Darker behind the words, clear over the ship.
	draw_texture_rect_region(Ink.blank, Rect2(0, 0, css.x * 0.72, css.y), Ink.region(Ink.FADE, 0.0), Color(0.01, 0.02, 0.035, 0.84), false, false)
	var touch: bool = game.sticks.on
	var small := css.y < 480.0
	var x := pad.x + css.x * 0.07
	var y := css.y * (0.30 if small else 0.36)
	var big := FontVariation.new()
	big.base_font = font
	big.spacing_glyph = roundi((9.0 if small else 14.0) * u)
	write(Vector2(x, y), "DRIFTBORN", 40 if small else 60, Color(0.95, 0.97, 1.0), HORIZONTAL_ALIGNMENT_LEFT, big)
	write(Vector2(x + 2, y + (24 if small else 34)), "GODOT PREVIEW", 11, ACCENT, HORIZONTAL_ALIGNMENT_LEFT, caps)
	var lines: Array = ["Left thumb steers. Right thumb aims and fires.", "Hold MINE when it lights up to cut the marked rock.", "− and + zoom, or pinch."] if touch else ["W A S D to fly. Aim with the mouse, left button fires.", "Hold the right button on a rock to mine it.", "The wheel zooms. M turns the sound off."]
	y += 64.0 if small else 92.0
	for l: String in lines:
		write(Vector2(x + 2, y), l, 15, INK)
		y += 23.0
	var pulse := 0.65 + 0.35 * sin(Time.get_ticks_msec() * 0.004)
	write(Vector2(x + 2, y + (22 if small else 40)), "Tap to start" if touch else "Click to start", 19, Color(1.0, 0.82, 0.45, pulse))


func _lost() -> void:
	var t: float = clampf((game.sim.time - game.lost_at - 1.4) * 1.6, 0, 1)
	box(Rect2(Vector2.ZERO, css), Color(0.05, 0.005, 0.01, 0.45 * t))
	write(Vector2(css.x * 0.5, css.y * 0.44), "SHIP LOST", 34, Color(1.0, 0.45, 0.42, t), HORIZONTAL_ALIGNMENT_CENTER, caps)
	write(Vector2(css.x * 0.5, css.y * 0.44 + 32), "%d Reaver%s beaten" % [game.sim.kills, "" if game.sim.kills == 1 else "s"], 15, Color(INK, t), HORIZONTAL_ALIGNMENT_CENTER)
	write(Vector2(css.x * 0.5, css.y * 0.44 + 76), "Tap to fly again" if game.sticks.on else "Click to fly again", 19, Color(1.0, 0.82, 0.45, t), HORIZONTAL_ALIGNMENT_CENTER)
