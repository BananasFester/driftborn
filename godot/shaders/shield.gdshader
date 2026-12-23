shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// A shield only shows where it's struck: a ripple spreads from the hit over a lattice of cells. One instance per hit;
// its custom data: the way to the hit from the ship's middle, seconds since, strength.
#include "common.gdshaderinc"

varying vec2 v_at;
varying flat float v_r;
varying flat vec4 v_hit;
varying flat vec3 v_tint;

void vertex() {
	v_at = VERTEX;
	v_r = length(MODEL_MATRIX[0].xy);
	v_hit = INSTANCE_CUSTOM;
	v_tint = COLOR.rgb;
	VERTEX = (MODEL_MATRIX * vec4(VERTEX, 0.0, 1.0)).xy;
}

float lattice(vec2 p) {
	const vec2 s = vec2(1.0, 1.7320508);
	vec4 h = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
	vec4 q = vec4(p - h.xy * s, p - (h.zw + 0.5) * s);
	vec2 c = dot(q.xy, q.xy) < dot(q.zw, q.zw) ? q.xy : q.zw;
	c = abs(c);
	return 0.5 - max(dot(c, s * 0.5), c.x);
}

void fragment() {
	float r = length(v_at) * 1.04;
	if (r >= 1.0) discard;
	float z = sqrt(1.0 - r * r);
	vec3 n = vec3(v_at * 1.04, z);
	float rim = pow(1.0 - z, 2.2);
	float cells = smoothstep(0.09, 0.015, lattice(n.xy / (0.45 + z) * v_r * 0.13));
	float b = 0.0, core = 0.0;
	float t = v_hit.z, left = 1.0 - t / 0.9;
	if (left <= 0.0) discard;
	float d = acos(clamp(dot(n, normalize(vec3(v_hit.xy, 0.25))), -1.0, 1.0));
	b = (exp(-pow((d - t * 3.4) * 5.0, 2.0)) * left * 0.7 + exp(-d * d * 5.5) * left * left * 1.5) * v_hit.w;
	core = exp(-d * d * 60.0) * pow(left, 6.0) * v_hit.w;
	vec3 c = v_tint * v_tint * b * (0.16 + cells * 0.85 + rim * 1.9) + vec3(1.8) * core;
	COLOR = vec4(store(c * smoothstep(1.0, 0.97, r)), 0.0);
}
