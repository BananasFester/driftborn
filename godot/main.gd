extends Node
## The playable slice: fly, shoot and mine, with Reavers that turn up once the last fight's damage is mended.

const SHARP: Array[float] = [1.0, 0.75, 0.58, 0.45] ## The picture's resolution at each step of `quality`.
const TALL := 760.0 ## World units from the top of the screen to the bottom at normal zoom, whatever the screen.
const WIDE := 0.55 ## The furthest zoom, as a share of the normal one: guns reach to about the screen's edge.
const CLOSE := 2.4

var sim: Sim
var show: Show
var frame: Frame
var sound := Sound.new()
var sticks := Sticks.new()
var hud: Hud
var status: Status
var radar: Radar
var patrol := Patrol.new()
var state := &"title" ## title, fly or lost
var lost_at := 0.0
var css := Vector2(1280, 720) ## Window size in CSS pixels (device pixels over the screen's scale).
var ratio := 1.0
var cam := Vector2.ZERO
var scripted := false ## Set by demos, which fill in sim.controls themselves.
var demo: Demo
var fps := 60
var busy := 0.0 ## Milliseconds of script in a frame (web only).
var quality := 0
var zoom := 1.0 ## What the player asked for: 1 is normal, less shows more space. Remembered between visits.
var closeup := 1.0 ## 1 on the title screen, easing to 0 in flight: how far the camera has moved in on the ship.
var in_reach: Rock ## What MINE would cut (touch only).

var _slow := 0.0 ## Seconds of low frame rate in a row.
var _quick := 0.0
var _raises := 0
var _trial := 0.0 ## Seconds left to see whether the last drop in quality helped.
var _before := 0 ## The frame rate before it.
var _rest := 2.0 ## Seconds until quality may drop again.
var _patience := 10.0
var _ticks := 0
var _tick_time := 0.0
var _zoom := 1.0 ## `zoom`, eased.
var _keep_zoom := 0.0 ## Seconds until a new zoom is stored.
var _look := 0.0
var _rehearsal := 0 ## Frames of it so far (see `_rehearse`), or -1 once it's over.
var _began := 0
var _hinted := false
var _watched := false ## The address ends in ?debug: tell the page what's going on, for tools/godot/drive.mjs.


func _ready() -> void:
	Look.setup()
	frame = Frame.new()
	add_child(frame)
	hud = Hud.new(self)
	status = Status.new(self)
	radar = Radar.new(self)
	restart()
	show.warm()
	_began = Time.get_ticks_msec()
	# Shapes first, then text: the graphics chip gets each kind in one go.
	var layer := CanvasLayer.new()
	for h: Hud in [status, radar, hud]:
		layer.add_child(h)
	for h: Hud in [status, radar, hud]:
		layer.add_child(h.words)
	add_child(layer)
	get_window().size_changed.connect(fit)
	fit()
	if OS.has_feature("web"):
		sticks.on = bool(JavaScriptBridge.eval("matchMedia('(pointer: coarse)').matches"))
		var want: Variant = JavaScriptBridge.eval("new URLSearchParams(location.search).get('demo') || ''")
		if want:
			demo = Demo.new(self, want)
		_watched = bool(JavaScriptBridge.eval("new URLSearchParams(location.search).has('debug')"))
		zoom = clampf(float(str(JavaScriptBridge.eval("(() => { try { return localStorage.getItem('driftborn.preview.zoom') || 1 } catch { return 1 } })()"))), WIDE, CLOSE)
		_zoom = zoom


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
	patrol = Patrol.new()
	in_reach = null


## Behind the loading page, a Reaver is shot at and blown up. Browsers run code slowly until it's been used for a while,
## and build a shader when it's first drawn: better here than in the first real fight.
func _rehearse() -> void:
	var p := sim.player
	if _rehearsal == 0:
		sound.still = true
		for s in sim.add_pack(["reaver_raider"], 240, 260):
			show.add_ship(s, "reavers")
			s.target = p
	var foe := sim.ships[-1]
	var c := sim.controls
	c.thrust = 1.0
	c.fire = true
	c.fire_at = foe.pos
	c.aim = foe.pos
	if _rehearsal == 30 and foe != p:
		sim.damage(foe, 99999.0, p, foe.core)
	_rehearsal += 1
	if _rehearsal < 60 and Time.get_ticks_msec() - _began < 2500:
		return
	_rehearsal = -1
	sim.controls = Sim.Controls.new()
	restart()
	sound.still = false
	if demo:
		demo.begin()
	if OS.has_feature("web"):
		JavaScriptBridge.eval("window.ready && window.ready()")


