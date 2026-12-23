class_name Sticks
extends RefCounted
## Twin-stick touch controls: the left half steers, the right half aims and fires, and MINE holds the laser on the
## nearest rock. The sticks appear under the thumbs; the aiming one follows if the thumb wanders. Two fingers landing
## together on one half pinch to zoom.
##
## A finger's number can be anything: Chrome counts from 0, but iPhones hand out huge ones, often negative. Only ever
## compare them.

const REACH := 58.0
const DEAD := 0.12

class Stick:
	var held := false
	var finger := 0
	var since := 0 ## When the thumb landed, in milliseconds.
	var spot := Vector2.ZERO ## Where it is now.
	var base := Vector2.ZERO
	var knob := Vector2.ZERO
	var value := Vector2.ZERO

	func let_go() -> void:
		held = false
		value = Vector2.ZERO

var on := false ## Set by the first touch (or at once on a phone).
var steer := Stick.new()
var aim := Stick.new()
var mining := false ## MINE is held down.
var pinch := 1.0 ## How far two fingers have spread (over 1) or closed (under 1) since someone last looked and set it to 1.
var css := Vector2(844, 390)
var pad := Vector4.ZERO ## Notch and home bar: left, top, right, bottom.

var _miner := 0
var _pair: Array[int] = [] ## The two pinching fingers.
var _spots: Array[Vector2] = []


func rest(right: bool) -> Vector2:
	return Vector2(css.x - pad.z - 104.0 if right else pad.x + 104.0, css.y - pad.w - 92.0)


func mine_at() -> Vector2:
	return rest(true) + Vector2(-112, -30)


## The + and - buttons, left of the radar.
func zoom_at(closer: bool) -> Vector2:
	return Vector2(css.x - pad.z - 150.0, pad.y + (34.0 if closer else 84.0))


func press(finger: int, at: Vector2) -> void:
	on = true
	if not mining and at.distance_to(mine_at()) < 48.0:
		mining = true
		_miner = finger
		return
	var s := steer if at.x < css.x * 0.5 else aim
	if s.held:
		if _pair.is_empty() and Time.get_ticks_msec() - s.since < 250:
			_pair = [s.finger, finger]
			_spots = [s.spot, at]
			s.let_go()
		return
	s.held = true
	s.finger = finger
	s.since = Time.get_ticks_msec()
	s.spot = at
	s.base = at
	s.knob = at
	s.value = Vector2.ZERO


func drag(finger: int, at: Vector2) -> void:
	var i := _pair.find(finger)
	if i >= 0:
		var before := maxf(24.0, _spots[0].distance_to(_spots[1]))
		_spots[i] = at
		pinch *= maxf(24.0, _spots[0].distance_to(_spots[1])) / before
		return
	for s: Stick in [steer, aim]:
		if not s.held or s.finger != finger:
			continue
		s.spot = at
		var d := at - s.base
		if d.length() > REACH:
			if s == aim:
				s.base = at - d.normalized() * REACH
			d = d.normalized() * REACH
		s.knob = s.base + d
		var m := d.length() / REACH
		s.value = d.normalized() * maxf(0.0, (m - DEAD) / (1.0 - DEAD))


## Says whether it was a tap: down and up again in the same place, too quick to have been steering or aiming.
func release(finger: int) -> bool:
	var tap := false
	for s: Stick in [steer, aim]:
		if s.held and s.finger == finger:
			tap = Time.get_ticks_msec() - s.since < 350 and s.spot.distance_to(s.base) < 10.0
			s.let_go()
	if mining and _miner == finger:
		mining = false
	if _pair.has(finger):
		_pair.clear() # the other finger does nothing more until it lands again
	return tap


func release_all() -> void:
	steer.let_go()
	aim.let_go()
	mining = false
	pinch = 1.0
	_pair.clear()
