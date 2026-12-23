class_name Rock
extends RefCounted
## An asteroid or crystal rock. Its outline is a radius at 96 angles, lowered by every cut, so the mining laser
## always stops at the surface that's left.

const STEPS := 96

## A cut made by a mining laser, in the rock's own space at full size.
class Cut:
	var at: Vector2
	var r: float
	var born: float

var kind := &"ore" ## ore or crystal
var pos: Vector2
var vel: Vector2
var angle := 0.0
var spin := 0.0
var base := 40.0
var variant := 0
var amount := 1.0
var max_amount := 1.0
var radius := 40.0
var cuts: Array[Cut] = []
var outline: PackedFloat32Array
var outline0: PackedFloat32Array
var carve := 0.0
var dead := false
var lit_at := -9.0 ## When the laser last touched it.


func _init(what: StringName, at: Vector2, size: float, units: int, look: int, shape: PackedFloat32Array) -> void:
	kind = what
	pos = at
	base = size
	variant = look
	amount = units
	max_amount = units
	outline = shape.duplicate()
	for i in STEPS:
		outline[i] *= size
	outline0 = outline.duplicate()
	vel = Vector2(randf_range(-4, 4), randf_range(-4, 4))
	angle = randf_range(-PI, PI)
	spin = randf_range(-0.15, 0.15)
	update_radius()


## Rocks shrink as they're mined out.
func update_radius() -> void:
	radius = base * (0.55 + 0.45 * amount / max_amount)


func to_local(p: Vector2) -> Vector2:
	return (p - pos).rotated(-angle) * (base / radius)


func to_world(p: Vector2) -> Vector2:
	return pos + p.rotated(angle) * (radius / base)


static func at_angle(line: PackedFloat32Array, a: float) -> float:
	var f := fposmod(a / TAU, 1.0) * STEPS - 0.5
	var i := floori(f)
	return lerpf(line[(i + STEPS) % STEPS], line[(i + 1) % STEPS], f - i)


func inside(p: Vector2) -> bool:
	var l := to_local(p)
	return l.length() <= at_angle(outline, l.angle())


## Distance along a ray to the surface, searching from t0 to t1; -1 if it isn't there.
func surface(origin: Vector2, dir: Vector2, t0: float, t1: float) -> float:
	if inside(origin + dir * t0):
		return t0
	var step := maxf(1.5, radius * 0.05)
	var t := t0 + step
	while t <= t1 + step * 0.5:
		if inside(origin + dir * t):
			var lo := t - step
			var hi := t
			for i in 6:
				var m := (lo + hi) * 0.5
				if inside(origin + dir * m):
					hi = m
				else:
					lo = m
			return hi
		t += step
	return -1.0


## Lowers the outline to what a round cut leaves.
func lower(at: Vector2, r: float) -> void:
	var d := at.length()
	if d <= r:
		return
	var phi := at.angle()
	var half := asin(r / d)
	for i in range(floori((phi - half) / TAU * STEPS - 0.5), ceili((phi + half) / TAU * STEPS - 0.5) + 1):
		var j := posmod(i, STEPS)
		var dl := (i + 0.5) / STEPS * TAU - phi
		var side := d * sin(dl)
		if absf(side) >= r:
			continue
		var mid := d * cos(dl)
		var h := sqrt(r * r - side * side)
		if mid + h >= outline[j] and mid - h < outline[j]:
			outline[j] = maxf(0.0, mid - h)
