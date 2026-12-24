class_name Scene
extends RefCounted
## Everything in the world, in layers. Most of it is MultiMeshes whose instances arrive ready made; hulls are a mesh
## each. All of them read what changes from frame to frame out of one small texture.

const STRIDE := 16
const HULL := 10 ## Floats per hull in the buffer.
const DATA := Vector2i(256, 9) ## Lights, hulls and mining cuts, right behind the buffer's header.
const DATA_AT := 156
const LIGHTS := 9 ## Where the header says how many lights there are.
const GLYPHS := Vector2i(1024, 512)
const WRECK := 8 ## Added to a style's number: torn and cut open.
const KIT := 16 ## Added to a style's number: made of station parts.
## Sections of the buffer.
enum {HULLS, ROCKS, UNDER, PUFFS, SPARKS, CHIPS, FLARES, BOLTS, TRAILS, LOOSE, DARTS, BEAMS, SHIELDS, INK, SITES}
const MOTES := 56

class Batch:
	var item := RenderingServer.canvas_item_create()
	var mesh := RenderingServer.multimesh_create()
	var material: ShaderMaterial
	var size := 0
	var shown := -1

	func _init(parent: RID, order: int, shader: ShaderMaterial, piece: ArrayMesh, room: int) -> void:
		size = room * STRIDE
		material = shader
		RenderingServer.multimesh_allocate_data(mesh, room, RenderingServer.MULTIMESH_TRANSFORM_2D, true, true)
		RenderingServer.multimesh_set_mesh(mesh, piece.get_rid())
		RenderingServer.canvas_item_set_parent(item, parent)
		RenderingServer.canvas_item_set_draw_index(item, order)
		RenderingServer.canvas_item_set_material(item, shader.get_rid())
		RenderingServer.canvas_item_add_multimesh(item, mesh)
		RenderingServer.canvas_item_set_custom_rect(item, true, Rect2(-1e7, -1e7, 2e7, 2e7))
		show(0)

	func show(n: int) -> void:
		if n == shown:
			return
		if (n > 0) != (shown > 0) or shown < 0:
			RenderingServer.canvas_item_set_visible(item, n > 0)
		shown = n
		if n > 0:
			RenderingServer.multimesh_set_visible_instances(mesh, n)

class Hulls:
	var parent: RID
	var items: Array[RID] = []
	var meshes: PackedInt32Array = []
	var styles: PackedInt32Array = []
	var shown := 0

	func _init(layer: RID) -> void:
		parent = layer

var over := CanvasLayer.new() ## Names and markers, over the finished picture.
var motes := Look.material("motes") ## Dust drifting past: its shader does everything.
## Layers so far. Each says which it is, bottom first: Godot shuffles those that don't once there are more than 16.
var _order := 0
var _batches: Dictionary[int, Batch] = {}
var _layers: Array[Hulls] = []
var _meshes: Dictionary[int, ArrayMesh] = {}
var _materials: Array[ShaderMaterial] = []
var _index := PackedInt32Array()
var _data := _texture(DATA, Image.FORMAT_RGBAF)
var _glyphs := _texture(GLYPHS, Image.FORMAT_RG8)


static func _texture(size: Vector2i, format: Image.Format) -> ImageTexture:
	return ImageTexture.create_from_image(Image.create_empty(size.x, size.y, false, format))


func setup(world: SubViewport) -> void:
	var noise := {"noise": Look.tex("nebula")}
	var smoke := {"puffs": Look.tex("smoke")}
	var node := Node2D.new() # an empty canvas item for every layer hangs under this one
	world.add_child(node)
	var root := node.get_canvas_item()
	_batch(SITES, root, Look.material("site", noise), Look.quad, 8)
	_hulls(root)
	_batch(ROCKS, root, Look.material("rock", {"rock_shape": Look.tex("rock_shape"), "rock_surface": Look.tex("rock_surface"), "rock_detail": Look.tex("rock_detail")}), Look.blob, 128)
	_hulls(root)
	_batch(UNDER, root, Look.material("puff", smoke), Look.octet, 64)
	_batch(TRAILS, root, Look.material("puff", smoke), Look.quad, 256)
	_batch(LOOSE, root, Look.material("pickup"), Look.quad, 128)
	_hulls(root)
	_batch(DARTS, root, Look.material("pickup"), Look.quad, 64)
	_batch(CHIPS, root, Look.material("chip"), Look.octet, 64)
	_batch(BEAMS, root, Look.material("beam", noise), Look.quad, 64)
	_batch(BOLTS, root, Look.material("flare", noise), Look.quad, 224)
	_batch(PUFFS, root, Look.material("puff", smoke), Look.octet, 96)
	_batch(SPARKS, root, Look.material("spark"), Look.hexadec, 96)
	_batch(FLARES, root, Look.material("flare", noise), Look.quad, 144)
	_batch(SHIELDS, root, Look.material("shield"), Look.quad, 48)
	var dust := Batch.new(root, _next(), motes, Look.quad, MOTES)
	dust.show(MOTES)
	_batches[-1] = dust
	var top := Node2D.new()
	over.add_child(top)
	_batch(INK, top.get_canvas_item(), Look.material("ink", {"glyphs": _glyphs}), Look.quad, 640)
	RenderingServer.global_shader_parameter_set("frame_data", _data)
	for i in KIT + 8:
		var from := "kit" if i >= KIT else "module"
		var m: Dictionary = Look.art["kit" if i >= KIT else "modules"]
		var hull := {"plating": Look.tex("plating"), "grime": Look.tex("grime"), "atlas_scale": Vector2(m.ppu / m.width, m.ppu / m.height)}
		for t: String in ["color", "shape", "mask", "glow"]:
			hull["module_" + t] = Look.tex("%s_%s" % [from, t])
		_materials.append(Look.material("wreck" if i >= WRECK and i < KIT else "ship", hull))


