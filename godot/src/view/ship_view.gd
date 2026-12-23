class_name ShipView
extends MeshInstance2D
## Draws one ship. The mesh is built once from its modules; damage, heat, turrets and engines are shader inputs.

const PLUME := 0
const HULL := 1
const MODULE := 2
const SHADOW := 3
const HEAD := 4
const LAMP := 5
const OWN_LIGHT := {&"miner": 0, &"laser": 1}

var ship: Ship
var palette: Dictionary
var engine := Color.WHITE
var nozzles: PackedVector2Array = []
var muzzle: Dictionary[Ship.Part, float] = {} ## How far each gun's barrel reaches.
var broke_at := -1.0
var smoke_at := 0.0
var power := 0.0 ## Smoothed thrust.
var mat: ShaderMaterial
var shield: MeshInstance2D
var _shield_mat: ShaderMaterial
var _hits := PackedVector4Array()
var _next_hit := 0
var _shield_until := 0.0
var _cells := PackedVector4Array()
var _heads := PackedInt32Array()
var _hot := false

var _v := PackedVector2Array()
var _uv := PackedVector2Array()
var _c0 := PackedFloat32Array()
var _c1 := PackedFloat32Array()
var _ix := PackedInt32Array()


func _init(of: Ship, look: String) -> void:
	ship = of
	palette = Rules.palettes[look]
	engine = Look.color(palette.engine)
	var m: Dictionary = Look.art.modules
	mat = Look.material("ship", {
		"module_color": Look.tex("module_color"), "module_shape": Look.tex("module_shape"), "module_mask": Look.tex("module_mask"),
		"module_glow": Look.tex("module_glow"), "plating": Look.tex("plating"), "grime": Look.tex("grime"),
		"atlas_scale": Vector2(m.ppu / m.width, m.ppu / m.height),
		"base": Look.rgb(Look.color(palette.base)), "paint": Look.rgb(Look.color(palette.paint)), "paint2": Look.rgb(Look.color(palette.paint2)),
		"trim": Look.rgb(Look.color(palette.trim)), "engine": Look.rgb(engine), "window_light": Look.rgb(Look.color(palette.window)),
		"stripe": ["none", "solid", "hazard", "saw"].find(palette.stripe), "lit": 1.0 if palette.lit else 0.0,
		"rust": 1.0 if palette.corroded else 0.0, "wear": 0.35 if look == "player" else 0.62,
		"plate_offset": Vector2(randf(), randf()),
	})
	material = mat
	_build()
	_cells.resize(ship.parts.size())
	Look.bounds(self, ship.radius + 70.0)
	_hits.resize(4)
	for i in 4:
		_hits[i] = Vector4(0, 0, -99, 0)
	_shield_mat = Look.material("shield", {"tint": Look.rgb(Look.color(palette.trim).lerp(Color(0.45, 0.75, 1.0), 0.6))})
	shield = MeshInstance2D.new()
	shield.mesh = Look.quad
	shield.material = _shield_mat
	shield.visible = false


func _corner(at: Vector2, uv: Vector2, a: Vector4, b: Vector4) -> void:
	_v.append(at)
	_uv.append(uv)
	_c0.append_array([a.x, a.y, a.z, a.w])
	_c1.append_array([b.x, b.y, b.z, b.w])


func _close_quad() -> void:
	var o := _v.size() - 4
	_ix.append_array([o, o + 1, o + 2, o, o + 2, o + 3])


## A sprite from the module atlas. `kind` HEAD and SHADOW turn about `at`.
func _sprite(name: String, at: Vector2, kind: int, bits: int, light: int, cell: int) -> void:
	var m: Dictionary = Look.art.modules
	var s: Dictionary = m.sprites[name]
	var ppu: float = m.ppu
	var size := Vector2(s.uv[2], s.uv[3])
	for k: Vector2 in [Vector2(0, 0), Vector2(1, 0), Vector2(1, 1), Vector2(0, 1)]:
		var l := Vector2(s.x, s.y) + size / ppu * k
		var uv := (Vector2(s.uv[0], s.uv[1]) + size * k) / Vector2(m.width, m.height)
		_corner(at + l, uv, Vector4(l.x, l.y, light, cell), Vector4(kind, bits, at.x, at.y))
	_close_quad()


func _build() -> void:
	var sprites: Dictionary = Look.art.modules.sprites
	var bits := {}
	for p in ship.parts:
		var b := 0
		var around: Array[Vector2i] = [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1), Vector2i(1, 1), Vector2i(-1, 1), Vector2i(1, -1), Vector2i(-1, -1)]
		for i in 8:
			if ship.grid.has(p.cell + around[i]):
				b |= 1 << i
		bits[p] = b
	var names := {}
	for p in ship.parts:
		names[p] = _sprite_name(p, bits[p])
	for p in ship.parts:
		for n: Array in sprites[names[p]].get("nozzles", []):
			var at := p.at + Vector2(n[0], n[1])
			nozzles.append(at)
			for k: Vector2 in [Vector2(0, -1), Vector2(1, -1), Vector2(1, 1), Vector2(0, 1)]:
				_corner(at, Vector2.ZERO, Vector4(k.x, k.y, 0, p.index), Vector4(PLUME, randf() * 6.0, at.x, at.y))
			_close_quad()
	for p in ship.parts:
		var b: int = bits[p]
		for k: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)]:
			var l := Vector2(k.x * (10.0 if b & (1 if k.x > 0 else 2) else 11.5), k.y * (10.0 if b & (4 if k.y > 0 else 8) else 11.5))
			_corner(p.at + l, Vector2.ZERO, Vector4(l.x, l.y, 0, p.index), Vector4(HULL, b, p.at.x, p.at.y))
		_close_quad()
	for p in ship.parts:
		_sprite(names[p], p.at, MODULE, bits[p], OWN_LIGHT.get(p.def.type, 2), p.index)
	var heads: Array = []
	for p in ship.parts:
		for t: Array in sprites[names[p]].get("turrets", []):
			heads.append([p, p.at + Vector2(t[0], t[1])])
			_heads.append(p.index)
			var h: Dictionary = sprites["head_" + p.def.type]
			muzzle[p] = h.x + h.uv[2] / Look.art.modules.ppu - 2.0
	for kind: int in [SHADOW, HEAD]:
		for h: Array in heads:
			var p: Ship.Part = h[0]
			_sprite("head_" + p.def.type, h[1], kind, bits[p], OWN_LIGHT.get(p.def.type, 2), p.index)
	_lamps()
	mesh = Look.mesh(_v, _ix, _uv, _c0, _c1)
	_v.clear()
	_uv.clear()
	_c0.clear()
	_c1.clear()
	_ix.clear()


