class_name Show
extends Events
## Turns what happens in the simulation into light, fire, debris, shake and sound.

enum {GLOW, MUZZLE, RING, BLAST, BOLT, SHELL}
enum {FIRE, SMOKE, DUST}
enum {PLATE, STONE, GLASS}

const HOT := Color(1.0, 0.62, 0.26)
const EMBER := Color(1.0, 0.70, 0.36)
const SOOT := Color(0.25, 0.24, 0.235)
const GREY := Color(0.55, 0.49, 0.43)
const STEEL := Color(0.50, 0.53, 0.58)
const ROCK := Color(0.46, 0.39, 0.33)
const ICE := Color(0.56, 0.94, 1.0)
const LASER := Color(0.49, 1.0, 0.70)
const PRICE := {&"scrap": Color(0.72, 0.77, 0.84), &"ore": Color(1.0, 0.66, 0.30), &"crystal": Color(0.45, 0.92, 1.0), &"credits": Color(1.0, 0.84, 0.35)}
const KINDS: Array[StringName] = [&"scrap", &"ore", &"crystal", &"credits"]

var sim: Sim
var frame: Frame
var sound: Sound
var lights := Lights.new()
var views: Dictionary[Ship, ShipView] = {}
var rocks: Dictionary[Rock, RockView] = {}

var trauma := 0.0 ## Camera shake, 0..1.
var kick := Vector2.ZERO ## A shove to the camera, in world units.
var jolt := 0.0
var freeze := 0.0 ## Seconds of slowed time left after something big.
var said: Array[Dictionary] = [] ## Messages for the HUD.
var gains: Dictionary[StringName, Vector2] = {} ## What was just collected: (amount, time).
var lead_lock: Ship

var _under: Bursts
var _puffs: Bursts
var _sparks: Bursts
var _chips: Bursts
var _flares: Bursts
var _bolts: Bursts
var _rock_layer := Node2D.new()
var _ship_layer := Node2D.new()
var _shield_layer := Node2D.new()
var _pickups: MultiMeshInstance2D
var _pickup_data := PackedFloat32Array()
var _beam: MeshInstance2D
var _beam_mat: ShaderMaterial
var _beam_on := 0.0
var _wrecks: Array[ShipView] = []
var _shards: Array[Dictionary] = []
var _later: Array[Dictionary] = []
var _glows: Dictionary[Sim.Shot, Lights.Flash] = {}
var _debt := Vector4.ZERO ## Mining sparks, chips, dust and glow owed.
var _warned: Dictionary[StringName, float] = {}
var _shielded := false
var _alarm_at := 0.0
var _warming := 0 ## Frames left in which everything is drawn, seen or not.
var _dummies: Array[Node] = []


func setup(world: Frame, noise: Sound) -> void:
	frame = world
	sound = noise
	var smoke := {"puffs": Look.tex("smoke")}
	_under = Bursts.new("puff", Look.octet, 64, smoke)
	_puffs = Bursts.new("puff", Look.octet, 96, smoke)
	_sparks = Bursts.new("spark", Look.hexadec, 96)
	_chips = Bursts.new("chip", Look.octet, 64)
	_flares = Bursts.new("flare", Look.quad, 128, {"noise": Look.tex("nebula")})
	_bolts = Bursts.new("flare", Look.quad, 160, {"noise": Look.tex("nebula")})
	_pickups = MultiMeshInstance2D.new()
	_pickups.multimesh = MultiMesh.new()
	_pickups.multimesh.transform_format = MultiMesh.TRANSFORM_2D
	_pickups.multimesh.use_colors = true
	_pickups.multimesh.use_custom_data = true
	_pickups.multimesh.mesh = Look.quad
	_pickups.multimesh.instance_count = 64
	_pickup_data.resize(64 * 16)
	_pickups.material = Look.material("pickup")
	Look.bounds(_pickups, 1e7)
	_beam_mat = Look.material("beam", {"noise": Look.tex("nebula")})
	_beam = MeshInstance2D.new()
	_beam.mesh = Look.quad
	_beam.material = _beam_mat
	Look.bounds(_beam, 1e7)
	for n: Node in [_under, _rock_layer, _pickups, _ship_layer, _chips, _beam, _bolts, _puffs, _sparks, _flares, _shield_layer]:
		frame.world.add_child(n)


