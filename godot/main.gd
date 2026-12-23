extends Node
## The playable slice: fly, shoot, mine, and a Reaver that keeps coming back.

var sim: Sim
var show: Show
var frame: Frame
var sound := Sound.new()
var playing := true
var css := Vector2(1280, 720) ## Window size in CSS pixels (device pixels over the screen's scale).
var ratio := 1.0
var cam := Vector2.ZERO
var scripted := false ## Set by tests, which fill in sim.controls themselves.
var next_foe := 14.0
var foes := 0
var quality := 0
var demo: Demo


func _ready() -> void:
	Look.setup()
	frame = Frame.new()
	add_child(frame)
	restart()
	get_window().size_changed.connect(fit)
	fit()
	if OS.has_feature("web"):
		var want: Variant = JavaScriptBridge.eval("new URLSearchParams(location.search).get('demo') || ''")
		if want:
			demo = Demo.new(self, want)
			demo.begin()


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


func fit() -> void:
	var size := get_window().size
	ratio = maxf(1.0, DisplayServer.screen_get_scale()) if OS.has_feature("web") else 1.0
	css = Vector2(size) / ratio
	frame.resize(size, [1.0, 0.8, 0.65, 0.5][quality], quality < 3)
	frame.zoom = clampf(css.length() / 1200.0, 0.7, 2.0) * ratio


func _process(delta: float) -> void:
	var dt := minf(delta, 0.05)
	if show.freeze > 0.0:
		show.freeze -= dt
		dt *= 0.2
	if demo:
		demo.act(sim.time)
	if playing:
		_foes()
		var steps := 2 if dt > 0.026 else 1
		for i in steps:
			sim.step(dt / steps)
	var p := sim.player
	cam = cam.lerp(p.pos + p.vel * 0.25, 1.0 - exp(-6.0 * dt))
	var t := sim.time * 31.0
	var amp := show.trauma * show.trauma * 15.0
	frame.cam = cam + show.kick + Vector2(sin(t * 1.3) + sin(t * 2.17 + 1.0), sin(t * 1.7 + 2.0) + sin(t * 2.63)) * 0.5 * amp
	sound.ear = cam
	show.sync(dt)
	frame.sync(sim.time, css)
	frame.set_screen("jolt", show.jolt)
	var hull := p.hull / p.max_hull
	frame.set_screen("hurt", 0.0 if p.dead else clampf((0.3 - hull) * 4.0, 0.0, 0.8) * (0.8 + 0.2 * sin(sim.time * 6.0)))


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
	show.say("Reaver closing in", Color(1.0, 0.45, 0.4))
