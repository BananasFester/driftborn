class_name Look
extends RefCounted
## Textures, atlas data and meshes shared by the views.

static var art: Dictionary = {}
static var quad: ArrayMesh ## One quad with corners at -1..1.
static var octet: ArrayMesh ## Eight of them, for bursts.
static var hexadec: ArrayMesh ## Sixteen.
static var blob: ArrayMesh ## A grid over a rock (-1.3..1.3), fine enough to carry per-vertex light.
static var _textures: Dictionary[String, Texture2D] = {}
static var _shaders: Dictionary[String, Shader] = {} ## Kept for good: a shader that's let go has to be built again.


static func setup() -> void:
	if not art.is_empty():
		return
	art = JSON.parse_string(FileAccess.get_file_as_string("res://art/art.json"))
	quad = _quads(1)
	octet = _quads(8)
	hexadec = _quads(16)
	blob = _grid(9, 1.3)


static func tex(name: String) -> Texture2D:
	if not _textures.has(name):
		_textures[name] = load("res://art/%s.png" % name)
	return _textures[name]


static func material(shader: String, params: Dictionary = {}) -> ShaderMaterial:
	var m := ShaderMaterial.new()
	if not _shaders.has(shader):
		_shaders[shader] = load("res://shaders/%s.gdshader" % shader)
	m.shader = _shaders[shader]
	for k: String in params:
		m.set_shader_parameter(k, params[k])
	return m


static func color(v: Variant) -> Color:
	if v is String:
		return Color(v as String)
	return Color(v[0] / 255.0, v[1] / 255.0, v[2] / 255.0)


static func rgb(c: Color) -> Vector3:
	return Vector3(c.r, c.g, c.b)


static func _quads(n: int) -> ArrayMesh:
	var v := PackedVector2Array()
	var ix := PackedInt32Array()
	for i in n:
		v.append_array([Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)])
		var o := i * 4
		ix.append_array([o, o + 1, o + 2, o, o + 2, o + 3])
	return mesh(v, ix)


static func _grid(cells: int, reach: float) -> ArrayMesh:
	var v := PackedVector2Array()
	var ix := PackedInt32Array()
	var w := cells + 1
	for y in w:
		for x in w:
			v.append(Vector2(x, y) / cells * 2.0 * reach - Vector2(reach, reach))
			if x < cells and y < cells:
				var o := y * w + x
				ix.append_array([o, o + 1, o + w + 1, o, o + w + 1, o + w])
	return mesh(v, ix)


static func mesh(v: PackedVector2Array, ix: PackedInt32Array, uv := PackedVector2Array(), c0 := PackedFloat32Array(), c1 := PackedFloat32Array()) -> ArrayMesh:
	var a := []
	a.resize(Mesh.ARRAY_MAX)
	a[Mesh.ARRAY_VERTEX] = v
	a[Mesh.ARRAY_INDEX] = ix
	var flags := Mesh.ARRAY_FLAG_USE_2D_VERTICES
	if not uv.is_empty():
		a[Mesh.ARRAY_TEX_UV] = uv
	if not c0.is_empty():
		a[Mesh.ARRAY_CUSTOM0] = c0
		a[Mesh.ARRAY_CUSTOM1] = c1
		flags |= (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM0_SHIFT) | (Mesh.ARRAY_CUSTOM_RGBA_FLOAT << Mesh.ARRAY_FORMAT_CUSTOM1_SHIFT)
	var m := ArrayMesh.new()
	m.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, a, [], {}, flags)
	return m


## Skips the engine's own bounds work for things whose vertices move in the shader.
static func bounds(node: CanvasItem, r: float) -> void:
	RenderingServer.canvas_item_set_custom_rect(node.get_canvas_item(), true, Rect2(-r, -r, r * 2, r * 2))
