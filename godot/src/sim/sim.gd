class_name Sim
extends RefCounted
## The simulation: ships, shots, rocks, pickups. It draws nothing and plays nothing; what happens is reported to
## `events`. The rules follow the TypeScript version (combat.ts, game.ts, mining.ts), which test/fights.gd checks.

const CUTS_PER_LIFE := 20.0
const TRACTOR := 200.0
## The test field repeats every SPAN units, so there's always something to fly to.
const SPAN := 5200.0
const GRID := 256.0

class Shot:
	var pos: Vector2
	var vel: Vector2
	var life: float
	var gun: Rules.Weapon
	var owner: Ship
	var side: StringName
	var slot := -1 ## Used by the view.

class Pickup:
	var kind: StringName
	var amount: int
	var pos: Vector2
	var vel: Vector2
	var life := 90.0
	var spin := 0.0
	var dead := false

## What the pilot is asking for this frame; the keyboard, touch controls and test pilots all fill this in.
class Controls:
	var thrust := 0.0
	var turn := 0.0
	var aim := Vector2.INF
	var fire := false
	var fire_at := Vector2.ZERO
	var mine := false
	var mine_at := Vector2.ZERO

var time := 0.0
var events: Events
var controls := Controls.new()
var player: Ship
var ships: Array[Ship] = []
var shots: Array[Shot] = []
var rocks: Array[Rock] = []
var pickups: Array[Pickup] = []
var cargo: Dictionary[StringName, int] = {&"scrap": 0, &"ore": 0, &"crystal": 0, &"credits": 0}
var kills := 0
var mine_lock: Rock

var _rock_grid: Dictionary[Vector2i, Array] = {}
var _grid_age := 99.0
var _mined := 0.0


func _init(sink: Events) -> void:
	events = sink
	Rules.setup()


func step(dt: float) -> void:
	time += dt
	if not player.dead:
		_fly_player(dt)
	for s in ships:
		if not s.dead and s != player:
			Pilot.think(self, s, dt)
	for s in ships:
		if not s.dead:
			s.move(dt)
	_move_shots(dt)
	_grid_age += dt
	if _grid_age > 0.7:
		_index_rocks()
	_collide()
	_move_pickups(dt)
	for r in rocks:
		r.pos += r.vel * dt
		r.angle += r.spin * dt
	if repairing():
		player.heal(player.max_hull * Rules.repair_rate * dt)
	for i in range(ships.size() - 1, -1, -1):
		if ships[i].dead and ships[i] != player:
			events.ship_left(ships[i])
			ships.remove_at(i)


# ---------------------------------------------------------------------------------------------- the player

func _fly_player(dt: float) -> void:
	var p := player
	var c := controls
	p.thrust = c.thrust
	p.turn = c.turn
	if c.aim != Vector2.INF:
		p.aim = c.aim
		p.aimed_at = time
	if c.fire:
		fire(p, c.fire_at)
	if c.mine:
		_mine(p, c.mine_at, dt)
	else:
		mine_lock = null


## MOTH mends the hull, slowly, once nothing has hit the ship for a while.
func repairing() -> bool:
	return not player.dead and time - player.damaged_at > Rules.repair_delay and player.hull < player.max_hull


## Sells everything in the hold and returns what it fetched. The preview has nowhere to dock, and a full hold would end
## the mining for good.
func sell() -> int:
	var paid := 0
	for k: StringName in [&"scrap", &"ore", &"crystal"]:
		paid += cargo[k] * int(Rules.prices[k])
		cargo[k] = 0
	cargo[&"credits"] += paid
	return paid


func cargo_used() -> int:
	return cargo[&"scrap"] + cargo[&"ore"] + cargo[&"crystal"]


func cargo_free() -> int:
	return maxi(0, int(player.cargo_room) - cargo_used())


## Touch aiming: snaps to the best hostile near the stick's direction, and leads it.
func assisted_aim(dir: float) -> Dictionary:
	var p := player
	var reach := p.weapon_reach if p.weapon_reach > 0.0 else 600.0
	var best: Ship = null
	var score := INF
	for s in ships:
		if s.dead or s.faction == p.faction:
			continue
		var to := s.pos - p.pos
		var d := to.length()
		var off := absf(wrapf(to.angle() - dir, -PI, PI))
		if d > reach * 1.1 or off > 0.42:
			continue
		var v := off + d / reach * 0.25
		if v < score:
			score = v
			best = s
	if not best:
		return {"at": p.pos + Vector2.from_angle(dir) * reach * 0.9, "lock": null}
	var t := best.pos.distance_to(p.pos) / p.bolt_speed
	return {"at": best.pos + (best.vel - p.vel * 0.5) * t, "lock": best}


