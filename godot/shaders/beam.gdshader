shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// The mining laser: a white-hot thread in a sheath of plasma, with knots of light running along it.
#include "common.gdshaderinc"

uniform sampler2D noise : filter_linear_mipmap, repeat_enable;
uniform vec4 ends; // from, to
uniform vec3 tint = vec3(0.49, 1.0, 0.70);
uniform float power = 1.0;
varying vec3 v_at; // along in world units, across -1..1, length

void vertex() {
	vec2 d = ends.zw - ends.xy;
	float len = max(1.0, length(d));
	vec2 dir = d / len;
	float x = VERTEX.x * 0.5 + 0.5;
	v_at = vec3(x * len, VERTEX.y, len);
	VERTEX = ends.xy + d * x + vec2(-dir.y, dir.x) * VERTEX.y * 11.0;
}

void fragment() {
	float x = v_at.x, y = v_at.y;
	float n = texture(noise, vec2(x / 190.0 - sim_time * 1.9, y * 0.05 + sim_time * 0.21)).r;
	float n2 = texture(noise, vec2(x / 70.0 - sim_time * 4.3, 0.37 + y * 0.09)).a;
	float wob = (n - 0.5) * 0.24 * smoothstep(0.0, 26.0, x);
	float r = abs(y + wob);
	float flick = 0.86 + 0.14 * sin(sim_time * 83.0) * sin(sim_time * 51.0);
	float core = smoothstep(0.13, 0.03, abs(y)) * 2.2;
	float knots = pow(n2, 3.0) * 2.2;
	float sheath = exp(-r * r * 30.0) * (0.7 + knots) + exp(-r * r * 6.0) * 0.17;
	vec3 t = tint * tint;
	vec3 c = ((vec3(0.45, 0.6, 0.5) + t * 0.8) * core + t * sheath * 2.6) * flick * power;
	c *= smoothstep(0.0, 5.0, x) * smoothstep(1.0, 0.6, abs(y));
	COLOR = vec4(store(c), 0.0);
}
