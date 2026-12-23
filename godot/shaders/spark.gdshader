shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Sparks: streaks as long as they're fast, cooling from white through their colour to red.
#include "burst.gdshaderinc"

varying vec2 v_at;
varying flat vec4 v_c;

void vertex() {
	Piece q;
	bool on = piece(VERTEX_ID / 4, 0.25, MODEL_MATRIX, INSTANCE_CUSTOM, 2.6, q);
	vec2 corner = VERTEX;
	VERTEX = vec2(0.0);
	if (on) {
		float speed = max(length(q.vel), 1.0);
		vec2 dir = q.vel / speed;
		float w = max(q.size * (1.0 - q.age * 0.6), texel * 1.3);
		float len = w + speed * 0.028;
		VERTEX = q.at + dir * (corner.x * len) + vec2(-dir.y, dir.x) * corner.y * w;
		v_at = corner;
		float hot = (1.0 - q.age) * (1.0 - q.age);
		vec3 c = COLOR.rgb * COLOR.rgb;
		v_c = vec4(mix(c * vec3(1.0, 0.45, 0.3), c * 1.4 + vec3(0.55, 0.42, 0.25) * hot, smoothstep(0.0, 0.6, 1.0 - q.age)) * COLOR.a * (0.4 + 2.6 * hot), 1.0);
	}
}

void fragment() {
	float along = v_at.x * 0.5 + 0.5; // bright head, fading tail
	float b = smoothstep(1.0, 0.0, abs(v_at.y)) * along * along * smoothstep(1.0, 0.86, v_at.x);
	COLOR = vec4(store(v_c.rgb * b), 0.0);
}
