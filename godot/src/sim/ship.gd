class_name Ship
extends RefCounted
## A ship made of modules on a grid. Local space: +x is the bow, cells are CELL apart, the core sits at (0, 0).
## A module at 0 hp goes `down` but stays on the hull: it's still hit and drawn, and damage passes on towards the core.

const CELL := 20.0
const MAX_SPEED := 520.0
const DRAG := 0.6
const DIRS: Array[Vector2i] = [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]

class Part:
	var cell: Vector2i
	var at: Vector2 ## Centre, in ship space.
	var def: Rules.Module
	var index := 0 ## Position in `parts` (and in the view's per-cell data).
	var hp := 0.0
	var down := false
	var cooldown := 0.0
	var reload := 1.0 ## What the last shot set `cooldown` to; drives the turret's recoil.
	var depth := 0 ## Steps to the core.

var name := ""
var faction := &"player"
var pos := Vector2.ZERO
var vel := Vector2.ZERO
var angle := 0.0
var parts: Array[Part] = []
var grid: Dictionary[Vector2i, Part] = {}
var guns: Array[Part] = []
var core: Part
var miner: Part

var hull := 0.0
var max_hull := 0.0
var shield := 0.0
var max_shield := 0.0
var shield_regen := 0.0
var shield_wait := 0.0
var mass := 1.0
var accel := 0.0
var top_speed := 0.0
var turn_rate := 0.0
var radius := 0.0
var cargo_room := 0.0
var weapon_reach := 0.0
var mining_rate := 0.0
var mining_reach := 0.0
var bolt_speed := 900.0

var thrust := 0.0
var turn := 0.0
var aim := Vector2.INF ## World point its turrets look at.
var aimed_at := -99.0
var dead := false
var attacker: Ship
var attacked_at := -999.0
var damaged_at := -999.0
## Set whenever modules go down or come back, so the view knows to refresh.
var changed := true

# NPC state (see pilot.gd).
var home := Vector2.ZERO
var wander := Vector2.ZERO
var target: Ship
var retarget := 0.0
var fleeing := false
var flee_checked := false
var routed := false
var hold_for: Ship
var hold_wait := 0.0
var hold_until := 0.0
var aim_part: Part
var aim_until := 0.0


func _init(ship_name: String, side: StringName, at: Vector2, layout: Array) -> void:
	name = ship_name
	faction = side
	pos = at
	for c: Array in layout:
		var p := Part.new()
		p.cell = Vector2i(int(c[0]), int(c[1]))
		p.at = Vector2(p.cell) * CELL
		p.def = Rules.modules[StringName(c[2] as String)]
		p.hp = p.def.hp
		p.index = parts.size()
		p.cooldown = randf() * 0.5
		parts.append(p)
		grid[p.cell] = p
	core = grid[Vector2i.ZERO]
	_measure_depth()
	refresh()
	shield = max_shield


func _measure_depth() -> void:
	for p in parts:
		p.depth = 99
	core.depth = 0
	var queue: Array[Part] = [core]
	while not queue.is_empty():
		var p: Part = queue.pop_front()
		for d in DIRS:
			var n: Part = grid.get(p.cell + d)
			if n and n.depth == 99:
				n.depth = p.depth + 1
				queue.append(n)


## Recomputes the stats from the modules that still work.
func refresh() -> void:
	changed = true
	guns.clear()
	miner = null
	var force := 0.0
	var turning := 0.0
	var made := 0.0
	var used := 0.0
	var speeds := 0.0
	mass = 0.0
	hull = 0.0
	max_hull = 0.0
	max_shield = 0.0
	shield_regen = 0.0
	radius = 0.0
	cargo_room = 0.0
	weapon_reach = 0.0
	mining_rate = 0.0
	mining_reach = 0.0
	for p in parts:
		var d := p.def
		hull += p.hp
		max_hull += d.hp
		cargo_room += d.cargo
		if p.down:
			continue
		mass += d.mass
		force += d.thrust
		turning += d.turn
		max_shield += d.shield
		shield_regen += d.shield_regen
		if d.power < 0.0:
			made -= d.power
		else:
			used += d.power
		radius = maxf(radius, p.at.length() + CELL * 0.75)
		if d.weapon:
			guns.append(p)
			weapon_reach = maxf(weapon_reach, d.weapon.reach)
			speeds += d.weapon.speed
		if d.mining_rate > 0.0:
			mining_rate += d.mining_rate
			mining_reach = maxf(mining_reach, d.mining_reach)
			if not miner:
				miner = p
	var powered := made / used if used > made else 1.0
	mass = maxf(1.0, mass)
	accel = force * powered / mass * 40.0
	top_speed = minf(MAX_SPEED, accel / DRAG)
	turn_rate = clampf(turning / sqrt(mass) * 0.35, 0.8, 3.5)
	shield_regen *= powered
	mining_rate *= powered
	bolt_speed = speeds / guns.size() if not guns.is_empty() else 900.0
	shield = minf(shield, max_shield)


