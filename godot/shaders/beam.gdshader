shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Lines of light, one instance each: beam weapons, the mining laser, the path a rail slug leaves, lightning.
// Transform columns: from there to here | width, strength | (nothing) | from. Custom data: kind, age, seed.
#include "common.gdshaderinc"

const int BEAM = 0;
const int MINING = 1;
const int TRAIL = 2;
const int FORKED = 3;

uniform sampler2D noise : filter_linear_mipmap, repeat_enable;

varying vec2 v_at; // along in world units, across -1..1
varying flat vec4 v_a; // kind, age, seed, strength
varying flat vec4 v_c; // colour, length
varying flat float v_wide; // half width in world units

void vertex() {
	vec2 d = MODEL_MATRIX[0].xy;
	float len = max(0.001, length(d));
	vec2 dir = d / len;
	int kind = int(INSTANCE_CUSTOM.x + 0.5);
	float x = VERTEX.x * 0.5 + 0.5;
	v_wide = max(MODEL_MATRIX[1].x * (kind == FORKED ? 9.0 : kind == TRAIL ? 3.4 : 3.7), texel * 3.0) * step(0.01, MODEL_MATRIX[1].x);
	v_at = vec2(x * len, VERTEX.y);
	v_a = vec4(INSTANCE_CUSTOM.xyz, MODEL_MATRIX[1].y);
	v_c = vec4(COLOR.rgb * COLOR.rgb, len);
	VERTEX = MODEL_MATRIX[3].xy + d * x + vec2(-dir.y, dir.x) * VERTEX.y * v_wide;
}

// A bolt's sideways wander at a point along it, in half widths: nothing at the ends, where it's fixed.
float wander(float x, float len, float seed) {
	float n = (texture(noise, vec2(x / 900.0 + seed, seed * 3.7)).r - 0.5) * 1.5 + (texture(noise, vec2(x / 210.0 + seed * 5.0, 0.31 + seed)).a - 0.5) * 0.7 + (texture(noise, vec2(x / 60.0, 0.77 + seed)).r - 0.5) * 0.22;
	return n * smoothstep(0.0, 0.12 * len, x) * smoothstep(len, 0.88 * len, x);
}

void fragment() {
	int kind = int(v_a.x + 0.5);
	float x = v_at.x, y = v_at.y, len = v_c.w, power = v_a.w;
	vec3 t = v_c.rgb, c;
	if (kind == FORKED) {
		float d = abs(y - wander(x, len, v_a.z)) * v_wide;
		float w = max(1.5, texel);
		c = vec3(2.2) * exp(-d * d / (w * w)) + t * (exp(-d * d / 60.0) * 0.9 + exp(-d * d / 700.0) * 0.16);
		// Three branches that leave it and die out.
		for (float i = 0.0; i < 3.0; i += 1.0) {
			float from = len * (0.2 + 0.24 * i + 0.1 * hash1(v_a.z * 9.0 + i)), run = len * 0.22, along = (x - from) / run;
			if (along < 0.0 || along > 1.0) continue;
			float side = hash1(v_a.z * 5.0 + i * 3.1) > 0.5 ? 1.0 : -1.0;
			float b = wander(from, len, v_a.z) + side * along * 0.55 + (texture(noise, vec2(x / 90.0 + i, v_a.z)).a - 0.5) * 0.5 * along;
			float e = abs(y - b) * v_wide;
			c += (vec3(1.2) * exp(-e * e / (w * w)) + t * exp(-e * e / 40.0) * 0.5) * (1.0 - along);
		}
		c *= power * smoothstep(1.0, 0.8, abs(y)) * (0.75 + 0.25 * sin(sim_time * 140.0));
	} else if (kind == TRAIL) {
		// The path of a slug: a hairline that frays as it cools.
		float n = texture(noise, vec2(x / 260.0 + v_a.z, y * 0.1 + v_a.z * 3.0)).r - 0.5;
		float n2 = texture(noise, vec2(x / 80.0 - v_a.z, 0.6)).a;
		float r = abs(y + n * v_a.y * 0.9);
		float soft = mix(38.0, 7.0, sqrt(v_a.y));
		c = (vec3(1.5) * exp(-r * r * 110.0) * (1.0 - v_a.y) + t * exp(-r * r * soft) * (1.2 + n2)) * power * smoothstep(1.0, 0.7, abs(y));
		c *= 0.25 + 0.75 * smoothstep(0.0, len, x);
	} else {
		// A white-hot thread in a sheath of plasma, with knots of light running along it.
		float n = texture(noise, vec2(x / 190.0 - sim_time * 1.9, y * 0.05 + sim_time * 0.21)).r;
		float n2 = texture(noise, vec2(x / 70.0 - sim_time * 4.3, 0.37 + y * 0.09)).a;
		float wob = (n - 0.5) * (kind == MINING ? 0.24 : 0.12) * smoothstep(0.0, 26.0, x);
		float r = abs(y + wob);
		float flick = 0.86 + 0.14 * sin(sim_time * 83.0) * sin(sim_time * 51.0);
		float core = smoothstep(0.13, 0.03, abs(y)) * 2.2;
		float knots = pow(n2, 3.0) * 2.2;
		float sheath = exp(-r * r * 30.0) * (0.7 + knots) + exp(-r * r * 6.0) * 0.17;
		c = ((vec3(0.45, 0.55, 0.5) + t * 0.8) * core + t * sheath * 2.6) * flick * power;
		c *= smoothstep(0.0, 5.0, x) * smoothstep(1.0, 0.6, abs(y));
	}
	COLOR = vec4(store(c), 0.0);
}
