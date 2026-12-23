class_name Ink
extends RefCounted
## The shapes of the display: discs, rings, arrows, plates. Each is a rect with one shared shader (ink.gdshader), so all
## of them together are a single draw. Godot's own circles, arcs and polygons cost a draw and new buffers apiece, every
## frame, and a phone's browser spent more time on those than on the rest of the game.

enum {SOLID, ROUND, ARC, ARROW, DART, GEM, PLATE, CORNERS, CROSS, PLUS, MINUS, FADE}
const PAD := 3.0 ## Room around a shape for its line and soft edge, in CSS pixels. The shader counts on it.

static var blank: ImageTexture
static var paint: ShaderMaterial


static func setup() -> void:
	if blank:
		return
	var i := Image.create(16, 16, false, Image.FORMAT_RGBA8)
	i.fill(Color.WHITE)
	blank = ImageTexture.create_from_image(i)
	paint = Look.material("ink")


## The part of `blank` that tells the shader what to draw. Lines go in half pixels.
static func region(kind: int, line: float) -> Rect2:
	return Rect2(kind + 0.1, roundf(line * 2.0) + 0.1, 0.8, 0.8)
