class_name Words
extends Control
## The text of a display, drawn over everyone's shapes. Letters of one size share a texture, so lines are sorted by size:
## that's one draw per size.

var _lines: Array[Array] = []


func _init() -> void:
	mouse_filter = MOUSE_FILTER_IGNORE
	set_anchors_preset(PRESET_FULL_RECT)


## Text at a spot in screen pixels. A shadow falls `drop` pixels below it.
func add(px: int, font: Font, at: Vector2, text: String, color: Color, drop: float) -> void:
	_lines.append([px, font, at, text, color, drop])


func _draw() -> void:
	_lines.sort_custom(func(a: Array, b: Array) -> bool: return a[0] < b[0])
	for l in _lines:
		var c: Color = l[4]
		if l[5] > 0.0:
			draw_string(l[1], l[2] + Vector2(0, l[5]), l[3], HORIZONTAL_ALIGNMENT_LEFT, -1, l[0], Color(0, 0, 0, c.a * 0.75))
		draw_string(l[1], l[2], l[3], HORIZONTAL_ALIGNMENT_LEFT, -1, l[0], c)
	_lines.clear()
