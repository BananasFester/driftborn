shader_type canvas_item;
render_mode unshaded;
// Every shape on the display, drawn as a rect whose UV says which one it is (see ink.gd): the column picks the shape,
// the row its line width (0: filled). Edges are worked out here, so they're sharp at any size.
uniform float u = 1.0; // screen pixels in a CSS pixel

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

void fragment() {
	vec2 g = UV * 16.0;
	int kind = int(g.x);
	float w = floor(g.y) * 0.25 * u; // half the line's width
	vec2 p = (fract(g) - 0.5) * 2.5; // -1..1 across the rect
	vec2 px = vec2(length(vec2(dFdx(p.x), dFdy(p.x))), length(vec2(dFdx(p.y), dFdy(p.y))));
	vec2 room = 1.0 / max(px, vec2(0.00001));
	vec2 q = p * room; // screen pixels from the middle
	vec2 h = room - 3.0 * u; // the shape's own half size: the rest is room for soft edges
	vec2 c = abs(q);
	float d = -1.0; // distance to the edge, negative inside
	if (kind == ROUND) d = length(q) - h.x;
	else if (kind == ARC) d = abs(length(q) - h.x);
	else if (kind == ARROW) d = max(dot(vec2(q.x / u - 9.0, c.y / u), vec2(0.4706, 0.8824)), dot(vec2(q.x / u + 2.0, c.y / u), vec2(-0.8944, -0.4472))) * u;
	else if (kind == DART) d = max(dot(vec2(q.x / u - 6.0, c.y / u), vec2(0.3387, 0.9409)), dot(vec2(q.x / u + 2.0, c.y / u), vec2(-0.8742, -0.4856))) * u;
	else if (kind == GEM) d = (c.x + c.y - h.x) * 0.7071;
	else if (kind == PLATE) d = max(max(c.x - h.x, c.y - h.y), (abs(q.x + q.y) - (h.x + h.y - 9.0 * u)) * 0.7071);
	else if (kind == CORNERS) d = max(abs(max(c.x, c.y) - h.x), h.x * 0.6 - min(c.x, c.y) + w);
	else if (kind == CROSS) d = max(abs(c.x - c.y) * 0.7071, max(c.x, c.y) - h.x);
	else if (kind == PLUS) d = min(max(c.x - h.x, c.y), max(c.y - h.x, c.x));
	else if (kind == MINUS) d = max(c.x - h.x, c.y);
	if (w > 0.0) d = (kind == ROUND || kind == PLATE ? abs(d) : d) - w;
	if (kind == ARC) d = max(d, (abs(atan(q.y, q.x)) - 0.4) * h.x);
	float a = kind == SOLID ? 1.0 : kind == FADE ? 0.5 - 0.5 * p.x : clamp(0.5 - d, 0.0, 1.0);
	COLOR.a *= a;
}