## The rock a held MINE button works on: the one it was on, or the nearest in reach.
func rock_in_reach() -> Rock:
	var p := player
	if not p.miner:
		return null
	var from := p.world(p.miner.at)
	var reach := p.mining_reach * 0.97
	if mine_lock and not mine_lock.dead and mine_lock.pos.distance_to(from) - mine_lock.radius * 0.9 < reach:
		return mine_lock
	mine_lock = null
	for r in rocks_near(from, reach + 120.0):
		var d := r.pos.distance_to(from) - r.radius * 0.9
		if d < reach:
			reach = d
			mine_lock = r
	return mine_lock


func _mine(p: Ship, at: Vector2, dt: float) -> void:
	if not p.miner:
		events.warn(&"no_miner")
		return
	var from := p.world(p.miner.at)
	var dir := (at - from).normalized()
	var hit: Rock = null
	var t := p.mining_reach
	for r in rocks_near(from, p.mining_reach + 120.0):
		var q := ray_circle(from, dir, r.pos, r.radius * 0.9)
		if q >= 0.0 and q < t:
			t = q
			hit = r
	var touching := false
	if hit:
		var s := hit.surface(from, dir, maxf(0.0, t - hit.radius * 0.8), minf(p.mining_reach + hit.radius * 0.6, t + hit.radius * 1.9))
		if s >= 0.0:
			t = s
			touching = true
	var end := from + dir * t
	events.mining(p, from, end, dir, hit, touching, dt)
	if not hit:
		return
	hit.lit_at = time
	if cargo_free() <= 0:
		events.warn(&"cargo_full")
		return
	var gain := p.mining_rate * (0.5 if hit.kind == &"crystal" else 1.0) * dt
	_mined += gain
	if touching:
		hit.carve += gain / hit.max_amount * CUTS_PER_LIFE
		while hit.carve >= 1.0:
			hit.carve -= 1.0
			_cut(hit, end)
	if _mined < 1.0:
		return
	var n := mini(int(_mined), mini(ceili(hit.amount), cargo_free()))
	_mined -= int(_mined)
	if n > 0:
		hit.amount = maxf(0.0, hit.amount - n)
		hit.update_radius()
		cargo[hit.kind] += n
		events.rock_gain(hit, end, n)
	if hit.amount <= 0.0:
		hit.dead = true
		rocks.erase(hit)
		_grid_age = 99.0
		events.rock_gone(hit)


## Bites a piece out of the rock around where the laser touches it.
func _cut(rock: Rock, end: Vector2) -> void:
	var big := randf() < 0.2
	var r := minf(22.0 if big else 15.0, maxf(4.5, rock.base * randf_range(0.12, 0.17) * (1.45 if big else 1.0)))
	var l := rock.to_local(end)
	var ac := l.angle()
	var depth := maxf(0.0, 1.0 - Rock.at_angle(rock.outline, ac) / maxf(1.0, Rock.at_angle(rock.outline0, ac)))
	var a := ac + randf_range(-1, 1) * ((0.8 * r + depth * rock.base * 1.4) / maxf(1.0, l.length()))
	var surf := Rock.at_angle(rock.outline, a)
	var bite := r * randf_range(0.55, 0.85) * maxf(0.3, 1.0 - depth / 0.5)
	var c := Rock.Cut.new()
	c.at = Vector2.from_angle(a) * (surf + r - bite)
	c.r = r
	c.born = time
	rock.cuts.append(c)
	rock.lower(c.at, r * 0.85)
	events.rock_cut(rock, c)


# ---------------------------------------------------------------------------------------------- weapons

func fire(s: Ship, at: Vector2) -> void:
	s.aim = at
	s.aimed_at = time
	for p in s.guns:
		if p.cooldown <= 0.0:
			_fire_part(s, p, p.def.weapon, at)
	if s == player and s.guns.is_empty() and s.core.cooldown <= 0.0 and s.core_gun_active():
		_fire_part(s, s.core, Rules.core_gun, at)


