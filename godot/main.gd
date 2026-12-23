extends Node
## The playable slice: fly, shoot, mine, and a Reaver that keeps coming back.

const SHARP: Array[float] = [1.0, 0.75, 0.58, 0.45] ## The picture's resolution at each step of `quality`.

var sim: Sim
var show: Show
var frame: Frame
var sound := Sound.new()
var sticks := Sticks.new()
var hud: Hud
var status: Status
var state := &"title" ## title, fly or lost
var lost_at := 0.0
var css := Vector2(1280, 720) ## Window size in CSS pixels (device pixels over the screen's scale).
var ratio := 1.0
var cam := Vector2.ZERO
var scripted := false ## Set by demos, which fill in sim.controls themselves.
var demo: Demo
var next_foe := 14.0
var foes := 0
var fps := 60
var quality := 0
var closeup := 1.0 ## 1 on the title screen, easing to 0 in flight: how far the camera has moved in on the ship.

var _slow := 0.0 ## Seconds of low frame rate in a row.
var _quick := 0.0
var _raises := 0
var _trial := 0.0 ## Seconds left to see whether the last drop in quality helped.
var _before := 0 ## The frame rate before it.
var _rest := 0.0 ## Seconds until quality may drop again.
var _patience := 10.0
var _ticks := 0
var _tick_time := 0.0
var _watched := false ## The address ends in ?debug: tell the page what's going on, for tools/godot/drive.mjs.


func _ready() -> void:
	Look.setup()
	frame = Frame.new()
	add_child(frame)
	hud = Hud.new(self)
	status = Status.new(self)
	restart()
	var layer := CanvasLayer.new()
	layer.add_child(status)
	layer.add_child(hud)
	add_child(layer)
	get_window().size_changed.connect(fit)
	fit()
	if OS.has_feature("web"):
		sticks.on = bool(JavaScriptBridge.eval("matchMedia('(pointer: coarse)').matches"))
		var want: Variant = JavaScriptBridge.eval("new URLSearchParams(location.search).get('demo') || ''")
		if want:
			demo = Demo.new(self, want)
			demo.begin()
		_watched = bool(JavaScriptBridge.eval("new URLSearchParams(location.search).has('debug')"))


func restart() -> void:
	show = Show.new()
	sim = Sim.new(show)
	show.sim = sim
	for c in frame.world.get_children():
		c.queue_free()
	show.setup(frame, sound)
	sim.player = Ship.new("Driftborn", &"player", Vector2.ZERO, Rules.ACT1)
	sim.player.angle = -0.35
	sim.ships.append(sim.player)
	show.add_ship(sim.player, "player")
	Field.populate(sim, Look.art.rocks.profiles, 1337)
	for r in sim.rocks:
		show.add_rock(r)
	cam = sim.player.pos
	next_foe = 12.0
	foes = 0


func begin() -> void:
	if state == &"lost":
		restart()
	state = &"fly"
	next_foe = sim.time + 12.0
	sound.ui(&"launch")


## Fits everything to the window. The page's canvas has the screen's own resolution, scaled by `quality`: most of the
## work is in the passes that cover the whole picture, so nothing smaller than all of it helps. (Outside the browser,
## only the world view shrinks.)
func fit() -> void:
	var web := OS.has_feature("web")
	var size := get_window().size
	ratio = 1.0
	if web:
		ratio = maxf(0.3, DisplayServer.screen_get_scale())
		var pads := str(JavaScriptBridge.eval("window.insets ? window.insets() : '0,0,0,0'")).split(",")
		sticks.pad = Vector4(float(pads[0]), float(pads[1]), float(pads[2]), float(pads[3]))
	css = Vector2(size) / ratio
	sticks.css = css
	frame.resize(size, 1.0 if web else SHARP[quality], quality < 3)
	show.lights.limit = [24, 18, 14, 10][quality]
	for h: Hud in [hud, status]:
		h.u = ratio
		h.css = css
		h.pad = sticks.pad