## Draws one of everything for a few frames, too small or dark to see. A shader is built when it's first drawn, which
## stops the game for a tenth of a second: better behind the loading page than at the first shot.
func warm() -> void:
	_warming = 3
	for b: Bursts in [_under, _puffs, _sparks, _chips, _flares, _bolts]:
		b.add(sim.time, frame.cam, Vector2.ZERO, Vector2.ZERO, 0, 0.3, Color(0, 0, 0, 0), 0.001, 0, 1)
	var rock := MeshInstance2D.new()
	rock.mesh = Look.blob
	rock.material = Look.material("rock")
	rock.transform = Transform2D(0.0, Vector2(0.001, 0.001), 0.0, frame.cam)
	frame.world.add_child(rock)
	_dummies.append(rock)


func _warm() -> void:
	_warming -= 1
	for n: CanvasItem in [_pickups, _beam, views[sim.player].shield]:
		n.visible = true
	_pickups.multimesh.visible_instance_count = 1
	if _warming == 0:
		for n in _dummies:
			n.queue_free()
		_dummies.clear()


func add_rock(r: Rock) -> void:
	var v := RockView.new(r)
	rocks[r] = v
	_rock_layer.add_child(v)


func add_ship(s: Ship, look: String) -> ShipView:
	var v := ShipView.new(s, look)
	views[s] = v
	_ship_layer.add_child(v)
	_shield_layer.add_child(v.shield)
	return v


func say(text: String, color := Color(0.86, 0.9, 0.94)) -> void:
	said.append({"text": text, "color": color, "at": sim.time})
	if said.size() > 4:
		said.pop_front()


func after(wait: float, what: Callable) -> void:
	_later.append({"at": sim.time + wait, "do": what})


func shake(at: Vector2, amount: float) -> void:
	trauma = minf(1.0, trauma + amount * clampf(1.4 - at.distance_to(frame.cam) / 900.0, 0.0, 1.0))


# ------------------------------------------------------------------------------------------------ each frame

func sync(dt: float) -> void:
	var now := sim.time
	for i in range(_later.size() - 1, -1, -1):
		if now >= _later[i].at:
			var what: Callable = _later[i].do
			_later.remove_at(i)
			what.call()
	var near := frame.seen(180.0)
	lights.begin(frame.seen(40.0))
	# What's off screen isn't kept up to date, so it has to be hidden: its picture is where it was last seen.
	for r: Rock in rocks:
		var v := rocks[r]
		v.visible = near.has_point(r.pos)
		if v.visible:
			v.place()
			if r.kind == &"crystal":
				lights.add(r.pos, 30.0, r.radius * 3.4, Color(0.35, 0.85, 1.0), 0.75 + 0.1 * sin(now * 1.3 + r.base))
	for s: Ship in views:
		var v := views[s]
		v.visible = near.has_point(s.pos)
		if v.visible:
			v.sync(dt, now)
			_run(v, dt, now)
		else:
			v.shield.visible = false
	for i in range(_wrecks.size() - 1, -1, -1):
		var v := _wrecks[i]
		v.sync(dt, now)
		if now - v.broke_at > 4.6:
			_wrecks.remove_at(i)
			v.shield.queue_free()
			v.queue_free()
	for i in range(_shards.size() - 1, -1, -1):
		var h := _shards[i]
		var t: float = (now - h.born) / 2.6
		var v: MeshInstance2D = h.view
		v.position += h.vel * dt
		v.rotation += h.spin * dt
		(v.material as ShaderMaterial).set_shader_parameter("shard", Vector4(h.at, h.half, maxf(0.0, t * 1.5 - 0.45) * h.size, 0.0))
		if t >= 1.0:
			_shards.remove_at(i)
			v.queue_free()
	_draw_pickups(now)
	_beam_on = maxf(0.0, _beam_on - dt * 9.0)
	_beam.visible = _beam_on > 0.02
	_beam_mat.set_shader_parameter("power", _beam_on)
	if _warming > 0:
		_warm()
	lights.commit(now)
	for b: Bursts in [_under, _puffs, _sparks, _chips, _flares, _bolts]:
		b.flush(now)
	_watch(now)
	trauma = maxf(0.0, trauma - dt * 1.5)
	jolt = maxf(0.0, jolt - dt * 3.0)
	kick *= exp(-11.0 * dt)