func _fire_part(s: Ship, p: Ship.Part, gun: Rules.Weapon, at: Vector2) -> void:
	var npc := s != player
	var from := s.world(p.at)
	if npc and from.distance_to(at) > gun.reach * 1.05:
		return
	var scatter := gun.spread * (Rules.npc_scatter if npc else 1.0)
	var a := (at - from).angle() + randf_range(-scatter, scatter)
	p.cooldown = gun.cooldown * randf_range(0.9, 1.1) / (Rules.npc_fire_rate if npc else 1.0)
	p.reload = p.cooldown
	var b := Shot.new()
	b.pos = from
	b.vel = Vector2.from_angle(a) * gun.speed + s.vel * 0.5
	b.life = gun.reach / gun.speed
	b.gun = gun
	b.owner = s
	b.side = s.faction
	shots.append(b)
	events.shot(s, p, gun, b)


func _move_shots(dt: float) -> void:
	for i in range(shots.size() - 1, -1, -1):
		var b := shots[i]
		b.life -= dt
		var gone := b.life <= 0.0
		if not gone:
			var from := b.pos
			b.pos += b.vel * dt
			gone = _hit_ship(b, from, dt) or _hit_rock(b)
		if gone:
			events.shot_gone(b)
			shots[i] = shots[-1]
			shots.pop_back()


func _hit_ship(b: Shot, from: Vector2, dt: float) -> bool:
	for s in ships:
		if s.dead or s.faction == b.side:
			continue
		var reach := s.radius + b.gun.size + b.vel.length() * dt
		if s.pos.distance_squared_to(b.pos) > reach * reach:
			continue
		# In the ship's own frame of reference, so a fast target can't slip through.
		var start := from + s.vel * dt
		var steps := maxi(1, ceili(start.distance_to(b.pos) / 4.0))
		for k in range(1, steps + 1):
			var at := start.lerp(b.pos, float(k) / steps)
			var p := s.part_under(at, b.gun.size * 0.5)
			if p:
				events.ship_hit(s, p, at, b, s.shield > 0.0)
				damage(s, b.gun.damage, b.owner, p)
				return true
	return false


func _hit_rock(b: Shot) -> bool:
	var cell: Array = _rock_grid.get(Vector2i((b.pos / GRID).floor()), [])
	for r: Rock in cell:
		var q := r.radius * 0.85
		if not r.dead and r.pos.distance_squared_to(b.pos) < q * q:
			events.rock_hit(r, b.pos, b)
			return true
	return false


func damage(s: Ship, amount: float, from: Ship, at: Ship.Part) -> void:
	if s.dead:
		return
	var out := s.take_damage(amount, from, time, at)
	if s.dead:
		if s != player:
			if from == player and not s.routed:
				kills += 1
			_drop_loot(s)
		events.ship_destroyed(s)
	elif out:
		events.part_down(s, out)
		if s != player and from == player and not s.routed and s.guns.is_empty():
			s.routed = true
			kills += 1
			events.ship_routed(s)


# ---------------------------------------------------------------------------------------------- the field

## Rocks whose grid cells touch a circle.
func rocks_near(at: Vector2, r: float) -> Array[Rock]:
	var out: Array[Rock] = []
	var a := Vector2i(((at - Vector2(r, r)) / GRID).floor())
	var b := Vector2i(((at + Vector2(r, r)) / GRID).floor())
	for y in range(a.y, b.y + 1):
		for x in range(a.x, b.x + 1):
			for k: Rock in _rock_grid.get(Vector2i(x, y), []):
				if not k.dead and not out.has(k):
					out.append(k)
	return out


func _index_rocks() -> void:
	_grid_age = 0.0
	_rock_grid.clear()
	for r in rocks:
		if player:
			var d := r.pos - player.pos
			r.pos -= Vector2(roundf(d.x / SPAN), roundf(d.y / SPAN)) * SPAN
		var q := r.radius + 60.0
		var a := Vector2i(((r.pos - Vector2(q, q)) / GRID).floor())
		var b := Vector2i(((r.pos + Vector2(q, q)) / GRID).floor())
		for y in range(a.y, b.y + 1):
			for x in range(a.x, b.x + 1):
				var k := Vector2i(x, y)
				if not _rock_grid.has(k):
					_rock_grid[k] = []
				_rock_grid[k].append(r)


