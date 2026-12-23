class_name Lights
extends RefCounted
## Every moving light in the world, packed into one small texture each frame. Shaders add them up per vertex
## (gather_lights in common.gdshaderinc), so the cost doesn't depend on how much they overlap on screen.

const MOST := 32

class Flash:
	var pos: Vector2
	var vel: Vector2
	var z: float
	var reach: float
	var color: Color
	var power: float
	var born: float
	var life: float
	var steady: bool

var limit := 24
var flashes: Array[Flash] = []
var _data := PackedFloat32Array()
var _img: Image
var _tex: ImageTexture
var _n := 0
var _view := Rect2()


func _init() -> void:
	_data.resize(MOST * 2 * 4)
	_img = Image.create_from_data(MOST, 2, false, Image.FORMAT_RGBAF, _data.to_byte_array())
	_tex = ImageTexture.create_from_image(_img)
	RenderingServer.global_shader_parameter_set("light_data", _tex)


## Starts a frame. Lights that can't reach `view` are left out.
func begin(view: Rect2) -> void:
	_n = 0
	_view = view


## A light for this frame only.
func add(pos: Vector2, z: float, reach: float, color: Color, power: float) -> void:
	if _n >= limit or power <= 0.004 or not _view.grow(reach).has_point(pos):
		return
	var o := _n * 4
	_data[o] = pos.x
	_data[o + 1] = pos.y
	_data[o + 2] = z
	_data[o + 3] = reach
	o += MOST * 4
	_data[o] = color.r * color.r * power
	_data[o + 1] = color.g * color.g * power
	_data[o + 2] = color.b * color.b * power
	_n += 1


## A light that moves and dies away by itself.
func flash(now: float, pos: Vector2, vel: Vector2, z: float, reach: float, color: Color, power: float, life: float, steady := false) -> Flash:
	var f := Flash.new()
	f.pos = pos
	f.vel = vel
	f.z = z
	f.reach = reach
	f.color = color
	f.power = power
	f.born = now
	f.life = life
	f.steady = steady
	flashes.append(f)
	return f


func commit(now: float) -> void:
	for i in range(flashes.size() - 1, -1, -1):
		var f := flashes[i]
		var t := now - f.born
		if t >= f.life:
			flashes[i] = flashes[-1]
			flashes.pop_back()
			continue
		var left := 1.0 - t / f.life
		add(f.pos + f.vel * t, f.z, f.reach, f.color, f.power * (1.0 if f.steady else left * left))
	_img.set_data(MOST, 2, false, Image.FORMAT_RGBAF, _data.to_byte_array())
	_tex.update(_img)
	RenderingServer.global_shader_parameter_set("light_count", _n)


func count() -> int:
	return _n
