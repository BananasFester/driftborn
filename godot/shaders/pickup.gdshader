shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Things to collect: scrap, ore, crystal and credit chips, each a small lit solid in a pulse of its own colour.
#include "common.gdshaderinc"

varying vec2 v_at;
varying flat vec4 v_a; // kind, seed, spin as cos/sin
varying flat vec3 v_tint;
varying flat vec3 v_light;

void vertex() {
	vec2 o = MODEL_MATRIX[3].xy;
	float a = MODEL_MATRIX[2].x;
	v_a = vec4(INSTANCE_CUSTOM.xy, cos(a), sin(a));
	v_at = VERTEX * 2.6;
	v_tint = COLOR.rgb;
	vec4 lr, lg, lb;
	gather_lights(o, 6.0, lr, lg, lb);
	v_light = vec3(lr.w, lg.w, lb.w) * 5.0;
	VERTEX = o + VERTEX * 2.6 * INSTANCE_CUSTOM.z;
}

void fragment() {
	vec2 p = unturn(v_at, v_a.zw);
	int kind = int(v_a.x);
	int sides = kind == 3 ? 6 : kind == 2 ? 5 : 7;
	float d = 9.0;
	vec2 lean = vec2(0.0);
	for (int i = 0; i < sides; i++) {
		float h = kind == 3 ? 0.0 : hash1(v_a.y * 31.0 + float(i) * 3.3);
		float a = (float(i) + h * 0.7) * TAU / float(sides);
		vec2 dir = vec2(cos(a), sin(a));
		float e = (kind == 3 ? 0.8 : mix(0.5, 1.0, hash1(h * 17.0 + 2.0))) * (kind == 2 ? mix(1.35, 0.55, abs(dir.y)) : 1.0) - dot(p, dir);
		if (e < d) { d = e; lean = dir; }
	}
	float a = smoothstep(0.0, 0.12, d);
	float bevel = kind == 3 ? smoothstep(0.24, 0.1, d) : smoothstep(0.8, 0.0, d);
	vec3 n = normalize(vec3(turn(lean, v_a.zw) * bevel, 0.8));
	vec3 t = v_tint * v_tint;
	vec3 alb = kind == 0 ? vec3(0.24, 0.26, 0.29) : kind == 1 ? mix(vec3(0.14, 0.10, 0.08), t, step(0.62, hash1(floor(p.x * 3.0) + floor(p.y * 3.0) * 7.0 + v_a.y * 50.0))) : t * 0.7;
	vec3 c = alb * (SUN_LIGHT * max(0.0, dot(n, SUN)) + SKY_COOL * 2.0 + v_light);
	c += SUN_LIGHT * pow(max(0.0, dot(n, normalize(SUN + vec3(0.0, 0.0, 1.0)))), 30.0) * (kind == 1 ? 0.15 : 0.9);
	if (kind == 3) c += t * smoothstep(0.3, 0.35, d) * (0.6 + 0.4 * step(0.0, sin(p.y * 9.0)));
	if (kind == 2) c += t * (0.35 + 0.5 * bevel);
	float pulse = 0.6 + 0.4 * sin(sim_time * 4.0 + v_a.y * 30.0);
	float r = length(v_at);
	vec3 halo = t * (exp(-r * r * 1.1) * 0.35 + exp(-pow(abs(r - 1.5 - 0.15 * pulse) * 9.0, 2.0)) * 0.22) * pulse * smoothstep(2.6, 1.8, r);
	COLOR = vec4(store(c) * a + store(halo) * (1.0 - a), a);
}