## The player's design had guns and all of them are out: the core's own gun takes over.
func core_gun_active() -> bool:
	if not guns.is_empty():
		return false
	for p in parts:
		if p.def.weapon:
			return true
	return false


func move(dt: float) -> void:
	angle = wrapf(angle + clampf(turn, -1.0, 1.0) * turn_rate * dt, -PI, PI)
	var t := clampf(thrust, -1.0, 1.0)
	vel += Vector2.from_angle(angle) * (accel * (t if t >= 0.0 else t * 0.5) * dt)
	vel = (vel * maxf(0.0, 1.0 - DRAG * dt)).limit_length(MAX_SPEED)
	pos += vel * dt
	for p in guns:
		if p.cooldown > 0.0:
			p.cooldown -= dt
	if guns.is_empty() and core.cooldown > 0.0:
		core.cooldown -= dt
	if shield_wait > 0.0:
		shield_wait -= dt
	else:
		shield = minf(max_shield, shield + shield_regen * dt)


func world(local: Vector2) -> Vector2:
	return pos + local.rotated(angle)


## The module under a world point, or the nearest one within `pad` of it.
func part_under(point: Vector2, pad: float) -> Part:
	var l := (point - pos).rotated(-angle)
	var c := Vector2i((l / CELL).round())
	var hit: Part = grid.get(c)
	if hit or pad <= 0.0:
		return hit
	var best: Part = null
	var bd := INF
	var h := CELL * 0.5 + pad
	for dy in range(-1, 2):
		for dx in range(-1, 2):
			var p: Part = grid.get(Vector2i(c.x + dx, c.y + dy))
			if not p:
				continue
			var o := (l - p.at).abs()
			if o.x <= h and o.y <= h and o.x + o.y < bd:
				bd = o.x + o.y
				best = p
	return best


func part_near(point: Vector2) -> Part:
	var l := (point - pos).rotated(-angle)
	var best := parts[0]
	var bd := INF
	for p in parts:
		var d := p.at.distance_squared_to(l)
		if d < bd:
			bd = d
			best = p
	return best


## Applies a hit and returns the module it knocked out, if any. The core going out kills the ship.
func take_damage(amount: float, from: Ship, now: float, at: Part) -> Part:
	if dead:
		return null
	shield_wait = 2.5
	damaged_at = now
	if from and from != self:
		attacker = from
		attacked_at = now
	if shield > 0.0:
		var soaked := minf(shield, amount)
		shield -= soaked
		amount -= soaked
	var m := at if at else core
	if m.down:
		amount *= Rules.pass_through
	var guard := 0
	while m.down and guard < 64:
		m = _inward(m)
		guard += 1
	if amount <= 0.0 or m.down:
		return null
	var dealt := minf(m.hp, amount)
	m.hp -= amount
	hull -= dealt
	if m.hp > 0.0:
		return null
	m.hp = 0.0
	if m == core:
		dead = true
		return m
	m.down = true
	refresh()
	return m


## The next module towards the core, for damage passing through one that's knocked out.
func _inward(m: Part) -> Part:
	var best: Part = null
	for d in DIRS:
		var n: Part = grid.get(m.cell + d)
		if n and n.depth < m.depth and (not best or (best.down and not n.down)):
			best = n
	return best if best else core


## Shares repairs over the damaged modules; one that's down comes back once it's patched up enough.
func heal(amount: float) -> void:
	var total := 0.0
	for p in parts:
		if p.hp < p.def.hp:
			total += p.def.hp
	if total <= 0.0:
		return
	var woke := false
	for p in parts:
		if p.hp >= p.def.hp:
			continue
		var add := minf(p.def.hp - p.hp, amount * p.def.hp / total)
		p.hp += add
		hull += add
		if p.down and p.hp >= p.def.hp * Rules.online_at - 1e-6:
			p.down = false
			woke = true
	if woke:
		refresh()


func restore() -> void:
	for p in parts:
		p.hp = p.def.hp
		p.down = false
	dead = false
	refresh()
	shield = max_shield
