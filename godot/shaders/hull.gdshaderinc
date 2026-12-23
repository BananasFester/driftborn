// A whole hull in one draw: engine plumes, plates, modules, turret shadows, turrets, running lights. The mesh comes from
// src/godot/hulls.ts. The outline is computed from which neighbouring cells exist, so any layout gets clean edges.
// With WRECK defined it's torn, full of holes, and can be cut up with a mining laser.
#include "common.gdshaderinc"

const int PLUME = 0;
const int HULL = 1;
const int MODULE = 2;
const int SHADOW = 3;
const int HEAD = 4;
const int LAMP = 5;
const int MARK = 6;
const int PART = 7;
const int PART_SHADOW = 8;

uniform sampler2D module_color : filter_linear_mipmap, repeat_disable;
uniform sampler2D module_shape : filter_linear_mipmap, repeat_disable;
uniform sampler2D module_mask : filter_linear_mipmap, repeat_disable;
uniform sampler2D module_glow : filter_linear_mipmap, repeat_disable;
uniform sampler2D plating : filter_linear_mipmap, repeat_enable;
uniform sampler2D grime : filter_linear_mipmap, repeat_enable;
uniform vec2 atlas_scale; // world units to atlas UV

uniform vec3 base = vec3(0.43, 0.47, 0.53);
uniform vec3 paint = vec3(0.85, 0.51, 0.17);
uniform vec3 paint2 = vec3(0.91, 0.89, 0.83);
uniform vec3 trim = vec3(0.37, 0.88, 1.0);
uniform vec3 engine = vec3(0.5, 0.78, 1.0);
uniform vec3 window_light = vec3(1.0, 0.85, 0.54);
uniform int stripe = 1; // 0 none, 1 solid, 2 hazard, 3 saw
uniform float wear = 0.35;
uniform float rust = 0.0;
uniform float lit = 1.0;

varying vec4 v_uv; // atlas uv, position in the cell (or the plume's own coordinates)
varying vec4 v_at; // position in ship space, rotation as cos/sin
varying flat vec4 v_cell;
varying flat vec4 v_kind; // kind, neighbour bits, module light colour index, seed
varying flat vec4 v_state; // thrust, seconds since it came apart (negative while it's whole), where the plating starts
varying flat vec3 v_rest; // fades wreckage out; first mining cut and how many
varying vec4 v_lr;
varying vec4 v_lg;
varying vec4 v_lb;

