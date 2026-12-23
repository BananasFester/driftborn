shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Places in the Deep that aren't made of anything solid: gravity wells, ion storms, and a beacon's song.
// Transform columns: radius | (nothing) | kind, seed | middle.
#include "common.gdshaderinc"

const int WELL = 0;
const int STORM = 1;
const int SONG = 2;

uniform sampler2D noise : filter_linear_mipmap, repeat_enable;

varying vec2 v_p; // world units from the middle
varying flat vec3 v_a; // kind, seed, radius
varying flat vec3 v_c;

void vertex() {
	float r = MODEL_MATRIX[0].x;
	v_a = vec3(MODEL_MATRIX[2].xy, r);
	v_p = VERTEX * r;
	v_c = COLOR.rgb;
	VERTEX = MODEL_MATRIX[3].xy + v_p;
}

// A black throat with matter circling it, winding in and heating up.
vec4 well(vec2 p, float radius, float r, float a) {
	const float THROAT = 64.0;
	float t = sim_time, k = log(max(r, 1.0) / THROAT);
	float turns = a / TAU, wind = turns + k * 0.62 + t * 0.045;
	float n = textureLod(noise, vec2(wind * 2.0, k * 0.55 + t * 0.03), 0.0).r;
	float f = textureLod(noise, vec2(wind * 5.0 + 0.3, k * 1.3 + t * 0.07), 0.0).g;
	float arms = 0.55 + 0.45 * sin(a * 2.0 + k * 7.0 + t * 0.55 + n * 3.0);
	float fall = smoothstep(radius, radius * 0.35, r);
	float hot = exp(-k * 1.9);
	float body = smoothstep(0.28, 0.85, n * 0.7 + f * 0.45) * arms * fall;
	vec3 c = mix(vec3(0.20, 0.07, 0.55), vec3(0.95, 0.62, 1.0), clamp(hot * 1.2, 0.0, 1.0)) * body * (0.10 + 2.2 * hot);
	// One side comes towards us, and is brighter for it.
	c *= 1.0 + 0.55 * cos(a + 0.9);
	c += vec3(0.30, 0.13, 0.62) * exp(-r / 150.0) * 0.55 * fall;
	float ring = exp(-pow((r - 71.0 - sin(t * 1.7) * 1.2) / 3.2, 2.0));
	c += vec3(1.0, 0.86, 1.0) * ring * (1.7 + 0.8 * cos(a + 0.9));
	float dark = smoothstep(THROAT + 5.0, THROAT - 4.0, r);
	float veil = 0.55 * exp(-r / 210.0) * fall;
	return vec4(c * (1.0 - dark), max(dark, veil));
}

// Charged gas: slow clouds with light going off inside them.
vec4 storm(vec2 p, float radius, float r, float seed) {
	float t = sim_time;
	vec2 q = p / 1150.0 + seed;
	float n = texture(noise, q + vec2(t * 0.004, -t * 0.003)).r;
	float m = texture(noise, q.yx * 1.9 + vec2(-t * 0.007, t * 0.005)).a;
	float f = texture(noise, q * 4.3 + vec2(t * 0.012, 0.0)).g;
	float edge = smoothstep(1.0, 0.45, r / radius + (n - 0.5) * 0.55);
	float body = smoothstep(0.30, 0.78, n * 0.6 + m * 0.45) * edge;
	vec3 gas = mix(vec3(0.05, 0.19, 0.22), vec3(0.31, 0.235, 0.10), smoothstep(0.46, 0.82, m));
	// The same clouds nearer the sun: thin there means lit here.
	float lit = clamp((n - textureLod(noise, q - vec2(0.55, 0.65) * 0.035 + vec2(t * 0.004, -t * 0.003), 1.0).r) * 3.0 + 0.5, 0.0, 1.0);
	vec3 c = gas * gas * (0.25 + lit * 1.7) * body;
	c += gas * pow(f, 5.0) * body * 0.5;
	for (float i = 0.0; i < 3.0; i += 1.0) {
		float beat = t * (0.55 + 0.17 * i) + i * 3.7, id = floor(beat), go = fract(beat);
		vec2 at = (vec2(hash1(id + i * 9.1 + seed), hash1(id * 1.7 + i * 4.3 + seed)) - 0.5) * radius * 1.3;
		float on = step(0.45, hash1(id + 0.5 + i)) * exp(-go * 9.0) * (0.55 + 0.45 * step(0.5, fract(go * 23.0)));
		float d = length(p - at) / (radius * 0.34);
		c += vec3(1.0, 0.90, 0.55) * on * exp(-d * d * 2.2) * (0.12 + body * 1.5);
	}
	return vec4(c, body * 0.42);
}

// Rings going out from a beacon, one after the other.
vec4 song(float r, float a, float known) {
	vec3 t = v_c * v_c;
	vec3 c = t * (exp(-r * r / 5200.0) * (0.5 + 0.2 * sin(sim_time * 2.0)) + exp(-r / 120.0) * 0.12);
	for (float i = 0.0; i < 3.0; i += 1.0) {
		float go = fract(sim_time * 0.2 + i / 3.0), at = 56.0 + go * 380.0, left = (1.0 - go) * smoothstep(0.0, 0.08, go);
		float n = textureLod(noise, vec2(a / TAU * 3.0, sim_time * 0.02 + i * 0.3), 0.0).r;
		float d = r - at, line = exp(-d * d / (2.0 + 26.0 * go));
		c += t * (line * (0.4 + n) * 1.5 + exp(d / 46.0) * step(d, 0.0) * 0.16) * left * left * (0.45 + 0.55 * known);
	}
	return vec4(c * smoothstep(436.0, 330.0, r), 0.0);
}

void fragment() {
	float r = length(v_p), radius = v_a.z;
	if (r > radius) discard;
	int kind = int(v_a.x + 0.5);
	float a = atan(v_p.y, v_p.x);
	vec4 o = kind == WELL ? well(v_p, radius, r, a) : kind == STORM ? storm(v_p, radius, r, v_a.y) : song(r, a, v_a.y);
	COLOR = vec4(store(o.rgb), o.a);
}