## The player's own ship: shields giving out, and an alarm while the hull is nearly gone.
func _watch(now: float) -> void:
	var p := sim.player
	if p.shield <= 0.0 and _shielded and not p.dead:
		sound.ui(&"shield_down")
	_shielded = p.shield > 0.0
	if p.dead or p.hull > p.max_hull * 0.3:
		_alarm_at = now
	elif now >= _alarm_at:
		_alarm_at = now + 6.0
		sound.ui(&"alarm")


## Engines and wounds of a ship that's on screen.
func _run(v: ShipView, dt: float, now: float) -> void:
	var s := v.ship
	if not v.nozzles.is_empty():
		var mid := Vector2.ZERO
		for n in v.nozzles:
			mid += n
		mid = mid / v.nozzles.size() - Vector2(10.0 + 8.0 * v.power, 0)
		lights.add(s.world(mid), 9.0, 70.0 + 85.0 * v.power, v.engine, 0.5 + 2.6 * v.power)
	if v.power > 0.4 and randf() < dt * 26.0 * v.power:
		var n := v.nozzles[randi() % v.nozzles.size()] if not v.nozzles.is_empty() else Vector2.ZERO
		_sparks.add(now, s.world(n), s.vel * 0.6, Vector2.from_angle(s.angle + PI) * 190.0, 0.22, 0.45, v.engine, 0.7, 0, 2)
	if now > v.smoke_at:
		var worst: Ship.Part = null
		var lost := 0
		for p in s.parts:
			if p.down:
				lost += 1
				if not worst or randf() < 1.0 / lost:
					worst = p
		if worst:
			v.smoke_at = now + randf_range(0.10, 0.22) / minf(3.0, sqrt(lost))
			var at := s.world(worst.at + Vector2(randf_range(-6, 6), randf_range(-6, 6)))
			_puffs.add(now, at, s.vel * 0.55, Vector2(16, 0), PI, 1.7, Color(SOOT, 0.55), 8.5, SMOKE, 2)
			if randf() < 0.22:
				_sparks.add(now, at, s.vel, Vector2(110, 0), PI, 0.5, EMBER, 0.8, 0, 5)
				lights.flash(now, at, s.vel, 8.0, 46.0, HOT, 1.3, 0.13)
		else:
			v.smoke_at = now + 0.3


func _draw_pickups(now: float) -> void:
	var list := sim.pickups
	_pickups.visible = not list.is_empty()
	if list.is_empty():
		return
	var n := mini(64, list.size())
	for i in n:
		var p := list[i]
		var o := i * 16
		var c: Color = PRICE[p.kind]
		_pickup_data[o] = 1.0
		_pickup_data[o + 1] = 0.0
		_pickup_data[o + 2] = p.spin * now
		_pickup_data[o + 3] = p.pos.x
		_pickup_data[o + 4] = 0.0
		_pickup_data[o + 5] = 1.0
		_pickup_data[o + 6] = 0.0
		_pickup_data[o + 7] = p.pos.y
		_pickup_data[o + 8] = c.r
		_pickup_data[o + 9] = c.g
		_pickup_data[o + 10] = c.b
		_pickup_data[o + 11] = 1.0
		_pickup_data[o + 12] = KINDS.find(p.kind)
		_pickup_data[o + 13] = absf(p.spin)
		_pickup_data[o + 14] = 6.5 * minf(1.0, p.life * 2.0)
		_pickup_data[o + 15] = 0.0
	_pickups.multimesh.visible_instance_count = n
	RenderingServer.multimesh_set_buffer(_pickups.multimesh.get_rid(), _pickup_data)


