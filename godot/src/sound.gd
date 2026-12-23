class_name Sound
extends RefCounted
## Sound and music. On the web they play through web/public/audio.js; elsewhere the game is silent.
## Effects are collected as they happen and sent once a frame, along with the few things the loops and the score follow.

var ear := Vector2.ZERO ## Where the listener is, in the world.
var danger := 0 ## 0 alone, 1 someone's coming, 2 fighting, 3 it's going badly or nearly over. Picks the music's layers.
var on := true
var still := false ## Nothing is passed on: the rehearsal behind the loading page isn't for anyone's ears.

var _js: JavaScriptObject
var _events := PackedStringArray()
var _beam := 0 ## The mining laser: 0 off, 1 burning, 2 in rock.
var _eased := 0.0 ## Seconds since things looked as bad as `danger` says.
var _rocks := 0.0 ## How closed in by rock the place is, 0..1.
var _rocks_at := 0.0


func _init() -> void:
	if OS.has_feature("web"):
		_js = JavaScriptBridge.get_interface("sound")


## Something that happened out in the world.
func at(name: StringName, pos: Vector2, level := 1.0, pitch := 1.0) -> void:
	if _js:
		_events.append("%s %d %d %.2f %.2f" % [name, roundi(pos.x), roundi(pos.y), level, pitch])


## A sound in the cockpit.
func ui(name: StringName, level := 1.0) -> void:
	if _js:
		_events.append("%s - - %.2f 1" % [name, level])


func mining(touching: bool) -> void:
	_beam = 2 if touching else 1


## Turns all sound off or on.
func toggle() -> void:
	on = not on
	if _js:
		_js.toggle()


func frame(sim: Sim, jolt: float, dt: float) -> void:
	var p := sim.player
	var foe: Ship = null
	var near := INF
	var close := 0
	for s in sim.ships:
		if s == p or s.dead:
			continue
		var d := s.pos.distance_to(p.pos)
		if d < near:
			near = d
			foe = s
		if d < 950.0 and not s.routed:
			close += 1
	if still:
		_events.clear()
		_beam = 0
		return
	_judge(sim, foe, near, close, dt)
	if _js:
		if sim.time > _rocks_at:
			_rocks_at = sim.time + 0.25
			var shut := 0.0
			for r in sim.rocks_near(ear, 480.0):
				shut += r.radius / maxf(70.0, r.pos.distance_to(ear))
			_rocks = clampf(shut * 0.45, 0.0, 1.0)
		var at_foe := foe.pos if foe else Vector2.ZERO
		var closing := (foe.vel - p.vel).dot((p.pos - foe.pos).normalized()) if foe else 0.0
		_js.frame(";".join(_events), ear.x, ear.y, p.thrust, _beam, danger, p.hull / p.max_hull, jolt, _rocks, not p.dead,
			at_foe.x, at_foe.y, absf(foe.thrust) if foe else -1.0, closing)
	_events.clear()
	_beam = 0


## Danger rises at once and falls after a while, so the music doesn't flicker as ships circle.
func _judge(sim: Sim, foe: Ship, near: float, close: int, dt: float) -> void:
	var p := sim.player
	var now := 0
	if foe and not p.dead and near < 1900.0:
		now = 1
		if not foe.routed and (near < 720.0 or sim.time - p.attacked_at < 4.0):
			now = 3 if close > 1 or p.hull < p.max_hull * 0.5 or foe.hull < foe.max_hull * 0.5 else 2
	if now >= danger:
		danger = now
		_eased = 0.0
		return
	_eased += dt
	if _eased > (0.5 if not foe or p.dead else 3.5):
		danger = now
