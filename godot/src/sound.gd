class_name Sound
extends RefCounted
## Sound and music. On the web they play through web/audio.js; elsewhere the game is silent.

var ear := Vector2.ZERO ## Where the listener is, in the world.


func at(_name: StringName, _pos: Vector2, _level := 1.0, _pitch := 1.0) -> void:
	pass


func ui(_name: StringName) -> void:
	pass


func mining(_touching: bool) -> void:
	pass