void vertex() {
	int kind = int(CUSTOM1.x);
	// The hull's texels: two of its own, then one per module: damage (1: knocked out), heat of a recent hit, turret
	// angle, recoil. The first one's number is the length of the x axis, less one; the y axis carries the scale.
	int from = int(length(MODEL_MATRIX[0].xy) + 0.5) - 1;
	vec4 state = CELL(from);
	vec4 cell = CELL(from + 2 + int(CUSTOM0.w));
	float thrust = state.x, breakup = state.y;
	vec2 at = VERTEX;
	vec2 rot = normalize(MODEL_MATRIX[0].xy);
	vec2 facing = rot;
	vec2 local = CUSTOM0.xy;
	if (kind == SHADOW || kind == HEAD) {
		// CUSTOM0.xy is the corner relative to the turret's axis, CUSTOM1.zw where the axis is.
		vec2 q = local - vec2(cell.w * (local.x > 6.0 ? 2.6 : 0.9), 0.0);
		vec2 cs = vec2(cos(cell.z), sin(cell.z));
		at = CUSTOM1.zw + turn(q, cs);
		if (kind == SHADOW) at += unturn(-SUN.xy, rot) * 3.6;
		rot = turn(rot, cs);
		local = at - CUSTOM1.zw;
	} else if (kind == PART) {
		rot = turn(rot, vec2(cos(CUSTOM1.y), sin(CUSTOM1.y))); // stations: every part has its own angle (stations.ts)
	} else if (kind == PART_SHADOW) {
		at += unturn(-SUN.xy, rot) * CUSTOM0.z;
	} else if (kind == PLUME) {
		// CUSTOM0.xy: 0 at the nozzle to 1 at the tip, -1..1 across. The flame grows with thrust.
		float len = (cell.x >= 1.0 ? 0.0 : 1.0) * (9.0 + 62.0 * thrust) * (0.94 + 0.06 * sin(sim_time * 61.0 + CUSTOM1.y));
		at = CUSTOM1.zw + vec2(-local.x * len + 2.0, local.y * 13.0 * (0.8 + 0.2 * thrust));
	}
	vec2 skin = at;
	if (breakup >= 0.0) {
		// Every cell flies off on its own, turning, with whatever stands on it.
		float id = CUSTOM0.w;
		vec2 mid = kind == SHADOW || kind == HEAD || kind == PLUME ? floor(CUSTOM1.zw / 20.0 + 0.5) * 20.0 : VERTEX - CUSTOM0.xy;
		if (kind == PLUME || kind == LAMP) at = mid;
		vec2 dir = normalize(mid + (vec2(hash1(id + 0.3), hash1(id + 7.7)) - 0.5) * 26.0);
		float go = (1.0 - exp(-1.3 * breakup)) / 1.3 * mix(14.0, 95.0, hash1(id + 2.1));
		float a = (hash1(id + 4.4) - 0.5) * 6.0 * (1.0 - exp(-0.8 * breakup)) / 0.8;
		vec2 cs = vec2(cos(a), sin(a));
		at = mid + dir * go + turn(at - mid, cs);
		rot = turn(rot, cs);
	}
	vec2 world = MODEL_MATRIX[3].xy + turn(at, facing) * length(MODEL_MATRIX[1].xy);
	vec4 lr, lg, lb;
	gather_lights(world, 2.0, lr, lg, lb);
	v_lr = lr;
	v_lg = lg;
	v_lb = lb;
	v_uv = vec4(UV, local);
	v_at = vec4(skin, rot);
	v_cell = cell;
	v_state = state;
	v_rest = vec3(breakup < 0.0 ? 1.0 - CELL(from + 1).w : smoothstep(1.0, 0.75, breakup / mix(2.2, 4.5, hash1(CUSTOM0.w + 9.1))), CELL(from + 1).xy);
	v_kind = vec4(CUSTOM1.xy, CUSTOM0.z, hash1(CUSTOM0.w + 3.7));
	VERTEX = world;
}

// Distance in from the hull's outline (negative outside) and the way out, from which neighbours the cell has.
float hull_edge(vec2 p, int bits, out vec2 way) {
	vec2 s = vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
	bool nx = (bits & (p.x < 0.0 ? 2 : 1)) != 0;
	bool ny = (bits & (p.y < 0.0 ? 8 : 4)) != 0;
	bool nd = (bits & (p.y < 0.0 ? (p.x < 0.0 ? 128 : 64) : (p.x < 0.0 ? 32 : 16))) != 0;
	vec2 e = 10.0 - abs(p);
	way = vec2(0.0);
	if (nx && ny) {
		if (nd || e.x < 0.0 || e.y < 0.0) return 10.0;
		float d = length(e);
		way = s * e / max(d, 0.01);
		return d;
	}
	if (nx) { way = vec2(0.0, s.y); return e.y; }
	if (ny) { way = vec2(s.x, 0.0); return e.x; }
	float d = min(e.x, e.y);
	way = e.x < e.y ? vec2(s.x, 0.0) : vec2(0.0, s.y);
	float c = (e.x + e.y - 4.8) * 0.7071;
	if (c < d) { d = c; way = s * 0.7071; }
	return d;
}

// Soot, burns and holes. Returns how burnt it is; `glow` is the ember light along the edges.
float burns(vec2 at, vec4 g, out float glow) {
	float n = g.a * 0.55 + g.r * 0.45;
	float dmg = v_cell.x;
	float line = 1.02 - dmg * 0.62;
	float burnt = smoothstep(line, line + 0.16, n);
	// Only the rim of a burn and the cracks in it glow; the rest is char.
	float edge = smoothstep(line - 0.012, line + 0.02, n) * smoothstep(line + 0.085, line + 0.03, n);
	float cracks = burnt * smoothstep(0.52, 0.70, g.g) * smoothstep(0.35, 0.6, g.a);
	float flicker = 0.75 + 0.25 * sin(sim_time * 17.0 + at.x * 0.6 + v_kind.w * 40.0) * sin(sim_time * 7.3 + at.y);
	glow = edge * (v_cell.y * 1.5 + (dmg >= 1.0 ? 0.28 * flicker : 0.0)) + cracks * (v_cell.y * 1.7 + (dmg >= 1.0 ? 0.18 * flicker : 0.0));
	return burnt;
}

