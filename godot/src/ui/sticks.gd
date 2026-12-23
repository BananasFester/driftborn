class_name Sticks
extends RefCounted
## Twin-stick touch controls: the left half steers, the right half aims and fires, and MINE holds the laser on the
## nearest rock. The sticks appear under the thumbs; the aiming one follows if the thumb wanders.

const REACH := 58.0
const DEAD := 0.12

class Stick:
	var finger := -1
	var base := Vector2.ZERO
	var knob := Vector2.ZERO
	var value := Vector2.ZERO

var on := false ## Set by the first touch (or at once on a phone).
var steer := Stick.new()
var aim := Stick.new()
var mine_finger := -1
var css := Vector2(844, 390)
var pad := Vector4.ZERO ## Notch and home bar: left, top, right, bottom.


func rest(right: bool) -> Vector2:
	return Vector2(css.x - pad.z - 104.0 if right else pad.x + 104.0, css.y - pad.w - 92.0)


func mine_at() -> Vector2:
	return rest(true) + Vector2(-112, -30)


func press(finger: int, at: Vector2) -> void:
	on = true
	if at.distance_to(mine_at()) < 44.0:
		mine_finger = finger
		return
	var s := steer if at.x < css.x * 0.5 else aim
	if s.finger >= 0:
		return
	s.finger = finger
	s.base = at
	s.knob = at
	s.value = Vector2.ZERO


func drag(finger: int, at: Vector2) -> void:
	for s: Stick in [steer, aim]:
		if s.finger != finger:
			continue
		var d := at - s.base
		if d.length() > REACH:
			if s == aim:
				s.base = at - d.normalized() * REACH
			d = d.normalized() * REACH
		s.knob = s.base + d
		var m := d.length() / REACH
		s.value = d.normalized() * maxf(0.0, (m - DEAD) / (1.0 - DEAD))


func release(finger: int) -> void:
	for s: Stick in [steer, aim]:
		if s.finger == finger:
			s.finger = -1
			s.value = Vector2.ZERO
	if mine_finger == finger:
		mine_finger = -1


func release_all() -> void:
	for s: Stick in [steer, aim]:
		s.finger = -1
		s.value = Vector2.ZERO
	mine_finger = -1
