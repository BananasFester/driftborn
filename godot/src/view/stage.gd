class_name Stage
extends Node
## The pictures one frame is made of. The world is drawn into its own transparent view, the nebula into a small one,
## the bright parts are blurred through a short chain, and `screen` puts them together at full resolution.
## Everything glows and bends without needing more than plain 8-bit targets, which every phone browser has.

var world: SubViewport
var sky: SubViewport
var screen: ColorRect
var motes: ShaderMaterial ## Dust, which only needs to know about the camera.

var _size := Vector2i(1280, 720)
var _sky_mat: ShaderMaterial
var _screen_mat: ShaderMaterial
var _downs: Array[SubViewport] = []
var _ups: Array[SubViewport] = []


func _init() -> void:
	sky = _pass("sky", {"nebula": Look.tex("nebula")})
	_sky_mat = _mat(sky)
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


func _mat(v: SubViewport) -> ShaderMaterial:
	return (v.get_child(0) as ColorRect).material


## The page's canvas already has the resolution the device can manage (pace.ts), so the world is drawn at all of it.
func resize(to: Vector2i, full: bool) -> void:
	_size = to
	world.size = to
	sky.size = Vector2i((Vector2(to) / (3.0 if full else 5.0)).ceil())
	# The glow is measured against the screen, not its pixels, so it looks the same at every resolution.
	var h := clampi(roundi(to.y / 4.0), 90, 270)
	for i in 3:
		_downs[i].size = Vector2i(maxi(1, roundi(float(h) * to.x / to.y)) >> i, h >> i)
		_mat(_downs[i]).set_shader_parameter("px", Vector2.ONE / Vector2(to if i == 0 else _downs[i - 1].size) * (maxf(1.0, to.y / float(h) * 0.25) if i == 0 else 1.0))
	for i in 2:
		_ups[i].size = _downs[1 - i].size
		_mat(_ups[i]).set_shader_parameter("px", Vector2.ONE / Vector2(_downs[2].size if i == 0 else _ups[0].size))
	screen.size = to
	_screen_mat.set_shader_parameter("full", full)


## `f` is the frame's buffer (`raw` the same as bytes). Its header has the time and place, shock waves, the sky's colours,
## planets, and what else the screen shader should know: see src/godot/link.ts.
func show(raw: PackedByteArray, f: PackedFloat32Array, zoom: float, css: Vector2) -> void:
	var now := f[0]
	var cam := Vector2(f[1], f[2])
	world.canvas_transform = Transform2D(0.0, Vector2(zoom, zoom), 0.0, Vector2(_size) * 0.5 - cam * zoom)
	RenderingServer.global_shader_parameter_set("sim_time", now)
	RenderingServer.global_shader_parameter_set("texel", 1.0 / zoom)
	for m: ShaderMaterial in [_sky_mat, _screen_mat]:
		m.set_shader_parameter("cam", cam)
		m.set_shader_parameter("view", css)
		m.set_shader_parameter("time", now)
	_screen_mat.set_shader_parameter("waves", raw.slice(12 * 4, 28 * 4).to_vector4_array())
	_screen_mat.set_shader_parameter("bodies", raw.slice(96 * 4, 156 * 4).to_vector4_array())
	_screen_mat.set_shader_parameter("lens", Vector4(f[40], f[41], f[42], f[43]))
	_screen_mat.set_shader_parameter("jolt", f[6])
	motes.set_shader_parameter("camera", Vector4(cam.x, cam.y, css.x, css.y))
	motes.set_shader_parameter("drift", Vector4(f[44], f[45], f[46], f[47]))
	motes.set_shader_parameter("zoom", f[3])
	_screen_mat.set_shader_parameter("hurt", f[7])
	_screen_mat.set_shader_parameter("dim", f[8])
	var o := 28
	_sky_mat.set_shader_parameter("sun", f[84])
	for name: String in ["deep", "mid", "high", "warm"]:
		_sky_mat.set_shader_parameter(name, Vector3(f[o], f[o + 1], f[o + 2]))
		o += 3
