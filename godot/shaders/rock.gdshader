shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Asteroids and crystal rocks, all in one batch: a baked shape with fine detail added in the rock's own space, and
// mining cuts carved out of its distance field, their faces cooling from orange. An instance's transform holds
// (link.ts): heading times radius | picture + 16 * kind, radius at full size | first cut, how many | place;
// its custom data a piece's wedge when the rock has broken up: angle, half width, how far it has dissolved.
#include "common.gdshaderinc"

uniform sampler2D rock_shape : filter_linear_mipmap, repeat_disable;
uniform sampler2D rock_surface : filter_linear_mipmap, repeat_disable;
uniform sampler2D rock_detail : filter_linear_mipmap, repeat_enable;
uniform vec2 atlas_size = vec2(4.0, 3.0);
uniform vec3 stone_dark = vec3(0.17, 0.14, 0.125);
uniform vec3 stone_light = vec3(0.60, 0.52, 0.45);
uniform vec3 vein = vec3(0.95, 0.60, 0.24);
uniform vec3 crystal_dark = vec3(0.06, 0.26, 0.34);
uniform vec3 crystal_light = vec3(0.62, 0.97, 1.0);
uniform vec3 moon_dark = vec3(0.21, 0.21, 0.225);
uniform vec3 moon_light = vec3(0.50, 0.50, 0.515);
uniform vec3 void_dark = vec3(0.15, 0.07, 0.34);
uniform vec3 void_light = vec3(0.86, 0.66, 1.0);

varying vec4 v_at; // position in radii, world position
varying flat vec2 v_rot;
varying flat vec4 v_rock; // column and row of its picture, radius at full size, void glass (1) or grey stone (2)
varying flat vec2 v_cuts;
varying flat vec4 v_shard;
varying vec4 v_lr;
varying vec4 v_lg;
varying vec4 v_lb;

void vertex() {
	vec2 world = MODEL_MATRIX[3].xy + turn(VERTEX, MODEL_MATRIX[0].xy);
	v_rot = normalize(MODEL_MATRIX[0].xy);
	float picture = mod(MODEL_MATRIX[1].x, 16.0);
	v_rock = vec4(mod(picture, atlas_size.x), floor(picture / atlas_size.x), MODEL_MATRIX[1].y, max(0.0, floor(MODEL_MATRIX[1].x / 16.0) - 1.0));
	v_cuts = MODEL_MATRIX[2].xy;
	v_shard = INSTANCE_CUSTOM;
	v_at = vec4(VERTEX, world);
	vec4 lr, lg, lb;
	gather_lights(world, 12.0, lr, lg, lb);
	v_lr = lr;
	v_lg = lg;
	v_lb = lb;
	VERTEX = world;
}

void fragment() {
	vec2 p = v_at.xy, atlas_cell = v_rock.xy;
	float size = v_rock.z;
	vec4 shard = v_shard;
	int cut_count = int(v_cuts.y + 0.5);
	float grey = step(1.5, v_rock.w), glass = step(0.5, v_rock.w) - grey;
	vec3 gem_dark = mix(crystal_dark, void_dark, glass), gem_light = mix(crystal_light, void_light, glass);
	vec2 uv = (atlas_cell + clamp(p / 2.6 + 0.5, 0.004, 0.996)) / atlas_size;
	vec4 s = texture(rock_shape, uv);
	float px = 2.6 * size / 384.0; // world units per atlas texel
	float d = (s.a - 0.5) * 48.0 * px; // inside the outline, world units
	vec2 q = p * size;
	vec4 t1 = texture(rock_detail, q / 64.0 + atlas_cell * 0.37);
	vec4 t2 = texture(rock_detail, q.yx / 23.0 + atlas_cell * 0.21);
	d += (t1.b - 0.5) * 1.2;

	// Mining cuts.
	float cut = 99.0, heat = 0.0;
	vec2 lean = vec2(0.0);
	for (int i = 0; i < MOST_CUTS; i++) {
		if (i >= cut_count) break;
		vec4 k = CUT(int(v_cuts.x + 0.5) + i);
		vec2 o = q - k.xy;
		float l = length(o);
		float e = l - k.z * (0.9 + 0.32 * (t1.b - 0.5) + 0.4 * (t2.b - 0.5));
		if (e < cut) { cut = e; lean = -o / max(l, 0.01); }
		heat = max(heat, exp(-(sim_time - k.w) * 1.15) * smoothstep(7.0, 0.0, e));
	}
	d = min(d, cut);
	if (shard.y < 6.5) {
		float a = abs(mod(atan(p.y, p.x) - shard.x + PI, TAU) - PI);
		d = min(d, (shard.y - a) * max(length(q), 1.0) + (t1.b - 0.5) * 9.0);
		d -= shard.z * 9.0 * (0.4 + t2.b);
	}
	float a = smoothstep(-texel * 0.7, texel * 0.7, d);
	if (a <= 0.0) discard;

	vec4 m = texture(rock_surface, uv);
	float gem = smoothstep(0.35, 0.65, m.a);
	float wall = smoothstep(5.0, 0.0, cut) * step(0.01, float(cut_count));
	vec2 tilt = (s.xy * 2.0 - 1.0);
	vec2 fine = (t1.xy * 2.0 - 1.0) * 0.85 + (t2.xy * 2.0 - 1.0).yx * 0.6;
	tilt += fine * mix(1.0, 0.16, gem);
	tilt = mix(tilt, lean * 0.9 + fine, wall * 0.85);
	vec3 n = normalize(vec3(turn(tilt, v_rot), sqrt(max(0.06, 1.0 - min(0.94, dot(s.xy * 2.0 - 1.0, s.xy * 2.0 - 1.0))))));
	float tone = clamp(m.r * 0.72 + (t1.b - 0.5) * 0.5 + (t2.b - 0.5) * 0.3 + 0.1, 0.0, 1.0);
	float ore = m.g * (1.0 - gem) * smoothstep(0.25, 0.6, t1.a + 0.15) * (1.0 - grey);
	vec3 alb = mix(mix(stone_dark, stone_light, tone), mix(moon_dark, moon_light, tone), grey);
	alb = mix(alb, vein, ore * 0.9);
	alb = mix(alb, stone_light * 1.05, wall * 0.5);
	float gloss = mix(0.08, 0.72, ore);
	float ao = m.b * mix(0.45, 1.0, t1.a) * mix(1.0, 0.7, wall);
	vec3 c;
	if (gem > 0.5) {
		alb = mix(gem_dark, gem_light, m.r * m.r);
		c = shade(alb, n, m.b, 0.86, 1.0, v_lr, v_lg, v_lb);
		// Light inside the crystal: stronger towards the tips and at grazing angles.
		float inner = m.r * m.r * 0.5 + pow(1.0 - n.z, 2.0) * 0.55;
		c += gem_light * gem_light * inner * (0.55 + 0.12 * sin(sim_time * 1.3 + q.x * 0.05));
	} else {
		c = shade(alb, n, ao, gloss, 1.0, v_lr, v_lg, v_lb);
		c += vein * vein * ore * 0.16;
	}
	c += mix(vec3(1.0, 0.32, 0.06), gem_light, gem * 0.8) * heat * (0.5 + t2.b * 1.3) * 1.9;
	COLOR = vec4(store(c) * a, a);
}
