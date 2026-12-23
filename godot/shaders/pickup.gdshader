shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Things to collect: scrap, ore, crystal, credit chips, void glass and blueprints, each a small lit solid in a pulse of
// its own colour. Missiles are drawn with them.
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

const int CREDITS = 3;
const int BLUEPRINT = 5;
const int MISSILE = 6;

// A sheet of light with a plan drawn on it.
vec4 blueprint(vec2 p, vec2 at, float seed, vec3 t) {
	vec2 q = abs(p);
	float edge = max(q.x, q.y) - 0.78;
	float cut = (q.x + q.y - 1.34) * 0.7071;
	float d = max(edge, cut), w = max(texel * 0.12, 0.03);
	float inside = smoothstep(w, -w, d);
	float lines = smoothstep(0.05 + w, 0.05 - w, abs(d + 0.06));
	lines = max(lines, smoothstep(0.03 + w, 0.03 - w, abs(abs(length(p) - 0.36))) * 0.9);
	lines = max(lines, smoothstep(0.025 + w, 0.025 - w, min(q.x, q.y)) * smoothstep(0.62, 0.58, max(q.x, q.y)) * 0.7);
	float scan = 0.75 + 0.25 * sin(p.y * 16.0 - sim_time * 5.0);
	float r = length(at), pulse = 0.65 + 0.35 * sin(sim_time * 3.0 + seed * 30.0);
	vec3 halo = t * (exp(-r * r * 0.9) * 0.5 + exp(-pow(abs(r - 1.7 - 0.2 * pulse) * 7.0, 2.0)) * 0.3) * pulse * smoothstep(2.6, 1.8, r);
	vec3 c = t * (0.10 + lines * 1.9) * scan + vec3(0.7) * lines * lines * 0.5;
	return vec4(store(c) * inside + store(halo) * (1.0 - inside), inside * 0.82);
}

// Points along +x: a body with fins, a painted nose, and its flame behind.
vec4 missile(vec2 p, vec2 rot, float seed, vec3 t, vec3 light) {
	float w = max(texel * 0.13, 0.02);
	float x = p.x, y = abs(p.y);
	float body = max(y - 0.20 * smoothstep(0.92, 0.42, x), max(x - 0.92, -0.74 - x));
	float fins = max(y - 0.40 - (x + 0.5) * -0.55, max(x + 0.34, -0.80 - x));
	float d = min(body, fins);
	float a = smoothstep(w, -w, d);
	vec3 n = normalize(vec3(turn(vec2(0.0, sign(p.y) * smoothstep(0.02, 0.2, y)), rot), 0.7));
	vec3 alb = x > 0.42 ? t : fins < body ? vec3(0.05) : vec3(0.32, 0.34, 0.37);
	vec3 c = alb * (SUN_LIGHT * max(0.0, dot(n, SUN)) + SKY_COOL * 2.5 + light);
	c += SUN_LIGHT * pow(max(0.0, dot(n, normalize(SUN + vec3(0.0, 0.0, 1.0)))), 40.0) * 0.6;
	float back = -0.72 - x, flick = 0.8 + 0.2 * sin(sim_time * 90.0 + seed * 60.0);
	float flame = exp(-y * y / (0.035 + max(0.0, back) * 0.03)) * smoothstep(0.0, 0.05, back) * smoothstep(1.8 * flick, 0.0, back);
	float glare = exp(-(back * back * 2.2 + y * y * 5.0)) * 0.35;
	vec3 fire = vec3(1.0, 0.42, 0.10) * (flame * 2.4 + glare) + vec3(1.6, 1.3, 0.9) * pow(flame, 3.0);
	return vec4(store(c) * a + store(fire) * (1.0 - a), a);
}

void fragment() {
	vec2 p = unturn(v_at, v_a.zw);
	int kind = int(v_a.x);
	if (kind == BLUEPRINT) {
		COLOR = blueprint(p, v_at, v_a.y, v_tint * v_tint);
	} else if (kind == MISSILE) {
		COLOR = missile(p, v_a.zw, v_a.y, v_tint * v_tint, v_light);
	} else {
	bool gem = kind == 2 || kind == 4;
	int sides = kind == 3 ? 6 : gem ? 5 : 7;
	float d = 9.0;
	vec2 lean = vec2(0.0);
	for (int i = 0; i < sides; i++) {
		float h = kind == 3 ? 0.0 : hash1(v_a.y * 31.0 + float(i) * 3.3);
		float a = (float(i) + h * 0.7) * TAU / float(sides);
		vec2 dir = vec2(cos(a), sin(a));
		float e = (kind == 3 ? 0.8 : mix(0.5, 1.0, hash1(h * 17.0 + 2.0))) * (gem ? mix(1.35, 0.55, abs(dir.y)) : 1.0) - dot(p, dir);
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
	if (gem) c += t * (0.35 + 0.5 * bevel);
	float pulse = 0.6 + 0.4 * sin(sim_time * 4.0 + v_a.y * 30.0);
	float r = length(v_at);
	vec3 halo = t * (exp(-r * r * 1.1) * 0.35 + exp(-pow(abs(r - 1.5 - 0.15 * pulse) * 9.0, 2.0)) * 0.22) * pulse * smoothstep(2.6, 1.8, r);
	COLOR = vec4(store(c) * a + store(halo) * (1.0 - a), a);
	}
}
