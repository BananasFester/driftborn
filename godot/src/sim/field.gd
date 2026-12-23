class_name Field
extends RefCounted
## The test field: a few clusters of rock around the start, and singles in between.

static func populate(sim: Sim, shapes: Array, field_seed: int) -> void:
	var r := RandomNumberGenerator.new()
	r.seed = field_seed
	_cluster(sim, shapes, r, Vector2(470, -130), 6, &"ore", 230)
	_cluster(sim, shapes, r, Vector2(-620, 420), 9, &"ore", 380)
	_cluster(sim, shapes, r, Vector2(180, 760), 5, &"crystal", 190)
	_cluster(sim, shapes, r, Vector2(1500, -700), 11, &"ore", 480)
	_cluster(sim, shapes, r, Vector2(-1500, -900), 9, &"ore", 420)
	_cluster(sim, shapes, r, Vector2(-1250, -1100), 4, &"crystal", 260)
	_cluster(sim, shapes, r, Vector2(1300, 1500), 8, &"ore", 400)
	for i in 22:
		_put(sim, shapes, r, Vector2(r.randf_range(-0.5, 0.5), r.randf_range(-0.5, 0.5)) * Sim.SPAN, &"ore" if r.randf() < 0.75 else &"crystal")


static func _cluster(sim: Sim, shapes: Array, r: RandomNumberGenerator, at: Vector2, count: int, kind: StringName, spread: float) -> void:
	for i in count:
		_put(sim, shapes, r, at + Vector2.from_angle(r.randf() * TAU) * sqrt(r.randf()) * spread, kind)


static func _put(sim: Sim, shapes: Array, r: RandomNumberGenerator, at: Vector2, kind: StringName) -> void:
	var size := r.randf_range(18, 34) if kind == &"crystal" else r.randf_range(22, 60)
	var look := r.randi_range(0, 7) if kind == &"ore" else r.randi_range(8, 11)
	var big := size * 1.3
	if at.length() < 190.0 + big:
		return
	for o in sim.rocks:
		if o.pos.distance_to(at) < (o.base + big) * 0.95:
			return
	sim.rocks.append(Rock.new(kind, at, big, roundi(size * (0.6 if kind == &"crystal" else 1.2)), look, PackedFloat32Array(shapes[look])))
