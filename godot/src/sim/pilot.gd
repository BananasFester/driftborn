class_name Pilot
extends RefCounted
## How raiders fly and shoot (ai.ts): close in, strafe at two thirds of gun range, break off when too near, and run
## once their guns are gone.

const ROAM := 1000.0
static var aggro := 900.0


static func brief(s: Ship) -> void:
	s.home = s.pos
	s.wander = s.home + Vector2.from_angle(randf() * TAU) * randf_range(100, ROAM)
	s.retarget = randf_range(0, 0.5)


static func think(sim: Sim, s: Ship, dt: float) -> void:
	s.thrust = 0.0
	s.turn = 0.0
	if s.guns.is_empty():
		if s.pos.distance_to(sim.player.pos) > 3000.0:
			s.dead = true
		s.target = null
		s.fleeing = true
		steer(s, (s.pos - sim.player.pos).angle(), 1.0)
		return
	if s.target and (s.target.dead or s.target.pos.distance_to(s.pos) > aggro * 1.8):
		s.target = null
	s.retarget -= dt
	if s.retarget <= 0.0 and not s.fleeing:
		s.retarget = randf_range(0.4, 0.8)
		s.target = _pick(sim, s)
	if s.target:
		_engage(sim, s, s.target)
		return
	if s.pos.distance_to(s.wander) < 120.0:
		s.wander = s.home + Vector2.from_angle(randf() * TAU) * randf_range(100, ROAM)
	steer(s, (s.wander - s.pos).angle(), 0.5)


static func steer(s: Ship, angle: float, power: float) -> void:
	var diff := wrapf(angle - s.angle, -PI, PI)
	s.turn = clampf(diff * 3.0, -1.0, 1.0)
	s.thrust = power if absf(diff) < 0.8 else power * 0.2


static func _pick(sim: Sim, s: Ship) -> Ship:
	var atk := s.attacker
	if atk and not atk.dead and sim.time - s.attacked_at < 8.0 and atk.pos.distance_to(s.pos) < aggro * 1.5:
		return atk
	var best: Ship = null
	var bd := aggro
	for o in sim.ships:
		if o == s or o.dead or o.faction == s.faction:
			continue
		var d := o.pos.distance_to(s.pos)
		if d < bd:
			bd = d
			best = o
	return best


static func _engage(sim: Sim, s: Ship, t: Ship) -> void:
	var to := t.pos - s.pos
	var d := to.length()
	var reach := s.weapon_reach if s.weapon_reach > 0.0 else 300.0
	if not s.flee_checked and s.hull < s.max_hull * 0.25:
		s.flee_checked = true
		s.fleeing = randf() < 0.4
	if s.fleeing:
		steer(s, (-to).angle(), 1.0)
		if d > aggro * 1.4:
			s.target = null
			s.fleeing = false
		return
	var head := to.angle()
	if s.hold_for:
		if s.hold_until == 0.0:
			s.hold_until = sim.time + s.hold_wait
		if s.hold_for.dead or sim.time > s.hold_until or (s.attacker and sim.time - s.attacked_at < 4.0):
			s.hold_for = null
		else:
			var ring := reach * 1.45
			if d > ring * 1.2:
				steer(s, head, 0.8)
			elif d < ring * 0.85:
				steer(s, head + PI * 0.75, 0.8)
			else:
				steer(s, head + PI * 0.5, 0.4)
			return
	var want := reach * 0.65
	if d > want:
		steer(s, head, 1.0)
	elif d < want * 0.6:
		steer(s, head + PI * 0.65, 0.8)
	else:
		steer(s, head + PI * 0.5, 0.5)
	if d < reach * 1.02:
		_shoot(sim, s, t, d)


static func _shoot(sim: Sim, s: Ship, t: Ship, d: float) -> void:
	if not s.aim_part or s.aim_part.down or sim.time > s.aim_until:
		var up: Array[Ship.Part] = []
		for p in t.parts:
			if not p.down:
				up.append(p)
		s.aim_part = up.pick_random()
		s.aim_until = sim.time + randf_range(1.5, 3.0)
	var at := t.world(s.aim_part.at)
	var lead := randf_range(Rules.npc_lead.x, Rules.npc_lead.y)
	sim.fire(s, at + (t.vel * lead - s.vel * 0.5) * (d / s.bolt_speed))
