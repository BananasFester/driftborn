class_name Rules
extends RefCounted
## The game's numbers: module stats, enemy layouts, difficulty knobs and faction colours. They come from the
## TypeScript version through data/rules.json (written by `node tools/godot/bake.mjs rules`), so the two can't drift.

class Weapon:
	var damage := 0.0
	var cooldown := 1.0
	var speed := 900.0
	var reach := 600.0
	var spread := 0.0
	var color := Color.WHITE
	var size := 3.0
	var sound := &"blaster"
	var pitch := 1.0
	var kind := &"bolt"

class Module:
	var type := &""
	var name := ""
	var hp := 1.0
	var mass := 0.0
	var power := 0.0
	var thrust := 0.0
	var turn := 0.0
	var cargo := 0.0
	var shield := 0.0
	var shield_regen := 0.0
	var mining_rate := 0.0
	var mining_reach := 0.0
	var weapon: Weapon

static var modules: Dictionary[StringName, Module] = {}
static var templates: Dictionary = {}
static var balance: Dictionary = {}
static var palettes: Dictionary = {}
## A weak gun in the player's core, for when every other gun is knocked out.
static var core_gun: Weapon

static var prices: Dictionary ## Credits for a unit of each resource.
# Balance knobs that are read in hot loops.
static var npc_fire_rate := 1.0
static var npc_scatter := 1.0
static var npc_lead := Vector2(1, 1)
static var online_at := 0.35
static var pass_through := 0.5
static var repair_delay := 6.0
static var repair_rate := 0.0

## The end-of-Act-I ship used to test fights (BUILDS.act1 in tools/fightsim.ts).
const ACT1: Array = [
	[0, 0, "core"], [1, 0, "miner"], [-1, 0, "cargo"], [0, -1, "hull"], [0, 1, "hull"], [-1, -1, "thruster"], [-1, 1, "thruster"],
	[1, -1, "blaster"], [1, 1, "blaster"], [-2, 0, "reactor"], [0, -2, "shield"], [2, 0, "cannon"], [0, 2, "armor"], [2, -1, "armor"], [2, 1, "armor"],
]


static func setup() -> void:
	if not modules.is_empty():
		return
	var d: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://data/rules.json"))
	for type: String in d.modules:
		var s: Dictionary = d.modules[type]
		var m := Module.new()
		m.type = type
		m.name = s.name
		m.hp = s.hp
		m.mass = s.mass
		m.power = s.power
		m.thrust = s.get("thrust", 0.0)
		m.turn = s.get("turn", 0.0)
		m.cargo = s.get("cargo", 0.0)
		m.shield = s.get("shield", 0.0)
		m.shield_regen = s.get("shieldRegen", 0.0)
		if s.has("mining"):
			m.mining_rate = s.mining.rate
			m.mining_reach = s.mining.range
		if s.has("weapon"):
			m.weapon = _weapon(s.weapon)
		modules[StringName(type)] = m
	core_gun = _weapon(d.coreGun)
	templates = d.templates
	palettes = d.palettes
	balance = d.balance
	prices = d.prices
	npc_fire_rate = balance.npcFireRate
	npc_scatter = balance.npcScatter
	npc_lead = Vector2(balance.npcLeadMin, balance.npcLeadMax)
	online_at = balance.onlineAt
	pass_through = balance.passThrough
	repair_delay = balance.repairDelay
	repair_rate = balance.repairRate


static func _weapon(w: Dictionary) -> Weapon:
	var g := Weapon.new()
	g.damage = w.damage
	g.cooldown = w.cooldown
	g.speed = w.speed
	g.reach = w.range
	g.spread = w.spread
	g.color = Color(w.color as String)
	g.size = w.size
	g.sound = w.sound
	g.pitch = w.get("pitch", 1.0)
	g.kind = w.get("kind", "bolt")
	return g
