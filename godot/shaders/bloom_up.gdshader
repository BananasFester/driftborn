shader_type canvas_item;
render_mode unshaded, blend_disabled;
// Adds a blurred, wider glow to a sharper one.
uniform sampler2D wide : filter_linear, repeat_disable;
uniform sampler2D narrow : filter_linear, repeat_disable;
uniform vec2 px; // one pixel of `wide`, in UV
uniform float spread = 0.8;

vec3 at(vec2 uv) { vec3 c = texture(wide, uv).rgb; return c * c; }

void fragment() {
	vec3 c = at(UV) * 0.25;
	c += (at(UV + vec2(px.x, 0.0)) + at(UV - vec2(px.x, 0.0)) + at(UV + vec2(0.0, px.y)) + at(UV - vec2(0.0, px.y))) * 0.125;
	c += (at(UV + px) + at(UV - px) + at(UV + vec2(px.x, -px.y)) + at(UV + vec2(-px.x, px.y))) * 0.0625;
	vec3 n = texture(narrow, UV).rgb;
	COLOR = vec4(sqrt(mix(n * n, c, spread)), 1.0);
}
