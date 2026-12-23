class_name Frame
extends Node
## The pictures one frame is made of. The world is drawn into its own transparent view, the nebula into a small one,
## the bright parts are blurred through a short chain, and `screen` puts them together at full resolution.
## Everything glows and bends without needing more than plain 8-bit targets, which every phone browser has.

var world: SubViewport
var sky: SubViewport
var screen: ColorRect
var sharpness := 1.0 ## The world view's resolution, as a share of the screen's.
var zoom := 1.0 ## Screen pixels per world unit.
var cam := Vector2.ZERO
var size := Vector2i(1280, 720)
var waves: Array[Dictionary] = []

var _sky_mat: ShaderMaterial
var _screen_mat: ShaderMaterial
var _downs: Array[SubViewport] = []
var _ups: Array[SubViewport] = []


func _init() -> void:
	sky = _pass("sky", {"nebula": Look.tex("nebula")})
	_sky_mat = sky.get_child(0).material
	world = SubViewport.new()
	_plain(world)
	world.transparent_bg = true
	add_child(world)
	for i in 3:
		_downs.append(_pass("bloom_down", {"first": i == 0, "source": (_downs[i - 1] if i else world).get_texture()}))
	for i in 2:
		var wide: SubViewport = _downs[2] if i == 0 else _ups[0]
		_ups.append(_pass("bloom_up", {"wide": wide.get_texture(), "narrow": _downs[1 - i].get_texture(), "spread": 0.72 if i == 0 else 0.6}))
	_screen_mat = Look.material("screen", {
		"world": world.get_texture(), "bloom": _ups[1].get_texture(), "sky": sky.get_texture(),
		"stars": Look.tex("stars"), "nebula": Look.tex("nebula"),
	})
	screen = ColorRect.new()
	screen.material = _screen_mat
	screen.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(screen)


func _plain(v: SubViewport) -> void:
	v.disable_3d = true
	v.gui_disable_input = true
	v.handle_input_locally = false
	v.render_target_update_mode = SubViewport.UPDATE_ALWAYS


func _pass(shader: String, params: Dictionary) -> SubViewport:
	var v := SubViewport.new()
	_plain(v)
	var r := ColorRect.new()
	r.material = Look.material(shader, params)
	r.set_anchors_preset(Control.PRESET_FULL_RECT)
	v.add_child(r)
	add_child(v)
	return v


func resize(to: Vector2i, sharp: float, full: bool) -> void:
	size = to
	sharpness = sharp
	var w := Vector2i((Vector2(to) * sharp).ceil())
	world.size = w
	sky.size = Vector2i((Vector2(to) / (3.0 if full else 5.0)).ceil())
	# The glow is measured against the screen, not its pixels, so it looks the same at every resolution.
	var h := clampi(roundi(to.y / 4.0), 90, 270)
	for i in 3:
		_downs[i].size = Vector2i(maxi(1, roundi(float(h) * to.x / to.y)) >> i, h >> i)
		_mat(_downs[i]).set_shader_parameter("px", Vector2.ONE / Vector2(w if i == 0 else _downs[i - 1].size) * (maxf(1.0, w.y / float(h) * 0.25) if i == 0 else 1.0))
	for i in 2:
		_ups[i].size = _downs[1 - i].size
		_mat(_ups[i]).set_shader_parameter("px", Vector2.ONE / Vector2(_downs[2].size if i == 0 else _ups[0].size))
	screen.size = to
	_screen_mat.set_shader_parameter("full", full)


func _mat(v: SubViewport) -> ShaderMaterial:
	return (v.get_child(0) as ColorRect).material


## A ring that bends the picture as it spreads.
func wave(now: float, at: Vector2, reach: float, push: float, life: float) -> void:
	if waves.size() < 4:
		waves.append({"at": at, "born": now, "reach": reach, "push": push, "life": life})


func sync(now: float, css: Vector2) -> void:
	world.canvas_transform = Transform2D(0.0, Vector2.ONE * zoom * sharpness, 0.0, Vector2(world.size) * 0.5 - cam * zoom * sharpness)
	RenderingServer.global_shader_parameter_set("sim_time", now)
	RenderingServer.global_shader_parameter_set("texel", 1.0 / (zoom * sharpness))
	for m: ShaderMaterial in [_sky_mat, _screen_mat]:
		m.set_shader_parameter("cam", cam)
		m.set_shader_parameter("view", css)
		m.set_shader_parameter("time", now)
	var out := PackedVector4Array()
	for i in range(waves.size() - 1, -1, -1):
		var w := waves[i]
		var t: float = (now - w.born) / w.life
		if t >= 1.0:
			waves.remove_at(i)
			continue
		var uv: Vector2 = to_screen(w.at) / Vector2(size)
		var open := 1.0 - pow(1.0 - t, 2.2)
		out.append(Vector4(uv.x, uv.y, w.reach * zoom / size.y * open, w.push * (1.0 - t) * (1.0 - t)))
	while out.size() < 4:
		out.append(Vector4.ZERO)
	_screen_mat.set_shader_parameter("waves", out)


func set_screen(key: String, v: Variant) -> void:
	_screen_mat.set_shader_parameter(key, v)


func to_screen(p: Vector2) -> Vector2:
	return (p - cam) * zoom + Vector2(size) * 0.5


func to_world(p: Vector2) -> Vector2:
	return (p - Vector2(size) * 0.5) / zoom + cam


func seen(margin := 0.0) -> Rect2:
	var half := Vector2(size) * 0.5 / zoom
	return Rect2(cam - half, half * 2.0).grow(margin)