func begin() -> void:
	if state == &"lost":
		restart()
	state = &"fly"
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
	Ink.paint.set_shader_parameter("u", ratio)
	for h: Hud in [status, radar, hud]:
		h.u = ratio
		h.css = css
		h.pad = sticks.pad


func _process(delta: float) -> void:
	_pace(delta)
	var dt := minf(delta, 0.05)
	if show.freeze > 0.0:
		show.freeze -= dt
		dt *= 0.2
	if _rehearsal >= 0:
		_rehearse()
	elif demo:
		demo.act(sim.time)
	elif not scripted:
		_control()
	var waiting := state == &"fly" and hud.upright() # everything stands still until the phone is turned back
	if state == &"fly" and not demo and _rehearsal < 0 and not waiting:
		_patrol(dt)
		_trade()
	var steps := 0 if waiting else 2 if dt > 0.026 else 1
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
	_zoom_step(delta)
	frame.zoom = lerpf(clampf(css.y / TALL, 0.4, 2.2) * _zoom, clampf(css.length() / 1200.0, 0.7, 2.0) * 2.1, near) * ratio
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
	hud.refresh()
	if _watched:
		JavaScriptBridge.eval("(window.clock = window.clock || []).push(%f)" % sim.time)
		if Engine.get_process_frames() % 4 == 0:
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
		"cam": [frame.cam.x, frame.cam.y], "scale": frame.zoom / ratio, "reach": p.mining_reach, "zoom": zoom, "time": sim.time, "busy": busy,
		"credits": sim.cargo[&"credits"], "laser": p.miner != null, "marked": in_reach != null, "quiet": patrol.quiet, "fights": patrol.fights, "mending": sim.repairing(),
		"out": p.parts.filter(func(m: Ship.Part) -> bool: return m.down).size(), "guns": p.guns.size(), "shield": p.shield, "said": show.said.map(func(m: Dictionary) -> Array: return [m.at, m.text]),
		"rock": [rock.pos.x, rock.pos.y, rock.radius] if rock else null,
		"foe": [foe.pos.x, foe.pos.y, foe.hull / foe.max_hull, foe.routed] if foe else null,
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
		if sticks.mining:
			in_reach = sim.rock_in_reach()
			if in_reach:
				c.mine = true
				c.mine_at = in_reach.pos
			else:
				show.warn(&"no_rock" if p.miner else &"no_miner")
		elif sim.time > _look:
			_look = sim.time + 0.12
			in_reach = sim.rock_in_reach()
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
			if not _zoom_button(at):
				sticks.press(e.index, at)
		elif sticks.release(e.index):
			_line_tapped(at)
	elif e is InputEventScreenDrag:
		sticks.drag(e.index, e.position / ratio)
	elif e is InputEventMouseButton and e.pressed:
		if e.button_index == MOUSE_BUTTON_WHEEL_UP or e.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			zoom_by(pow(1.1 if e.button_index == MOUSE_BUTTON_WHEEL_UP else 1.0 / 1.1, clampf(e.factor, 0.2, 2.0) if e.factor > 0.0 else 1.0))
		elif state != &"fly":
			start = true
		else:
			_line_tapped(e.position / ratio)
	elif e is InputEventKey and e.pressed and not e.echo:
		if state != &"fly" and e.physical_keycode in [KEY_SPACE, KEY_ENTER]:
			start = true
		elif e.physical_keycode == KEY_F3:
			_call()
		elif e.physical_keycode in [KEY_EQUAL, KEY_KP_ADD]:
			zoom_by(1.2)
		elif e.physical_keycode in [KEY_MINUS, KEY_KP_SUBTRACT]:
			zoom_by(1.0 / 1.2)
		elif e.physical_keycode == KEY_M:
			sound.toggle()
	if start and not demo and (state == &"title" or sim.time - lost_at > 1.6):
		begin()