vec3 weather(vec3 alb, vec4 g, float cavity, float convex, inout float gloss) {
	float dirt = clamp((g.r - 0.45) * 1.5 + (0.72 - cavity) * 1.5 + (g.g - 0.5) * 0.35, 0.0, 1.0);
	alb *= 1.0 - dirt * (0.32 + wear * 0.5);
	gloss *= 1.0 - dirt * 0.6;
	float bare = smoothstep(0.62, 0.8, convex * (0.45 + g.a * 0.75)) * (0.35 + wear);
	alb = mix(alb, vec3(0.62, 0.64, 0.66), clamp(bare + g.b * 0.3 * (0.4 + wear), 0.0, 0.75));
	if (rust > 0.0) {
		float c = smoothstep(0.52, 0.72, g.r * 0.6 + g.a * 0.4 + (0.7 - cavity) * 0.3) * rust;
		alb = mix(alb, mix(vec3(0.28, 0.16, 0.09), vec3(0.48, 0.25, 0.12), g.a), c * 0.85);
		gloss *= 1.0 - c * 0.8;
	}
	return alb;
}

#ifdef WRECK
// What time and mining lasers have taken: how far it is to the nearest hole (negative inside one), and how hot its rim is.
float missing(vec2 at, vec2 seed, out float heat) {
	float n = texture(grime, at / 97.0 + seed).a * 0.55 + texture(grime, at.yx / 41.0 + seed).r * 0.45;
	float d = (0.70 - n) * 26.0;
	heat = 0.0;
	int first = int(v_rest.y + 0.5), count = int(v_rest.z + 0.5);
	for (int i = 0; i < MOST_CUTS; i++) {
		if (i >= count) break;
		vec4 c = CUT(first + i);
		float e = length(at - c.xy) - c.z * (0.72 + n * 0.55);
		d = min(d, e);
		heat = max(heat, exp(-(sim_time - c.w) * 1.15) * smoothstep(7.0, 0.0, e));
	}
	return d;
}
#endif