func _sprite_name(p: Ship.Part, b: int) -> String:
	match p.def.type:
		&"hull": return "hull%d" % (absi(p.cell.x * 7 + p.cell.y * 13 + ship.parts.size()) % 5)
		&"cargo": return "cargo%d" % (absi(p.cell.x * 5 + p.cell.y * 3) % 4)
		&"armor": return "armor_front" if not b & 1 else "armor_up" if not b & 8 else "armor_down" if not b & 4 else "armor"
		&"thruster": return "thruster_in" if b & 2 else "thruster"
		&"miner": return "miner_in" if b & 1 else "miner"
	return p.def.type


## Running lights: red to port, green to starboard, white at the stern.
func _lamps() -> void:
	var port := ship.core
	var star := ship.core
	var stern := ship.core
	for p in ship.parts:
		if p.at.y < port.at.y or (p.at.y == port.at.y and p.at.x < port.at.x): port = p
		if p.at.y > star.at.y or (p.at.y == star.at.y and p.at.x < star.at.x): star = p
		if p.at.x < stern.at.x or (p.at.x == stern.at.x and absf(p.at.y) < absf(stern.at.y)): stern = p
	var spots: Array = [[port, Vector2(-5, -9.4), 0], [star, Vector2(-5, 9.4), 1], [stern, Vector2(-8.6, 0), 2]]
	for s: Array in spots:
		var p: Ship.Part = s[0]
		var at: Vector2 = p.at + s[1]
		for k: Vector2 in [Vector2(-1, -1), Vector2(1, -1), Vector2(1, 1), Vector2(-1, 1)]:
			_corner(at + k * 9.0, Vector2.ZERO, Vector4(k.x, k.y, s[2], p.index), Vector4(LAMP, 0, at.x, at.y))
		_close_quad()


## A hit warms up the module it lands on.
func heat(part: Ship.Part, by: float) -> void:
	_cells[part.index].y = minf(1.4, _cells[part.index].y + by)
	_hot = true


func shield_hit(dir: Vector2, now: float, strength: float) -> void:
	_hits[_next_hit] = Vector4(dir.x, dir.y, now, strength)
	_next_hit = (_next_hit + 1) % 4
	_shield_until = now + 0.9
	_shield_mat.set_shader_parameter("hits", _hits)


func break_up(now: float) -> void:
	broke_at = now
	for i in _cells.size():
		_cells[i].x = maxf(_cells[i].x, randf_range(0.7, 1.0))
		_cells[i].y = randf_range(0.7, 1.3)
	_hot = true
	Look.bounds(self, ship.radius + 260.0)


func sync(dt: float, now: float) -> void:
	position = ship.pos
	rotation = ship.angle
	if broke_at >= 0.0:
		mat.set_shader_parameter("breakup", now - broke_at)
	elif ship.changed or ship.damaged_at > now - 0.05 or ship.hull < ship.max_hull:
		ship.changed = false
		for p in ship.parts:
			_cells[p.index].x = 1.0 if p.down else (1.0 - p.hp / p.def.hp) * 0.92
	if _hot:
		var fade := exp(-1.1 * dt)
		_hot = false
		for i in _cells.size():
			if _cells[i].y > 0.01:
				_cells[i].y *= fade
				_hot = true
	if broke_at < 0.0:
		var want := absf(ship.thrust) if ship.thrust > 0.0 else 0.0
		power = lerpf(power, want, 1.0 - exp(-9.0 * dt))
		mat.set_shader_parameter("thrust", power)
		var aiming := ship.aim != Vector2.INF and now - ship.aimed_at < 2.5
		for i in _heads:
			var p := ship.parts[i]
			if p.down:
				continue
			var to := 0.0
			if aiming:
				to = (ship.aim - ship.world(p.at)).angle() - ship.angle
			_cells[i].z = rotate_toward(_cells[i].z, to, (11.0 if aiming else 2.5) * dt)
			_cells[i].w = maxf(0.0, p.cooldown / p.reload - 0.55) / 0.45 if p.cooldown > 0.0 and p.reload > 0.0 else 0.0
	mat.set_shader_parameter("cells", _cells)
	shield.visible = now < _shield_until and broke_at < 0.0
	if shield.visible:
		shield.position = ship.pos
		shield.scale = Vector2.ONE * (ship.radius + 13.0)


func gun_angle(p: Ship.Part) -> float:
	return ship.angle + _cells[p.index].z