func _process(delta: float) -> void:
	_pace(delta)
	var dt := minf(delta, 0.05)
	if show.freeze > 0.0:
		show.freeze -= dt
		dt *= 0.2
	if demo:
		demo.act(sim.time)
	elif not scripted:
		_control()
	if state == &"fly" and not demo:
		_foes()
	var steps := 2 if dt > 0.026 else 1
	for i in steps:
		sim.step(dt / steps)
	var p := sim.player
	if p.dead and state == &"fly":
		state = &"lost"
		lost_at = sim.time
		sticks.release_all()
	cam = cam.lerp(p.pos + p.vel * 0.25, 1.0 - exp(-6.0 * dt))
	closeup = move_toward(closeup, 1.0 if state == &"title" else 0.0, delta / 1.4)
	var near := smoothstep(0.0, 1.0, closeup)
	frame.zoom = clampf(css.length() / 1200.0, 0.7, 2.0) * ratio * (1.0 + 1.1 * near)
	var t := sim.time * 31.0
	var amp := show.trauma * show.trauma * 15.0
	# On the title screen the ship sits to the right, beside the words.
	var aside := Vector2(css.x * -0.23, css.y * -0.02) * ratio / frame.zoom * near
	frame.cam = cam + aside + show.kick + Vector2(sin(t * 1.3) + sin(t * 2.17 + 1.0), sin(t * 1.7 + 2.0) + sin(t * 2.63)) * 0.5 * amp
	sound.ear = cam
	show.sync(dt)
	sound.frame(sim, show.jolt, dt)
	frame.sync(sim.time, css)
	frame.set_screen("jolt", show.jolt)
	var hull := p.hull / p.max_hull
	frame.set_screen("hurt", 0.0 if p.dead else clampf((0.3 - hull) * 4.0, 0.0, 0.8) * (0.8 + 0.2 * sin(sim.time * 6.0)))
	hud.queue_redraw()
	if _watched and Engine.get_process_frames() % 4 == 0:
		_publish()
	var cursor := Input.MOUSE_MODE_HIDDEN if state == &"fly" and not sticks.on and not demo else Input.MOUSE_MODE_VISIBLE
	if Input.mouse_mode != cursor:
		Input.mouse_mode = cursor


func _publish() -> void:
	var p := sim.player
	var rock: Rock = null
	var foe: Ship = null
	for r in sim.rocks:
		if not rock or r.pos.distance_to(p.pos) - r.radius < rock.pos.distance_to(p.pos) - rock.radius:
			rock = r
	for s in sim.ships:
		if s != p and not s.dead and (not foe or s.pos.distance_to(p.pos) < foe.pos.distance_to(p.pos)):
			foe = s
	JavaScriptBridge.eval("window.game=" + JSON.stringify({
		"state": state, "x": p.pos.x, "y": p.pos.y, "angle": p.angle, "speed": p.vel.length(), "hull": p.hull / p.max_hull, "shots": sim.shots.size(),
		"cargo": sim.cargo_used(), "kills": sim.kills, "fps": fps, "sharp": SHARP[quality], "beam": sim.controls.mine, "fire": sim.controls.fire, "thrust": sim.controls.thrust, "danger": sound.danger,
		"cam": [frame.cam.x, frame.cam.y], "scale": frame.zoom / ratio, "reach": p.mining_reach,
		"rock": [rock.pos.x, rock.pos.y, rock.radius] if rock else null,
		"foe": [foe.pos.x, foe.pos.y, foe.hull / foe.max_hull] if foe else null,
	}))


func _control() -> void:
	var c := sim.controls
	var p := sim.player
	c.fire = false
	c.mine = false
	c.thrust = 0.0
	c.turn = 0.0
	c.aim = Vector2.INF
	show.lead_lock = null
	if state != &"fly":
		return
	if sticks.on:
		var s := sticks.steer.value
		if s.length() > 0.0:
			var diff := wrapf(s.angle() - p.angle, -PI, PI)
			c.turn = clampf(diff * 3.0, -1.0, 1.0)
			c.thrust = s.length() * maxf(0.0, cos(diff)) * maxf(0.0, cos(diff))
		var a := sticks.aim.value
		if a.length() > 0.08:
			var best := sim.assisted_aim(a.angle())
			show.lead_lock = best.lock
			c.aim = best.at
			c.fire_at = best.at
			c.fire = a.length() > 0.25
		if sticks.mine_finger >= 0:
			var r := sim.rock_in_reach()
			if r:
				c.mine = true
				c.mine_at = r.pos
	else:
		var key := func(a: Key, b: Key) -> float: return 1.0 if Input.is_physical_key_pressed(a) or Input.is_physical_key_pressed(b) else 0.0
		c.thrust = key.call(KEY_W, KEY_UP) - key.call(KEY_S, KEY_DOWN)
		c.turn = key.call(KEY_D, KEY_RIGHT) - key.call(KEY_A, KEY_LEFT)
		var at := frame.to_world(get_viewport().get_mouse_position())
		c.aim = at
		c.fire_at = at
		c.fire = Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)
		c.mine = Input.is_mouse_button_pressed(MOUSE_BUTTON_RIGHT)
		c.mine_at = at


