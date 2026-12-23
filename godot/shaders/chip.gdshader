shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Tumbling debris: torn plate (kind 0), rock (1) and crystal (2), lit like everything else.
#include "burst.gdshaderinc"

varying vec2 v_at;
varying flat vec4 v_a; // age, kind, seed, heat
varying flat vec4 v_face; // normal, flip
varying flat vec4 v_tint;
varying flat vec2 v_rot;
varying flat vec3 v_light;

void vertex() {
	Piece q;
	bool on = piece(VERTEX_ID / 4, 0.45, MODEL_MATRIX, INSTANCE_CUSTOM, 0.9, q);
	vec2 corner = VERTEX;
	VERTEX = vec2(0.0);
	if (on) {
		float spin = (q.r.y - 0.5) * 9.0 * q.t + q.r.x * TAU;
		float tumble = (q.r.w - 0.5) * 14.0 * q.t + q.r.z * TAU;
		float flat_on = cos(tumble);
		v_rot = vec2(cos(spin), sin(spin));
		float size = q.size * mix(0.45, 1.25, q.r.w * q.r.w) * smoothstep(1.0, 0.8, q.age);
		vec2 p = corner * vec2(1.0, q.kind < 0.5 ? max(0.16, abs(flat_on)) : 0.85) * size;
		vec2 world = q.at + turn(p, v_rot);
		vec3 n = q.kind < 0.5 ? vec3(0.0, sin(tumble) * sign(flat_on), abs(flat_on)) : vec3(0.0, 0.0, 1.0);
		n.xy = turn(n.xy, v_rot);
		vec4 lr, lg, lb;
		gather_lights(world, 6.0, lr, lg, lb);
		v_face = vec4(n, flat_on);
		vec4 n1 = vec4(n, 1.0);
		v_light = max(vec3(0.0), vec3(dot(lr, n1), dot(lg, n1), dot(lb, n1)));
		v_at = corner;
		v_a = vec4(q.age, q.kind, q.r.x, exp(-q.t * 1.7) * COLOR.a);
		v_tint = COLOR;
		VERTEX = world;
	}
}

void fragment() {
	// An irregular polygon from a few random half-planes.
	float d = 1.0;
	vec2 lean = vec2(0.0);
	for (int i = 0; i < 6; i++) {
		float h = hash1(v_a.z * 31.0 + float(i) * 3.3);
		float a = (float(i) + h * 0.8) * 1.0472;
		vec2 dir = vec2(cos(a), sin(a));
		float e = mix(0.42, 0.92, hash1(h * 17.0 + 2.0)) - dot(v_at, dir);
		if (e < d) { d = e; lean = dir; }
	}
	float w = fwidth(d);
	float a = smoothstep(0.0, max(w, 0.02), d);
	if (a <= 0.0) discard;
	float bevel = v_a.y < 0.5 ? smoothstep(0.16, 0.02, d) * 0.5 : smoothstep(0.75, 0.0, d);
	vec3 n = normalize(v_face.xyz + vec3(turn(lean, v_rot), 0.0) * bevel * 1.2);
	vec3 alb = v_tint.rgb * v_tint.rgb * (0.7 + 0.6 * hash1(v_a.z * 9.0));
	vec3 c = alb * (SUN_LIGHT * max(0.0, dot(n, SUN)) + SKY_COOL * 1.4 + v_light);
	float glint = pow(max(0.0, dot(n, normalize(SUN + vec3(0.0, 0.0, 1.0)))), 40.0);
	c += SUN_LIGHT * glint * (v_a.y < 0.5 ? 0.9 : v_a.y > 1.5 ? 1.4 : 0.05);
	vec3 hot = v_a.y > 1.5 ? v_tint.rgb : vec3(1.0, 0.3, 0.05);
	c += hot * v_a.w * (0.25 + 1.6 * smoothstep(0.4, 0.0, d));
	COLOR = vec4(store(c) * a, a);
}