# ------------------------------------------------------------------------------------------------ recipes

func boom(at: Vector2, drift: Vector2, size: float, power: float) -> void:
	var now := sim.time
	var ring := Vector2(1, 0)
	_flares.add(now, at, drift, Vector2.ZERO, 0, 0.26, HOT, size * 3.3, BLAST, 1)
	if size > 14.0:
		_flares.add(now, at, drift, Vector2.ZERO, 0, 0.42, Color(1.0, 0.72, 0.5, 0.22), size * 3.4, RING, 1)
	_puffs.add(now, at, drift * 0.5, ring * size * 3.0, PI, 0.85, Color(SOOT, 0.95), size * 0.66, FIRE, 8)
	_puffs.add(now, at, drift * 0.4, ring * size * 1.6, PI, 2.4, Color(SOOT, 0.72), size * 0.75, SMOKE, 6)
	_sparks.add(now, at, drift, ring * size * 13.0, PI, 1.0, EMBER, 1.2, 0, 16)
	lights.flash(now, at, drift * 0.5, 34.0, size * 10.0, HOT, power, 0.55)


func hit_sparks(at: Vector2, back: Vector2, drift: Vector2, color: Color, much: float) -> void:
	var now := sim.time
	_sparks.add(now, at, drift, back * 330.0 * sqrt(much), 0.9, 0.5, color, 1.0, 0, clampi(int(7 * much), 4, 16))
	_flares.add(now, at, drift, Vector2.ZERO, 0, 0.11, color, 17.0 * sqrt(much), GLOW, 1)
	lights.flash(now, at, drift, 10.0, 90.0 * sqrt(much), color, 2.0 * much, 0.16)


# ------------------------------------------------------------------------------------------------ events

func shot(s: Ship, p: Ship.Part, gun: Rules.Weapon, b: Sim.Shot) -> void:
	var now := sim.time
	var heavy := gun.damage > 20.0
	var dir := (b.vel - s.vel * 0.5).normalized()
	var v: ShipView = views.get(s)
	var reach: float = v.muzzle.get(p, 8.0) if v else 8.0
	var tip := b.pos + dir * reach
	b.slot = _bolts.add(now, b.pos, Vector2.ZERO, b.vel, 0, b.life, gun.color, gun.size * (1.15 if heavy else 1.0), SHELL if heavy else BOLT, 1)
	_flares.add(now, tip, s.vel, dir, 0, 0.10 if heavy else 0.065, gun.color, 24.0 if heavy else 12.0, MUZZLE, 1)
	lights.flash(now, tip, s.vel, 12.0, 190.0 if heavy else 105.0, gun.color, 4.2 if heavy else 1.8, 0.14 if heavy else 0.085)
	_glows[b] = lights.flash(now, b.pos, b.vel, 7.0, 120.0 if heavy else 72.0, gun.color, 2.0 if heavy else 0.85, b.life, true)
	if heavy:
		_puffs.add(now, tip, s.vel * 0.8, dir * 95.0, 0.5, 0.7, Color(0.5, 0.47, 0.44, 0.4), 7.5, SMOKE, 4)
		_sparks.add(now, tip, s.vel, dir * 420.0, 0.28, 0.32, EMBER, 0.9, 0, 7)
	if s == sim.player and heavy:
		kick -= dir * 5.0
		shake(tip, 0.10)
	sound.at(&"cannon" if heavy else &"reaver" if s.faction == &"reavers" else gun.sound, tip, 1.0 if s == sim.player else 0.85, gun.pitch)


func shot_gone(b: Sim.Shot) -> void:
	var now := sim.time
	if b.life > 0.0:
		_bolts.stop(b.slot, now - (b.gun.reach / b.gun.speed - b.life))
	var f: Lights.Flash = _glows.get(b)
	if f:
		f.life = 0.0
		_glows.erase(b)