func _input(e: InputEvent) -> void:
	var start := false
	if e is InputEventScreenTouch:
		var at: Vector2 = e.position / ratio
		if state != &"fly":
			sticks.on = true
			start = e.pressed
		elif e.pressed:
			if _tapped(at):
				return
			sticks.press(e.index, at)
		else:
			sticks.release(e.index)
	elif e is InputEventScreenDrag:
		sticks.drag(e.index, e.position / ratio)
	elif e is InputEventMouseButton and e.pressed:
		if state != &"fly":
			start = true
		else:
			_tapped(e.position / ratio)
	elif e is InputEventKey and e.pressed and not e.echo:
		if state != &"fly" and e.physical_keycode in [KEY_SPACE, KEY_ENTER]:
			start = true
		elif e.physical_keycode == KEY_F3:
			_stress()
		elif e.physical_keycode == KEY_M:
			sound.toggle()
	if start and not demo and (state == &"title" or sim.time - lost_at > 1.6):
		begin()


## The two lines under the radar are switches. The frame rate sends in another Reaver, to see how it holds; the other
## turns the sound off and on.
func _tapped(at: Vector2) -> bool:
	var row := floori((at.y - sticks.pad.y - 120.0) / 28.0)
	if at.x < css.x - sticks.pad.z - 120.0 or row < 0 or row > 1:
		return false
	if row == 0:
		_stress()
	else:
		sound.toggle()
	return true


func _stress() -> void:
	spawn(["reaver_raider"], 700, 900)


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT or what == NOTIFICATION_WM_WINDOW_FOCUS_OUT:
		sticks.release_all()


func _foes() -> void:
	var alive := false
	for s in sim.ships:
		if s != sim.player and not s.dead:
			alive = true
	if alive:
		next_foe = sim.time + 9.0
	elif sim.time > next_foe:
		foes += 1
		spawn(["reaver_raider", "reaver_raider"] if foes % 3 == 0 else ["reaver_raider"], 1000, 1200)


func spawn(pack: Array, near: float, far: float) -> void:
	for s in sim.add_pack(pack, near, far):
		show.add_ship(s, "reavers")
		s.target = sim.player
	Pilot.aggro = 1500.0
	next_foe = sim.time + 9.0
	sound.at(&"contact", sim.ships[-1].pos)
	show.say("Reaver closing in", Color(1.0, 0.45, 0.4))


## Counts frames, and trades resolution for speed when the device can't keep up.
func _pace(delta: float) -> void:
	_ticks += 1
	_tick_time += delta
	if _tick_time < 0.5:
		return
	fps = roundi(_ticks / _tick_time)
	_ticks = 0
	_tick_time = 0.0
	if demo and not OS.has_feature("web"):
		return
	if _trial > 0.0:
		_trial -= 0.5
		if _trial <= 0.0 and fps < _before * 1.1:
			# Fewer pixels made no difference: something else sets the pace, like a phone's low-power mode, which runs
			# browsers at 30. Take the sharper picture back, and wait longer each time before trying again.
			_patience *= 3.0
			_rest = _patience
			_sharpen(-1)
		return
	_rest -= 0.5
	_slow = _slow + 0.5 if fps < 50 and _rest <= 0.0 else 0.0
	_quick = _quick + 0.5 if fps >= 58 else 0.0
	if _slow >= 1.5 and quality < SHARP.size() - 1:
		_slow = 0.0
		_before = fps
		_trial = 2.0
		_sharpen(1)
	elif _quick >= 12.0 and quality > 0 and _raises < 2:
		_raises += 1
		_quick = 0.0
		_sharpen(-1)


func _sharpen(step: int) -> void:
	quality += step
	if OS.has_feature("web"):
		JavaScriptBridge.eval("window.sharpness=%.2f" % SHARP[quality]) # the canvas follows on the next frame
	fit()
