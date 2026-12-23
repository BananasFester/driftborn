shader_type canvas_item;
render_mode unshaded, skip_vertex_transform, blend_premul_alpha;
// Everything written over the world, in one batch (src/godot/ink.ts): names, bars, arrows, sticks. Edges are worked out
// here, so shapes are sharp at any size; letters come out of a small atlas the page draws.
// Transform columns, in screen pixels: half the width | half the height | shape, half the line's width | middle.
// Custom data: pixels in one of the page's, or a letter's place in the atlas.
uniform sampler2D glyphs : filter_nearest, repeat_disable;

const int SOLID = 0;
const int ROUND = 1;
const int ARC = 2;
const int ARROW = 3;
const int DART = 4;
const int GEM = 5;
const int PLATE = 6;
const int CORNERS = 7;
const int CROSS = 8;
const int PLUS = 9;
const int MINUS = 10;
const int FADE = 11;
const int GLYPH = 12;

varying vec2 v_p; // -1..1 across the quad
varying flat vec4 v_a; // half size, shape, line
varying flat vec4 v_d;

void vertex() {
	v_p = VERTEX;
	v_a = vec4(length(MODEL_MATRIX[0].xy), length(MODEL_MATRIX[1].xy), MODEL_MATRIX[2].xy);
	v_d = INSTANCE_CUSTOM;
	VERTEX = MODEL_MATRIX[3].xy + MODEL_MATRIX[0].xy * v_p.x + MODEL_MATRIX[1].xy * v_p.y;
}

void fragment() {
	int kind = int(v_a.z + 0.5);
	if (kind == GLYPH) {
		vec2 at = (v_d.xy + (v_p * 0.5 + 0.5) * v_d.zw) / vec2(textureSize(glyphs, 0));
		vec2 t = textureLod(glyphs, at, 0.0).rg;
		float a = t.r + t.g * 0.72 * (1.0 - t.r);
		COLOR = vec4(COLOR.rgb * t.r, a) * COLOR.a;
	} else {
		float u = v_d.x, w = v_a.w;
		vec2 q = v_p * v_a.xy; // screen pixels from the middle
		vec2 h = v_a.xy - 3.0 * u; // the shape's own half size: the rest is room for soft edges
		vec2 c = abs(q);
		float d = -1.0; // distance to the edge, negative inside
		if (kind == ROUND) d = length(q) - h.x;
		else if (kind == ARC) d = abs(length(q) - h.x);
		else if (kind == ARROW || kind == DART) {
			float k = h.x / (kind == ARROW ? 9.0 : 6.0); // drawn at that size, and scaled
			vec2 p = vec2(q.x, c.y) / k;
			d = (kind == ARROW ? max(dot(vec2(p.x - 9.0, p.y), vec2(0.4706, 0.8824)), dot(vec2(p.x + 2.0, p.y), vec2(-0.8944, -0.4472)))
				: max(dot(vec2(p.x - 6.0, p.y), vec2(0.3387, 0.9409)), dot(vec2(p.x + 2.0, p.y), vec2(-0.8742, -0.4856)))) * k;
		} else if (kind == GEM) d = (c.x + c.y - h.x) * 0.7071;
		else if (kind == PLATE) d = max(max(c.x - h.x, c.y - h.y), (abs(q.x + q.y) - (h.x + h.y - 9.0 * u)) * 0.7071);
		else if (kind == CORNERS) d = max(abs(max(c.x, c.y) - h.x), h.x * 0.6 - min(c.x, c.y) + w);
		else if (kind == CROSS) d = max(abs(c.x - c.y) * 0.7071, max(c.x, c.y) - h.x);
		else if (kind == PLUS) d = min(max(c.x - h.x, c.y), max(c.y - h.x, c.x));
		else if (kind == MINUS) d = max(c.x - h.x, c.y);
		if (w > 0.0) d = (kind == ROUND || kind == PLATE ? abs(d) : d) - w;
		if (kind == ARC) d = max(d, (abs(atan(q.y, q.x)) - 0.4) * h.x);
		float a = COLOR.a * (kind == SOLID ? 1.0 : kind == FADE ? 0.5 - 0.5 * v_p.x : clamp(0.5 - d, 0.0, 1.0));
		COLOR = vec4(COLOR.rgb * a, a);
	}
}