func ship_hit(s: Ship, p: Ship.Part, at: Vector2, b: Sim.Shot, shielded: bool) -> void:
	var now := sim.time
	var back := -b.vel.normalized()
	var much := clampf(b.gun.damage / 11.0, 0.7, 2.6)
	var v: ShipView = views.get(s)
	if shielded:
		if v:
			v.shield_hit((at - s.pos).normalized().slerp(back, 0.4), now, minf(1.4, 0.65 + much * 0.3))
		hit_sparks(at + back * 6.0, back, s.vel, Color(0.5, 0.85, 1.0), much * 0.55)
		sound.at(&"shield_hit", at, (0.6 + much * 0.2) * (1.15 if s == sim.player else 0.85))
	else:
		if v:
			v.heat(p, 0.45 * much)
		hit_sparks(at, back, s.vel, EMBER, much)
		_chips.add(now, at, s.vel * 0.8, back * 120.0, 1.1, 1.2, Color(STEEL, 0.9), 2.3 + much * 0.5, PLATE, 2 if much < 1.5 else 6)
		_puffs.add(now, at, s.vel * 0.7, back * 45.0, 1.0, 0.75, Color(SOOT, 0.55), 5.0 + much * 2.0, SMOKE, 2 if much < 1.5 else 4)
		if much > 1.5:
			_puffs.add(now, at, s.vel * 0.7, back * 60.0, 1.4, 0.45, Color(SOOT, 0.9), 9.0, FIRE, 5)
			_flares.add(now, at, s.vel, Vector2.ZERO, 0, 0.3, Color(1.0, 0.75, 0.5, 0.5), 42.0, RING, 1)
		sound.at(&"hit_heavy" if much > 1.5 else &"hit", at, (0.55 + much * 0.25) * (1.2 if s == sim.player else 0.85), 0.9 if s == sim.player else 1.0)
	if s == sim.player:
		shake(at, 0.05 + 0.10 * much * (0.4 if shielded else 1.0))
		kick -= back * 1.6 * much
		if not shielded:
			jolt = minf(1.0, jolt + 0.25 * much)


func rock_hit(r: Rock, at: Vector2, b: Sim.Shot) -> void:
	var now := sim.time
	var back := ((at - r.pos).normalized() - b.vel.normalized()).normalized()
	var much := clampf(b.gun.damage / 11.0, 0.7, 2.6)
	var icy := r.kind == &"crystal"
	hit_sparks(at, back, r.vel, ICE if icy else EMBER, much * 0.6)
	_puffs.add(now, at, r.vel, back * 40.0, 1.0, 1.3, Color(GREY, 0.6), 7.0 + much * 2.5, DUST, 3 if much < 1.5 else 6)
	_chips.add(now, at, r.vel, back * 95.0, 1.0, 1.7, Color(ICE if icy else ROCK, 0.25), 2.2 + much, GLASS if icy else STONE, 3 if much < 1.5 else 7)
	sound.at(&"rock_hit", at, 0.4 + much * 0.25)


func part_down(s: Ship, p: Ship.Part) -> void:
	var now := sim.time
	var at := s.world(p.at)
	boom(at, s.vel, 15.0, 5.0)
	_chips.add(now, at, s.vel, Vector2(170, 0), PI, 2.3, Color(STEEL, 1.0), 4.4, PLATE, 8)
	var v: ShipView = views.get(s)
	if v:
		v.heat(p, 1.3)
	shake(at, 0.34 if s == sim.player else 0.16)
	if s == sim.player:
		jolt = 1.0
		say("%s knocked out" % p.def.name, Color(1.0, 0.52, 0.42))
	sound.at(&"module_break", at, 1.0)


func ship_routed(_s: Ship) -> void:
	say("Reaver's guns are out. It's running.", Color(0.62, 0.9, 0.5))


func ship_left(s: Ship) -> void:
	var v: ShipView = views.get(s)
	if v: # a wreck is already in `_wrecks`
		views.erase(s)
		v.shield.queue_free()
		v.queue_free()


