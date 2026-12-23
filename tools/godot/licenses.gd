extends SceneTree
## Writes the notices that have to travel with the engine (its MIT licence and those of the libraries inside it):
##   godot --headless --path godot -s ../tools/godot/licenses.gd
## Run it again after moving to another Godot version.


func _init() -> void:
	var f := FileAccess.open("res://web/public/licenses.txt", FileAccess.WRITE)
	f.store_string("""DRIFTBORN: third-party notices

Instrument samples and some effect recordings: GeneralUser GS by S. Christian Collins
  https://github.com/mrbumpy409/GeneralUser-GS
Foley recordings: Impact Sounds and RPG Audio by Kenney (CC0)
  https://kenney.nl

This page runs on Godot Engine %s, https://godotengine.org. Its licence, and those of the libraries built into it:

""" % Engine.get_version_info().string)
	f.store_string(Engine.get_license_text() + "\n")
	for c: Dictionary in Engine.get_copyright_info():
		f.store_string("\n%s\n" % c.name)
		for part: Dictionary in c.parts:
			for holder: String in part.copyright:
				f.store_string("  Copyright %s\n" % holder)
			f.store_string("  Licence: %s\n" % part.license)
	var all := Engine.get_license_info()
	for name: String in all:
		f.store_string("\n\n---- %s ----\n\n%s\n" % [name, all[name]])
	f.close()
	quit()