void fragment() {
	int kind = int(v_kind.x);
	int bits = int(v_kind.y);
	vec2 rot = v_at.zw;
	vec2 way;
	float thrust = v_state.x, breakup = v_state.y, v_gone = v_rest.x;
	vec2 plate_offset = v_state.zw;
	float hole = 99.0, molten = 0.0;
#ifdef WRECK
	hole = missing(v_at.xy, plate_offset, molten);
#endif

	if (kind == PLUME) {
		float x = v_uv.z, y = abs(v_uv.w);
		vec2 q = vec2(x * 0.35 + sim_time * 2.6 + v_kind.w, v_uv.w * 0.22);
		float n = texture(grime, q).r * 0.6 + texture(grime, q * vec2(2.3, 1.7) + sim_time * 1.3).a * 0.4;
		// A soft sheath that widens and tears, a tight bright core with shock diamonds, and a glow at the nozzle.
		float w = mix(0.34, 0.52, x) * (0.75 + n * 0.5);
		float fall = (1.0 - x) * (1.0 - x);
		float body = exp(-y * y / (w * w) * 2.2) * fall * (0.35 + 1.1 * n) * smoothstep(1.0, 0.7, y);
		float cw = 0.24 * (1.0 - x * 0.9);
		float core = exp(-y * y / (cw * cw)) * smoothstep(0.62, 0.0, x);
		float dia = pow(0.5 + 0.5 * cos(x * 30.0), 3.0);
		vec3 e2 = engine * engine;
		vec3 c = e2 * body * 2.6 + (e2 * 0.7 + vec3(0.55)) * core * (1.5 + dia * 2.2 * thrust);
		c += e2 * exp(-(x * x * 30.0 + y * y * 5.0)) * 0.8;
		COLOR = vec4(store(c * (0.35 + 0.9 * thrust) * lit), 0.0);
	} else if (kind == LAMP) {
		float d = length(v_uv.zw);
		// Red, green, white; amber and a steady warm one on stations.
		float blink = v_kind.z > 3.5 ? 0.75 + 0.1 * sin(sim_time * 1.3 + v_kind.y) : smoothstep(0.9, 1.0, sin(sim_time * 2.4 + v_kind.y)) + 0.06;
		vec3 c = v_kind.z > 3.5 ? vec3(1.0, 0.78, 0.45) : v_kind.z > 2.5 ? vec3(1.0, 0.55, 0.16) : v_kind.z > 1.5 ? vec3(1.0, 0.95, 0.9) : v_kind.z > 0.5 ? vec3(0.1, 1.0, 0.35) : vec3(1.0, 0.12, 0.08);
		COLOR = vec4(store(c * blink * lit * (exp(-d * d * 14.0) * 3.0 + exp(-d * 4.5) * 0.35) * smoothstep(1.0, 0.6, d)), 0.0);
	} else if (kind == MARK) {
		// Refit marks: a chevron for each level, in the ship's own light.
		float apart = v_kind.z > 1.5 ? 1.25 : 0.0, x = v_uv.z - 0.7 + abs(v_uv.w) * 0.75;
		float d = min(abs(x - apart), abs(x + apart)) - 0.52;
		d = max(d, abs(v_uv.w) - 1.75);
		float a = smoothstep(texel * 0.7, -texel * 0.7, d) * v_gone;
		vec3 c = v_cell.x < 1.0 ? trim * trim * 0.9 * lit + paint2 * paint2 * 0.35 : vec3(0.02);
		COLOR = vec4(store(c) * a, a);
	} else if (kind == PART_SHADOW) {
		COLOR = vec4(0.0, 0.0, 0.0, textureLod(module_color, v_uv.xy, 1.6).a * 0.6);
	} else if (kind == SHADOW) {
		float a = textureLod(module_color, v_uv.xy, 1.6).a;
		COLOR = vec4(0.0, 0.0, 0.0, a * 0.62 * smoothstep(-0.3, 0.6, min(hole, hull_edge(v_uv.zw, bits, way))) * step(breakup, 0.0));
	} else if (kind == HULL) {
		vec2 q = v_at.xy / 160.0 + plate_offset;
		vec4 p = texture(plating, q);
		vec4 g = texture(grime, v_at.xy / 74.0 + plate_offset.yx);
		float d = hull_edge(v_uv.zw, breakup >= 0.0 ? 0 : bits, way);
		if (breakup >= 0.0) d -= (g.a + g.r) * 3.2; // torn edges
#ifdef WRECK
		d -= max(0.0, g.a * 0.7 + p.b * 0.6 - 0.62) * 9.0;
		if (hole < d) { d = hole; way = -way; }
#endif
		float bevel = smoothstep(2.7, 0.1, d);
		vec2 tilt = p.xy * 2.0 - 1.0;
		vec3 n = normalize(vec3(turn(tilt * (1.0 - bevel * 0.5) + way * bevel * 0.95, rot), 1.0 - bevel * 0.45));
		float gloss = 0.5;
		vec3 alb = base * (0.34 + p.b * 0.80);
		// Livery along the open sides.
		float open = v_uv.w > 0.0 ? float((bits & 4) == 0) : float((bits & 8) == 0);
		float y = abs(v_uv.w) - 5.2, x = v_at.x;
		if (stripe > 0 && open > 0.0 && y > -0.2 && y < 1.8) {
			float in_band = smoothstep(-texel, texel, y) * smoothstep(1.6 + texel, 1.6 - texel, y);
			float second = stripe == 2 ? step(0.5, fract((x + y) / 3.0)) : stripe == 3 ? step(abs(fract(x / 3.0) - 0.5) * 3.2, y) : step(0.55, y) * step(y, 1.05);
			alb = mix(alb, mix(paint, paint2, second * 0.92) * (0.75 + p.b * 0.4), in_band * 0.94);
		}
		alb = weather(alb, g, p.a, bevel * 1.1, gloss);
		float ember;
		float burnt = burns(v_at.xy, g, ember);
		alb = mix(alb, vec3(0.035, 0.033, 0.032), burnt * 0.88);
		vec3 c = shade(alb, n, clamp(p.a * 1.25, 0.0, 1.0), gloss * (1.0 - burnt), 1.0, v_lr, v_lg, v_lb);
		float alive = lit * (v_cell.x < 1.0 ? 1.0 : 0.0);
		c += trim * trim * exp(-abs(d - 0.5) * 3.6) * 0.20 * alive;
		c += vec3(1.0, 0.33, 0.07) * (ember * 1.8 + molten * (0.5 + g.a));
		// A dark outer line keeps ships readable against bright sky.
		c = mix(c, vec3(0.002, 0.003, 0.005), smoothstep(0.15, -0.25, d) * 0.92);
		float a = smoothstep(-1.1 - texel, -1.1 + texel, d) * v_gone;
		COLOR = vec4(store(c) * a, a);
	} else {
		vec4 s = texture(module_shape, v_uv.xy);
		vec4 k = texture(module_color, v_uv.xy);
		vec4 m = texture(module_mask, v_uv.xy);
		vec4 e = texture(module_glow, v_uv.xy);
		// Does something taller stand between here and the sun? Two steps up the light's path.
		vec2 up = unturn(SUN.xy, rot) / length(SUN.xy);
		float h = s.b * 8.0;
		float h1 = texture(module_shape, v_uv.xy + up * 1.1 * atlas_scale).b * 8.0;
		float h2 = texture(module_shape, v_uv.xy + up * 2.4 * atlas_scale).b * 8.0;
		float shadow = clamp(max(h1 - h - 0.55, h2 - h - 1.3) * 1.7, 0.0, 1.0);

		vec4 g = texture(grime, v_at.xy / 61.0 + plate_offset + v_kind.w);
		vec3 alb = k.rgb + m.r * base + m.g * paint + m.b * paint2;
		float gloss = m.a;
		bool glass = gloss > 0.86;
		vec2 tilt = s.xy * 2.0 - 1.0;
		vec3 n = normalize(vec3(turn(tilt, rot), sqrt(max(0.05, 1.0 - dot(tilt, tilt)))));
		if (!glass) alb = weather(alb * 0.92, g, s.a, length(tilt) * 1.05, gloss);
		float ember;
		float burnt = burns(v_at.xy, g, ember);
		alb = mix(alb, vec3(0.03, 0.028, 0.027), burnt * 0.9);
		vec3 c = shade(alb, n, s.a, gloss * (1.0 - burnt * 0.9), 1.0 - shadow * 0.85, v_lr, v_lg, v_lb);
		float alive = lit * (v_cell.x < 1.0 ? 1.0 : 0.0);
		vec3 own = v_kind.z < 0.5 ? vec3(0.32, 1.0, 0.55) : v_kind.z < 1.5 ? vec3(1.0, 0.2, 0.35) : v_kind.z < 2.5 ? vec3(0.4, 0.75, 1.0) : v_kind.z < 3.5 ? vec3(1.0, 0.42, 0.10) : vec3(1.0, 0.76, 0.42);
		c += (trim * trim * e.r * 1.3 + window_light * window_light * e.g * 1.9 + engine * engine * e.b * (0.6 + 2.6 * thrust) + own * e.a * 2.2) * alive;
		c += vec3(1.0, 0.33, 0.07) * (ember * 1.9 + molten * (0.5 + g.a));
		// Around the module: its shadow and contact darkness on the plates, but not on empty space.
		float dark = 0.0;
		if (kind == MODULE) dark = (1.0 - (1.0 - shadow * 0.6) * mix(1.0, s.a, 0.9)) * smoothstep(-0.3, 0.6, hull_edge(v_uv.zw, bits, way));
		COLOR = vec4(store(c) * k.a, k.a + dark * (1.0 - k.a)) * v_gone * smoothstep(-texel * 0.7, texel * 0.7, hole);
	}
}
