extends Node
## Paints the game. The rules, the interface and the sound run in the page itself (src/godot/): every frame
## `link.frame()` steps them and hands back one buffer that says what to draw. Nothing here knows what a ship is; it
## cuts the buffer up and passes the parts on. The layout is described in src/godot/link.ts: change both together.

const CLOCK := 0
const CAM := 1
const ZOOM := 3
const SIZE := 4
const JOLT := 6
const HURT := 7
const DIM := 8
const LIGHTS := 9
const QUALITY := 10
const NEWS := 11
const WAVES := 12
const SKY := 28
const TABLE := 48

var link: JavaScriptObject
var stage: Stage
var scene := Scene.new()
var _size := Vector2i.ZERO
var _quality := -1


func _ready() -> void:
	Look.setup()
	stage = Stage.new()
	add_child(stage)
	add_child(scene.over)
	scene.setup(stage.world)
	if OS.has_feature("web"):
		link = JavaScriptBridge.get_interface("link")
	if not link:
		push_error("The page has nothing to draw: this project only runs in the page that tools/godot/build.mjs makes.")
		set_process(false)


func _process(_delta: float) -> void:
	var from: JavaScriptObject = link.frame()
	if not from:
		return
	var raw := JavaScriptBridge.js_buffer_to_packed_byte_array(from)
	var f := raw.to_float32_array()
	var news := int(f[NEWS])
	if news & 1:
		scene.take_meshes(_fetch(link.meshes()))
	if news & 2:
		scene.take_styles(_fetch(link.styles()).to_float32_array())
	if news & 4:
		scene.take_glyphs(_fetch(link.glyphs()))
	var css := Vector2(f[SIZE], f[SIZE + 1])
	var size := get_window().size
	if size != _size or int(f[QUALITY]) != _quality:
		_size = size
		_quality = int(f[QUALITY])
		stage.resize(size, _quality < 3)
	var zoom := f[ZOOM] * size.y / maxf(1.0, css.y)
	stage.show(f, f[CLOCK], Vector2(f[CAM], f[CAM + 1]), zoom, css)
	scene.draw(raw, f)


func _fetch(what: JavaScriptObject) -> PackedByteArray:
	return JavaScriptBridge.js_buffer_to_packed_byte_array(what)
