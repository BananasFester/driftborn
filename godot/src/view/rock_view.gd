class_name RockView
extends MeshInstance2D
## Draws a rock, and the cuts mined out of it.

const MOST_CUTS := 24
var rock: Rock
var mat: ShaderMaterial
var _cuts := PackedVector4Array()


func _init(of: Rock) -> void:
	rock = of
	mesh = Look.blob
	var a: Dictionary = Look.art.rocks
	mat = Look.material("rock", {
		"rock_shape": Look.tex("rock_shape"), "rock_surface": Look.tex("rock_surface"), "rock_detail": Look.tex("rock_detail"),
		"atlas_cell": Vector2(rock.variant % int(a.cols), rock.variant / int(a.cols)), "size": rock.base,
	})
	material = mat
	place()


func place() -> void:
	transform = Transform2D(rock.angle, Vector2(rock.radius, rock.radius), 0.0, rock.pos)


## Only the newest cuts are kept: the oldest have long been swallowed by later ones around them.
func show_cuts() -> void:
	_cuts.clear()
	for i in range(maxi(0, rock.cuts.size() - MOST_CUTS), rock.cuts.size()):
		var c := rock.cuts[i]
		_cuts.append(Vector4(c.at.x, c.at.y, c.r, c.born))
	mat.set_shader_parameter("cuts", _cuts)
	mat.set_shader_parameter("cut_count", _cuts.size())
