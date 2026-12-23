shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Dust drifting past, nearer than the ships: it says how fast you're going when there's nothing else to go by.
// Nothing is sent for it but the camera: each speck works out its own place, wrapped round the edges of the screen.
#include "common.gdshaderinc"

uniform vec4 camera; // where it is in the world, and the size of its view in the page's pixels
uniform vec4 drift; // how far it has flown since the start, and its speed a second, both in the page's pixels
uniform float zoom = 1.0; // the page's pixels per world unit

varying vec3 v_p; // along, across, brightness

void vertex() {
	float id = float(INSTANCE_ID), near = 1.2 + 0.7 * hash1(id * 3.1 + 0.7), size = 0.5 + 0.7 * hash1(id * 5.3 + 1.9);
	vec2 span = max(camera.zw + 120.0, vec2(1400.0, 900.0)), v = drift.zw * near;
	vec2 at = (fract(vec2(hash1(id + 0.13), hash1(id * 1.7 + 4.1)) - drift.xy * near / span) - 0.5) * span;
	float fast = length(v), len = size + min(fast * 0.010, 34.0);
	vec2 dir = fast > 1.0 ? v / fast : vec2(1.0, 0.0);
	v_p = vec3(VERTEX, (0.05 + 0.13 * hash1(id * 7.7)) * smoothstep(0.0, 1.0, 0.45 + fast / 260.0) * pow(size / len, 0.35));
	vec2 o = VERTEX * vec2(len, size) * 1.5;
	VERTEX = camera.xy + (at + o.x * dir + o.y * vec2(-dir.y, dir.x)) / zoom;
}

void fragment() {
	float a = smoothstep(1.0, 0.0, abs(v_p.y)) * smoothstep(1.0, 0.2, abs(v_p.x));
	COLOR = vec4(store(vec3(0.62, 0.78, 1.0) * a * a * v_p.z), 0.0);
}