func _next() -> int:
	_order += 1
	return _order


func _batch(which: int, parent: RID, material: ShaderMaterial, piece: ArrayMesh, room: int) -> void:
	_batches[which] = Batch.new(parent, _next(), material, piece, room)


func _hulls(parent: RID) -> void:
	var layer := RenderingServer.canvas_item_create()
	RenderingServer.canvas_item_set_parent(layer, parent)
	RenderingServer.canvas_item_set_draw_index(layer, _next())
	_layers.append(Hulls.new(layer))


func draw(raw: PackedByteArray, f: PackedFloat32Array) -> void:
	const TABLE := 48
	RenderingServer.global_shader_parameter_set("light_count", int(f[LIGHTS]))
	_data.update(Image.create_from_data(DATA.x, DATA.y, false, Image.FORMAT_RGBAF, raw.slice(DATA_AT * 4, (DATA_AT + DATA.x * DATA.y * 4) * 4)))
	for which: int in _batches:
		if which < 0:
			continue
		var b := _batches[which]
		var o := int(f[TABLE + which * 2])
		var n := int(f[TABLE + which * 2 + 1])
		if o > 0:
			RenderingServer.multimesh_set_buffer(b.mesh, f.slice(o, o + b.size))
		# Bursts only say whether any is still going: all of theirs are drawn, and the shader hides the finished ones.
		b.show(b.size / STRIDE if n > 0 and which >= UNDER and which <= TRAILS else n)
	_place(f, int(f[TABLE + HULLS * 2]), int(f[TABLE + HULLS * 2 + 1]))


func _place(f: PackedFloat32Array, o: int, n: int) -> void:
	for l in _layers:
		l.shown = 0
	for i in n:
		var l := _layers[int(f[o + 2])]
		var k := l.shown
		l.shown += 1
		if k == l.items.size():
			var made := RenderingServer.canvas_item_create()
			RenderingServer.canvas_item_set_parent(made, l.parent)
			RenderingServer.canvas_item_set_draw_index(made, k)
			l.items.append(made)
			l.meshes.append(-1)
			l.styles.append(-1)
		var item := l.items[k]
		var mesh := int(f[o])
		if l.meshes[k] != mesh:
			l.meshes[k] = mesh
			RenderingServer.canvas_item_clear(item)
			if _meshes.has(mesh):
				RenderingServer.canvas_item_add_mesh(item, _meshes[mesh].get_rid())
				RenderingServer.canvas_item_set_custom_rect(item, true, Rect2(-1e6, -1e6, 2e6, 2e6))
		if l.styles[k] != int(f[o + 1]):
			l.styles[k] = int(f[o + 1])
			RenderingServer.canvas_item_set_material(item, _materials[l.styles[k]].get_rid())
		RenderingServer.canvas_item_set_transform(item, Transform2D(Vector2(f[o + 3], f[o + 4]), Vector2(f[o + 5], f[o + 6]), Vector2(f[o + 7], f[o + 8])))
		RenderingServer.canvas_item_set_visible(item, true)
		o += HULL
	for l in _layers:
		for k in range(l.shown, l.items.size()):
			RenderingServer.canvas_item_set_visible(l.items[k], false)


func take_meshes(raw: PackedByteArray) -> void:
	var f := raw.to_float32_array()
	for i in int(f[1]):
		_meshes.erase(int(f[2 + i]))
	# A mesh's number is never used twice, so whatever still points at one that's gone just draws nothing.
	var o := 2 + int(f[1])
	for i in int(f[0]):
		var n := int(f[o + 1])
		var at := o + 2
		while _index.size() < n / 4 * 6:
			var q := _index.size() / 6 * 4
			_index.append_array([q, q + 1, q + 2, q, q + 2, q + 3])
		_meshes[int(f[o])] = Look.mesh(raw.slice(at * 4, (at + n * 2) * 4).to_vector2_array(), _index.slice(0, n / 4 * 6),
			raw.slice((at + n * 2) * 4, (at + n * 4) * 4).to_vector2_array(), f.slice(at + n * 4, at + n * 8), f.slice(at + n * 8, at + n * 12))
		o = at + n * 12


func take_styles(f: PackedFloat32Array) -> void:
	const EACH := 22
	for i in f.size() / EACH:
		var o := i * EACH
		for m: ShaderMaterial in [_materials[i], _materials[i + WRECK], _materials[i + KIT]]:
			var k := o
			for name: String in ["base", "paint", "paint2", "trim", "engine", "window_light"]:
				m.set_shader_parameter(name, Vector3(f[k], f[k + 1], f[k + 2]))
				k += 3
			m.set_shader_parameter("stripe", int(f[k]))
			m.set_shader_parameter("lit", f[k + 1])
			m.set_shader_parameter("rust", f[k + 2])
			m.set_shader_parameter("wear", f[k + 3])


func take_glyphs(raw: PackedByteArray) -> void:
	_glyphs.update(Image.create_from_data(GLYPHS.x, GLYPHS.y, false, Image.FORMAT_RG8, raw))
