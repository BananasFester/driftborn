extends SceneTree
## Plays a scripted scene and saves pictures of it:
##   godot --path godot --fixed-fps 60 --resolution 1280x720 -s test/shoot.gd -- <scene> <out dir> <second> [<second> ...]
## Scenes are in src/demo.gd.

var main: Node
var scene := ""
var dir := ""
var at: Array[float] = []
var t := 0.0
var demo: Demo


func _initialize() -> void:
	var a := OS.get_cmdline_user_args()
	scene = a[0]
	dir = a[1]
	for s in a.slice(2):
		at.append(float(s))
	seed(7)
	main = (load("res://main.tscn") as PackedScene).instantiate()
	root.add_child(main)
	demo = Demo.new(main, scene.trim_suffix("+touch"))
	demo.touch = scene.ends_with("+touch")


func _process(delta: float) -> bool:
	if t == 0.0:
		demo.begin()
	t += delta
	demo.act(t)
	if not at.is_empty() and t >= at[0]:
		var name := "%s/%s_%05.2f.png" % [dir, scene.replace("+", "_"), at.pop_front()]
		RenderingServer.frame_post_draw.connect(func() -> void: root.get_texture().get_image().save_png(name), CONNECT_ONE_SHOT)
		if at.is_empty():
			create_timer(0.1).timeout.connect(quit)
	return false