func ship_destroyed(s: Ship) -> void:
	var now := sim.time
	var v: ShipView = views.get(s)
	views.erase(s)
	if v:
		v.break_up(now)
		_wrecks.append(v)
	var big := s.radius
	boom(s.pos, s.vel, big * 0.95, 8.0)
	_flares.add(now, s.pos, s.vel, Vector2.ZERO, 0, 0.85, Color(0.80, 0.88, 1.0, 0.42), big * 5.6, RING, 1)
	_puffs.add(now, s.pos, s.vel * 0.4, Vector2(big * 5.0, 0), PI, 1.35, Color(SOOT, 0.95), big * 0.62, FIRE, 8)
	_puffs.add(now, s.pos, s.vel * 0.4, Vector2(big * 2.6, 0), PI, 1.0, Color(SOOT, 0.95), big * 0.8, FIRE, 8)
	_under.add(now, s.pos, s.vel * 0.3, Vector2(big * 2.4, 0), PI, 4.6, Color(SOOT, 0.5), big * 1.15, SMOKE, 8)
	for i in 3:
		_chips.add(now, s.pos, s.vel, Vector2(150 + 90 * i, 0), PI, 3.4, Color(STEEL, 1.0), 6.5 - i * 1.4, PLATE, 8)
		_sparks.add(now, s.pos, s.vel, Vector2(340 + 190 * i, 0), PI, 1.6, EMBER, 1.5, 0, 16)
	frame.wave(now, s.pos, 420.0, 0.075, 0.75)
	shake(s.pos, 0.85)
	freeze = 0.07
	sound.at(&"explosion", s.pos, 1.0)
	# What's left cooks off over the next second.
	for i in 5:
		var p: Ship.Part = s.parts.pick_random()
		after(randf_range(0.12, 1.1), func() -> void:
			var at := s.world(p.at * 1.7) + s.vel * (sim.time - now) * 0.8
			boom(at, s.vel * 0.7, randf_range(9, 17), 3.5)
			sound.at(&"module_break", at, 0.55, randf_range(0.8, 1.1)))
	if s == sim.player:
		say("Ship lost", Color(1.0, 0.42, 0.42))
	else:
		say("%s destroyed" % s.name, Color(0.62, 0.9, 0.5))


func bump(s: Ship, at: Vector2, speed: float) -> void:
	var now := sim.time
	var much := clampf(speed / 170.0, 0.3, 2.2)
	_puffs.add(now, at, Vector2.ZERO, Vector2(55, 0), PI, 1.3, Color(GREY, 0.6), 9.0 * much, DUST, 5)
	_chips.add(now, at, Vector2.ZERO, Vector2(85, 0) * much, PI, 1.6, Color(ROCK, 0.2), 3.0, STONE, 5)
	_sparks.add(now, at, s.vel * 0.3, Vector2(210, 0) * much, PI, 0.45, EMBER, 0.9, 0, 8)
	if s == sim.player:
		shake(at, 0.2 * much)
	sound.at(&"bump", at, minf(1.0, 0.4 * much))


func mining(_s: Ship, from: Vector2, to: Vector2, dir: Vector2, r: Rock, touching: bool, dt: float) -> void:
	var now := sim.time
	_beam_on = 1.0
	_beam_mat.set_shader_parameter("ends", Vector4(from.x, from.y, to.x, to.y))
	lights.flash(now, from, Vector2.ZERO, 8.0, 60.0, LASER, 1.3, 0.05)
	sound.mining(touching)
	if not r:
		return
	var flick := randf_range(0.7, 1.25)
	lights.flash(now, to - dir * 5.0, Vector2.ZERO, 13.0, 150.0, LASER, 2.9 * flick, 0.06)
	_debt += Vector4(38, 14, 6, 12) * dt * (1.0 if touching else 0.4)
	var out := (to - r.pos).normalized().slerp(-dir, 0.45)
	var icy := r.kind == &"crystal"
	if _debt.x >= 4.0:
		_debt.x -= 4.0
		_sparks.add(now, to, r.vel, out * 270.0, 1.0, 0.55, Color(1.0, 0.85, 0.5) if randf() < 0.6 else LASER, 0.85, 0, 4)
	if _debt.y >= 3.0:
		_debt.y -= 3.0
		_chips.add(now, to, r.vel, out * 92.0, 0.95, 1.5, Color(ICE if icy else ROCK, 0.9), 2.1, GLASS if icy else STONE, 3)
	if _debt.z >= 1.0:
		_debt.z -= 1.0
		_puffs.add(now, to, r.vel, out * 34.0, 0.8, 1.35, Color(GREY, 0.42), 8.5, DUST, 2)
	if _debt.w >= 1.0:
		_debt.w -= 1.0
		_flares.add(now, to, r.vel, Vector2.ZERO, 0, 0.10, LASER, randf_range(9, 17), GLOW, 1)