func _zoom_button(at: Vector2) -> bool:
	for closer: bool in [true, false]:
		if at.distance_to(sticks.zoom_at(closer)) < 25.0:
			zoom_by(1.25 if closer else 0.8)
			return true
	return false


## The lines under the radar: one turns the sound off and on, one calls the next Reaver. On a phone they only answer to
## a tap (Sticks.release): a thumb that lands there to aim mustn't start a fight.
func _line_tapped(at: Vector2) -> void:
	if at.x < css.x - sticks.pad.z - 120.0:
		return
	var row := floori((at.y - sticks.pad.y - 120.0) / 28.0)
	if row == 1:
		sound.toggle()
	elif row == 2:
		_call()


func zoom_by(by: float) -> void:
	zoom = clampf(zoom * by, WIDE, CLOSE)
	_keep_zoom = 1.0


func _zoom_step(delta: float) -> void:
	if sticks.pinch != 1.0:
		zoom_by(sticks.pinch)
		sticks.pinch = 1.0
	_zoom = lerpf(_zoom, zoom, 1.0 - exp(-12.0 * delta))
	if _keep_zoom > 0.0:
		_keep_zoom -= delta
		if _keep_zoom <= 0.0 and OS.has_feature("web"):
			JavaScriptBridge.eval("try { localStorage.setItem('driftborn.preview.zoom', '%.3f') } catch {}" % zoom)


## Sends in the next Reavers without waiting for the quiet to end.
func _call() -> void:
	if state == &"fly" and not sim.player.dead:
		spawn(patrol.next())


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT or what == NOTIFICATION_WM_WINDOW_FOCUS_OUT:
		sticks.release_all()


func _patrol(dt: float) -> void:
	var was := patrol.quiet
	var pack := patrol.step(sim, dt)
	if pack:
		spawn(pack)
	elif patrol.quiet and not was and not sim.player.dead:
		show.say("All clear. MOTH is patching the hull." if sim.player.hull < sim.player.max_hull * 0.99 else "All clear.", Hud.GOOD)


## A full hold is sold where it stands: there's no station to take it to yet.
func _trade() -> void:
	if sim.cargo_free() <= 0:
		show.say(("Hold sold for %d credits." if sim.cargo[&"credits"] > 400 else "Hold full. A passing hauler buys it for %d credits.") % sim.sell(), Show.PRICE[&"credits"])
		sound.ui(&"pickup")


## Ships that come for the player, from beyond the edge of the screen (or from `near`, for demos).
func spawn(pack: Array, near := 0.0, far := 0.0) -> void:
	if near <= 0.0:
		near = maxf(1100.0, frame.size.length() * 0.5 / frame.zoom + 150.0)
		far = near + 200.0
	Pilot.aggro = maxf(1500.0, far + 200.0)
	for s in sim.add_pack(pack, near, far):
		show.add_ship(s, "reavers")
		s.target = sim.player
	sound.at(&"contact", sim.ships[-1].pos)
	show.say("Reaver closing in" if pack.size() == 1 else "%d Reavers closing in" % pack.size(), Color(1.0, 0.45, 0.4))


## Counts frames, and trades resolution for speed when the device can't keep up. A few missed frames a second already
## feel rough, so it doesn't take many.
func _pace(delta: float) -> void:
	_ticks += 1
	_tick_time += delta
	if _tick_time < 0.5:
		return
	fps = roundi(_ticks / _tick_time)
	_ticks = 0
	_tick_time = 0.0
	if OS.has_feature("web"):
		busy = float(JavaScriptBridge.eval("window.busy || 0"))
	if demo and not OS.has_feature("web"):
		return
	if _trial > 0.0:
		_trial -= 0.5
		if _trial <= 0.0 and fps < _before + (60 - _before) * 0.35:
			# Fewer pixels made no difference: something else sets the pace, like a phone's low-power mode, which runs
			# browsers at 30. Take the sharper picture back, and wait longer each time before trying again.
			_patience *= 3.0
			_rest = _patience
			_sharpen(-1)
			if sticks.on and fps > 26 and fps < 33 and not _hinted:
				_hinted = true
				show.say("30 frames a second. If your phone is in Low Power Mode, that's why.", Hud.INK)
		return
	_rest -= 0.5
	_slow = _slow + 0.5 if fps < 56 and _rest <= 0.0 else 0.0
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