func _collide() -> void:
	for s in ships:
		if s.dead:
			continue
		for r in rocks_near(s.pos, s.radius):
			var least := r.radius * 0.85 + s.radius * 0.6
			var d := s.pos - r.pos
			if d.length_squared() >= least * least:
				continue
			var n := d.normalized()
			s.pos = r.pos + n * least
			var vn := s.vel.dot(n)
			if vn < 0.0:
				s.vel -= n * (vn * 1.5)
				var at := s.pos - n * s.radius
				if vn < -40.0:
					events.bump(s, r.pos + n * r.radius * 0.85, -vn)
				if vn < -170.0:
					damage(s, (-vn - 170.0) * 0.15, null, s.part_near(at))
	for i in ships.size():
		var a := ships[i]
		if a.dead:
			continue
		for j in range(i + 1, ships.size()):
			var b := ships[j]
			var least := (a.radius + b.radius) * 0.7
			var d := a.pos.distance_to(b.pos)
			if b.dead or d >= least or d < 0.01:
				continue
			var push := (a.pos - b.pos) / d * (least - d) * 0.5
			a.pos += push
			b.pos -= push


static func ray_circle(from: Vector2, dir: Vector2, c: Vector2, r: float) -> float:
	var m := from - c
	var b := m.dot(dir)
	var q := m.length_squared() - r * r
	if q > 0.0 and b > 0.0:
		return -1.0
	var disc := b * b - q
	return maxf(0.0, -b - sqrt(disc)) if disc >= 0.0 else -1.0


# ---------------------------------------------------------------------------------------------- pickups

func drop(at: Vector2, kind: StringName, total: int) -> void:
	while total > 0:
		var p := Pickup.new()
		p.kind = kind
		p.amount = mini(total, 25 if kind == &"credits" else 6)
		total -= p.amount
		p.pos = at + Vector2(randf_range(-10, 10), randf_range(-10, 10))
		p.vel = Vector2.from_angle(randf() * TAU) * randf_range(20, 90)
		p.spin = randf_range(-3, 3)
		pickups.append(p)
		events.pickup_added(p)


func _drop_loot(s: Ship) -> void:
	drop(s.pos, &"scrap", roundi(s.max_hull / 12.0 * randf_range(0.6, 1.15)))
	drop(s.pos, &"credits", roundi(s.max_hull / 5.0 * randf_range(0.6, 1.15)))


func _move_pickups(dt: float) -> void:
	var p := player
	var drag := maxf(0.0, 1.0 - 1.5 * dt)
	for i in range(pickups.size() - 1, -1, -1):
		var k := pickups[i]
		k.life -= dt
		k.vel *= drag
		k.pos += k.vel * dt
		if not p.dead and k.life > 0.0 and (k.kind == &"credits" or cargo_free() > 0):
			var to := p.pos - k.pos
			var d := to.length()
			if d < TRACTOR:
				k.vel += to / maxf(d, 0.01) * 900.0 * dt
			if d < p.radius + 10.0:
				var take := k.amount if k.kind == &"credits" else mini(k.amount, cargo_free())
				cargo[k.kind] += take
				k.amount -= take
				events.collected(k.kind, take, k.pos)
		if k.life <= 0.0 or k.amount <= 0:
			k.dead = true
			pickups[i] = pickups[-1]
			pickups.pop_back()


# ---------------------------------------------------------------------------------------------- setting up

func add_ship(template: String, side: StringName, at: Vector2) -> Ship:
	var t: Dictionary = Rules.templates[template]
	var s := Ship.new(t.name, side, at, t.layout)
	Pilot.brief(s)
	ships.append(s)
	return s


## A pack of hostile ships on a ring around the player. Wingmen hold back until the ship ahead of them is beaten.
func add_pack(names: Array, near: float, far: float) -> Array[Ship]:
	var a := randf() * TAU
	var out: Array[Ship] = []
	for i in names.size():
		var at := player.pos + Vector2.from_angle(a + (i - (names.size() - 1) * 0.5) * 0.16) * randf_range(near, far)
		var s := add_ship(names[i], &"reavers", at)
		s.angle = (player.pos - at).angle()
		if i > 0:
			s.hold_for = out[i - 1]
			s.hold_wait = float(Rules.balance.wingmanWait) * i
		out.append(s)
	return out