func rock_cut(r: Rock, c: Rock.Cut) -> void:
	var now := sim.time
	rocks[r].show_cuts()
	var at := r.to_world(c.at)
	var out := (at - r.pos).normalized()
	var icy := r.kind == &"crystal"
	_chips.add(now, at, r.vel, out * 75.0, 0.8, 2.2, Color(ICE if icy else ROCK, 0.7), 2.6 + c.r * 0.2, GLASS if icy else STONE, 6)
	_puffs.add(now, at, r.vel, out * 30.0, 1.0, 1.7, Color(GREY, 0.55), 8.0 + c.r * 0.45, DUST, 4)
	sound.at(&"rock_crack", at, 0.55)


func rock_gain(r: Rock, _at: Vector2, units: int) -> void:
	_gain(r.kind, units)


func rock_gone(r: Rock) -> void:
	var now := sim.time
	var v := rocks[r]
	rocks.erase(r)
	var n := 5
	var turn := randf() * TAU
	for i in n:
		var a := wrapf(turn + (i + randf_range(-0.2, 0.2)) * TAU / n, -PI, PI)
		var piece := MeshInstance2D.new()
		piece.mesh = v.mesh
		piece.transform = v.transform
		piece.material = v.mat.duplicate()
		_rock_layer.add_child(piece)
		_shards.append({"view": piece, "born": now, "at": a, "half": PI / n * randf_range(0.85, 1.1), "size": maxf(1.0, r.base / 26.0),
			"vel": r.vel + Vector2.from_angle(a + r.angle) * randf_range(20, 55), "spin": randf_range(-0.9, 0.9)})
	v.queue_free()
	var icy := r.kind == &"crystal"
	_puffs.add(now, r.pos, r.vel, Vector2(r.radius * 1.3, 0), PI, 2.8, Color(GREY, 0.6), r.radius * 0.75, DUST, 8)
	for i in 2:
		_chips.add(now, r.pos, r.vel, Vector2(r.radius * (2.0 + i), 0), PI, 3.0, Color(ICE if icy else ROCK, 0.5), 5.5 - i * 1.5, GLASS if icy else STONE, 8)
	shake(r.pos, 0.2)
	sound.at(&"rock_break", r.pos, 0.9)


func collected(kind: StringName, amount: int, at: Vector2) -> void:
	_flares.add(sim.time, at, sim.player.vel, Vector2.ZERO, 0, 0.22, PRICE[kind], 15.0, GLOW, 1)
	_gain(kind, amount)
	sound.ui(&"pickup")


func _gain(kind: StringName, amount: int) -> void:
	var g: Vector2 = gains.get(kind, Vector2(0, -9))
	gains[kind] = Vector2((g.x if sim.time - g.y < 1.6 else 0.0) + amount, sim.time)


func warn(key: StringName) -> void:
	if sim.time - _warned.get(key, -9.0) < 4.0:
		return
	_warned[key] = sim.time
	say({
		&"cargo_full": "Cargo hold is full.",
		&"no_miner": "The mining laser is knocked out. MOTH patches it once you're clear of the fight.",
		&"no_rock": "Nothing in mining range. Fly closer to a rock.",
	}[key], Color(1.0, 0.7, 0.35))
	sound.ui(&"deny")
