shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Fire, smoke and dust. One MultiMesh instance is a burst of up to 8 puffs that the vertex shader spreads and ages.
#include "burst.gdshaderinc"

uniform sampler2D puffs : filter_linear_mipmap, repeat_disable;

varying vec4 v_uv; // atlas uv, corner
varying flat vec4 v_a; // age 0..1, heat, kind, noise seed
varying flat vec4 v_tint; // colour, opacity
varying flat vec2 v_rot;
varying vec4 v_lr;
varying vec4 v_lg;
varying vec4 v_lb;

void vertex() {
	Piece q;
	bool on = piece(VERTEX_ID / 4, 0.62, MODEL_MATRIX, INSTANCE_CUSTOM, 2.2, q);
	vec2 corner = VERTEX;
	VERTEX = vec2(0.0);
	if (on) {
		// Bursts open fast, then keep drifting apart.
		float grow = (1.0 - exp(-6.0 * q.age)) * 0.75 + q.age * 0.55 + 0.12;
		float a = q.r.x * TAU + (q.r.y - 0.5) * 1.6 * q.t;
		v_rot = vec2(cos(a), sin(a));
		vec2 world = q.at + turn(corner, v_rot) * q.size * grow * mix(0.6, 1.25, q.r.z);
		float cell = floor(q.r.w * 8.0);
		v_uv = vec4((vec2(mod(cell, 4.0), floor(cell / 4.0)) + corner * 0.49 + 0.5) / vec2(4.0, 2.0), corner);
		v_a = vec4(q.age, q.kind < 0.5 ? exp(-q.age * mix(3.2, 7.5, q.r.y)) : 0.0, q.kind, q.r.x);
		v_tint = COLOR;
		vec4 lr, lg, lb;
		gather_lights(world, 14.0, lr, lg, lb);
		v_lr = lr;
		v_lg = lg;
		v_lb = lb;
		VERTEX = world;
	}
}

void fragment() {
	vec4 s = texture(puffs, v_uv.xy);
	float age = v_a.x;
	// Puffs don't fade evenly: thin parts tear open first.
	float worn = age * age * 0.75 + age * 0.12;
	float thick = s.b * (0.45 + s.a * 0.75);
	float a = smoothstep(worn, worn + 0.85, thick) * (1.0 - smoothstep(0.45, 1.0, age)) * v_tint.a * 1.25;
	a = min(a, 1.0);
	vec2 tilt = turn(s.xy * 2.0 - 1.0, v_rot) * 0.9;
	vec3 n = normalize(vec3(tilt, 0.75));
	float up = clamp(dot(n, SUN) * 0.6 + 0.4, 0.0, 1.0);
	vec4 n1 = vec4(n * 0.75, 1.2);
	vec3 light = SUN_LIGHT * up * up * 0.75 + SKY_COOL * 1.3 + max(vec3(0.0), vec3(dot(v_lr, n1), dot(v_lg, n1), dot(v_lb, n1))) * 1.1;
	vec3 c = v_tint.rgb * v_tint.rgb * light * (0.35 + 0.65 * s.a) * (v_a.z < 0.5 ? 0.3 : 1.0);
	float solid = 1.0;
	if (v_a.y > 0.004) {
		// Fire: hottest in the thick middle, cooling through orange to soot.
		float heat = clamp(v_a.y * (0.25 + s.b * 0.8 + (s.a - 0.5) * 1.5), 0.0, 1.0);
		vec3 fire = vec3(0.95, 0.13, 0.015) * smoothstep(0.03, 0.35, heat) + vec3(1.9, 0.85, 0.10) * smoothstep(0.28, 0.62, heat) + vec3(1.6, 2.2, 1.5) * smoothstep(0.58, 0.95, heat);
		c = c * (1.0 - heat) + fire;
		solid = 1.0 - heat * 0.8;
	}
	COLOR = vec4(store(c) * a, a * solid);
}
