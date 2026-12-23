shader_type canvas_item;
render_mode unshaded, blend_disabled;
// Halves (or quarters) the picture. The first step keeps only what's bright.
uniform sampler2D source : filter_linear, repeat_disable;
uniform vec2 px; // one source pixel, in UV
uniform bool first = false;

void fragment() {
	vec3 c;
	if (first) {
		vec4 s0 = texture(source, UV + px * vec2(-1.0, -1.0));
		vec4 s1 = texture(source, UV + px * vec2(1.0, -1.0));
		vec4 s2 = texture(source, UV + px * vec2(-1.0, 1.0));
		vec4 s3 = texture(source, UV + px * vec2(1.0, 1.0));
		// Weighed down by their own brightness, so single hot pixels don't flicker.
		vec3 a0 = s0.rgb / 0.6, a1 = s1.rgb / 0.6, a2 = s2.rgb / 0.6, a3 = s3.rgb / 0.6;
		a0 *= a0; a1 *= a1; a2 *= a2; a3 *= a3;
		vec4 w = 1.0 / (1.0 + vec4(max(a0.r, max(a0.g, a0.b)), max(a1.r, max(a1.g, a1.b)), max(a2.r, max(a2.g, a2.b)), max(a3.r, max(a3.g, a3.b))));
		c = (a0 * w.x + a1 * w.y + a2 * w.z + a3 * w.w) / dot(w, vec4(1.0));
		float l = max(c.r, max(c.g, c.b));
		float knee = clamp(l - 0.35, 0.0, 1.1);
		c *= max(knee * knee / 2.2, l - 0.9) / max(l, 0.001);
	} else {
		c = texture(source, UV).rgb * 2.0;
		c *= c * 0.25;
		vec3 s = texture(source, UV + px * vec2(-1.5, -1.5)).rgb;
		c += s * s * 0.1875;
		s = texture(source, UV + px * vec2(1.5, -1.5)).rgb;
		c += s * s * 0.1875;
		s = texture(source, UV + px * vec2(-1.5, 1.5)).rgb;
		c += s * s * 0.1875;
		s = texture(source, UV + px * vec2(1.5, 1.5)).rgb;
		c += s * s * 0.1875;
		c /= 1.75;
		c *= 1.7;
	}
	COLOR = vec4(sqrt(c / 1.7), 1.0);
}
