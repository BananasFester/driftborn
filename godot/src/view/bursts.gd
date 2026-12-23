class_name Bursts
extends MultiMeshInstance2D
## A ring buffer of bursts (or single flares). Each is written once, when it spawns; the shader moves and ages it.

const STRIDE := 16
var _data := PackedFloat32Array()
var _next := 0
var _slots := 0
var _dirty := true
var _until := 0.0


func _init(shader: String, pieces: ArrayMesh, slots: int, params: Dictionary = {}) -> void:
	_slots = slots
	_data.resize(slots * STRIDE)
	for i in slots:
		_data[i * STRIDE + 2] = -1e6
		_data[i * STRIDE + 6] = 0.001
	multimesh = MultiMesh.new()
	multimesh.transform_format = MultiMesh.TRANSFORM_2D
	multimesh.use_colors = true
	multimesh.use_custom_data = true
	multimesh.mesh = pieces
	multimesh.instance_count = slots
	material = Look.material(shader, params)
	Look.bounds(self, 1e7)


## `axis` is the direction of the cone times the speed of its fastest piece; `spread` is the cone's half angle.
func add(now: float, pos: Vector2, drift: Vector2, axis: Vector2, spread: float, life: float, color: Color, size: float, kind: int, count: int) -> int:
	var slot := _next
	_next = (_next + 1) % _slots
	var o := slot * STRIDE
	_data[o] = drift.x
	_data[o + 1] = axis.x
	_data[o + 2] = now
	_data[o + 3] = pos.x
	_data[o + 4] = drift.y
	_data[o + 5] = axis.y
	_data[o + 6] = life
	_data[o + 7] = pos.y
	_data[o + 8] = color.r
	_data[o + 9] = color.g
	_data[o + 10] = color.b
	_data[o + 11] = color.a
	_data[o + 12] = count + kind * 32
	_data[o + 13] = spread
	_data[o + 14] = size
	_data[o + 15] = randf()
	_dirty = true
	_until = maxf(_until, now + life)
	return slot


## Ends one early, unless its slot has been reused since.
func stop(slot: int, born: float) -> void:
	var o := slot * STRIDE
	if is_equal_approx(_data[o + 2], born):
		_data[o + 6] = 0.0001
		_dirty = true


func flush(now: float) -> void:
	visible = now < _until + 0.1
	if _dirty:
		_dirty = false
		RenderingServer.multimesh_set_buffer(multimesh.get_rid(), _data)
