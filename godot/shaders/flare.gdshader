shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Light without surface: flashes, muzzle fire, shock rings and the rounds themselves. One quad per instance.
#include "burst.gdshaderinc"

const int GLOW = 0;
const int MUZZLE = 1;
const int RING = 2;
const int BLAST = 3;
const int BOLT = 4;
const int SHELL = 5;
const int SLUG = 6;

uniform sampler2D noise : filter_linear_mipmap, repeat_enable;

varying vec2 v_at;
varying flat vec4 v_a; // age, kind, seed, length over width
varying flat vec4 v_c;

void vertex() {
	float t = sim_time - MODEL_MATRIX[2].x;
	float age = t / MODEL_MATRIX[2].y;
	int kind = int(INSTANCE_CUSTOM.x / 32.0);
	vec2 corner = VERTEX;
	VERTEX = vec2(0.0);
	if (t >= 0.0 && age < 1.0) {
		float size = INSTANCE_CUSTOM.z;
		vec2 axis = length(MODEL_MATRIX[1].xy) > 0.001 ? normalize(MODEL_MATRIX[1].xy) : vec2(1.0, 0.0);
		vec2 p = corner * size;
		float stretch = 1.0;
		if (kind == MUZZLE) {
			p = vec2((corner.x * 0.5 + 0.42) * size * 2.0, corner.y * size * 0.62);
		} else if (kind == RING) {
			p *= 0.1 + 0.9 * (1.0 - pow(1.0 - age, 3.0));
		} else if (kind >= BOLT) {
			// A round grows out of the barrel, so it never shows behind it.
			stretch = kind == BOLT ? 7.0 : kind == SHELL ? 4.2 : 30.0;
			float out_by = length(MODEL_MATRIX[1].xy) * t;
			float half_len = min(size * stretch, out_by * 0.5 + size);
			p = vec2(corner.x * half_len, corner.y * max(size, texel * 2.0));
		}
		vec2 along = kind >= BOLT ? MODEL_MATRIX[1].xy * t : vec2(0.0);
		if (kind >= BOLT) axis = normalize(MODEL_MATRIX[1].xy);
		VERTEX = MODEL_MATRIX[3].xy + MODEL_MATRIX[0].xy * t + along + turn(p, axis);
		v_at = corner;
		v_a = vec4(age, float(kind), INSTANCE_CUSTOM.w, stretch);
		v_c = vec4(COLOR.rgb * COLOR.rgb, COLOR.a);
	}
}

void fragment() {
	int kind = int(v_a.y + 0.5);
	float age = v_a.x, left = 1.0 - age;
	vec2 p = v_at;
	float r = length(p);
	float edge = smoothstep(1.0, 0.75, r);
	vec3 c = v_c.rgb;
	if (kind == GLOW) {
		c = c * exp(-r * r * 7.0) * 1.6 + vec3(1.4) * exp(-r * r * 60.0);
		c *= left * left * edge;
	} else if (kind == MUZZLE) {
		float x = v_at.x * 0.5 + 0.42;
		float n = texture(noise, vec2(x * 0.35 + v_a.z, p.y * 0.3)).r;
		float body = smoothstep(0.75, 0.0, abs(p.y) / max(0.05, sqrt(max(0.0, x)) * (1.15 - x) * (0.75 + n)));
		c = (c * body * 3.0 + vec3(2.4) * pow(body, 4.0) * (1.0 - x)) * left * step(0.0, x);
	} else if (kind == RING) {
		float w = mix(0.10, 0.022, sqrt(age));
		float ring = exp(-pow((r - 0.86) / w, 2.0) * 3.0);
		float n = texture(noise, vec2(atan(p.y, p.x) * 0.6366, v_a.z)).r;
		c = c * (ring + exp(-pow(max(0.0, 0.86 - r) / 0.16, 2.0)) * step(r, 0.86) * 0.10) * left * left * smoothstep(0.25, 0.8, n) * 1.7 * smoothstep(1.0, 0.95, r);
	} else if (kind == BLAST) {
		// The first instant of an explosion: a white core throwing spokes of light.
		float a = atan(p.y, p.x);
		float n = texture(noise, vec2(a * 1.273, v_a.z)).a * texture(noise, vec2(a * 0.6366, v_a.z + 0.4)).r;
		float ray = smoothstep(0.1 + n * 1.6, 0.0, r) * smoothstep(1.0, 0.6, r);
		c = (vec3(2.6, 2.3, 1.9) * exp(-r * r * 34.0) + c * (exp(-r * r * 6.0) * 1.5 + ray * 0.65)) * left * left * left * edge;
	} else {
		// A round: hard white core, a sheath of its colour, a tail.
		float x = p.x, tail = smoothstep(-1.0, 0.75, x);
		float body = abs(p.y) / mix(0.25, 1.0, tail);
		float end = smoothstep(1.0, 0.8, x);
		float core = smoothstep(0.42, 0.12, body) * smoothstep(-0.7, 0.4, x) * smoothstep(0.93, 0.7, x);
		c = (c * exp(-body * body * 4.0) * tail * end * 3.4 + (kind == SHELL ? vec3(2.0, 1.5, 0.8) : kind == SLUG ? vec3(2.4) : c * 1.6 + vec3(0.9, 0.7, 0.5)) * core) * smoothstep(1.0, 0.7, abs(p.y));
		c *= smoothstep(0.0, 0.06, left);
	}
	COLOR = vec4(store(c * v_c.a), 0.0);
}
