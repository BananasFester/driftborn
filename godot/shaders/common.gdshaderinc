// Shared by everything drawn in the world view.
//
// Colours are written at HEADROOM of full strength, so an 8-bit target can still hold highlights brighter than white:
// the screen shader undoes the scale, blooms what's over 1.0 and rolls it off.
const float HEADROOM = 0.6;
/** Towards the sun: upper left, a little above the plane. */
const vec3 SUN = vec3(-0.5513, -0.6515, 0.5212);
const vec3 SUN_LIGHT = vec3(2.75, 2.48, 2.10);
const vec3 SKY_COOL = vec3(0.022, 0.046, 0.088);
const vec3 SKY_WARM = vec3(0.052, 0.030, 0.026);

global uniform float sim_time;
global uniform int light_count;
// What changes from frame to frame (src/godot/link.ts), 256 texels to a row: a row of lights, four about hulls, four of
// mining cuts. One texture, because Godot keeps its own from slot 8 on, these globals among them: a shader may have
// seven at most, or it reads the clock out of a picture. tools/godot/build.mjs counts them.
global uniform sampler2D frame_data : filter_nearest, repeat_disable;
#define DATA(i) texelFetch(frame_data, ivec2((i) & 255, (i) >> 8), 0)
#define LIGHT(i) DATA(i)
#define CELL(i) DATA((i) + 256)
#define CUT(i) DATA((i) + 1280)
// Loops over data stop here whatever the data says: a wrong number must never hang the graphics chip.
const int MOST_LIGHTS = 32;
const int MOST_CUTS = 24;
// World units per rendered pixel, for edges that stay one pixel soft at any zoom.
global uniform float texel;

float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

// Every light near a point, folded into first-order spherical harmonics, one vector per colour channel. Done per
// vertex; a pixel then needs three dot products however many lights there are.
void gather_lights(vec2 p, float z, out vec4 lr, out vec4 lg, out vec4 lb) {
	lr = vec4(0.0);
	lg = vec4(0.0);
	lb = vec4(0.0);
	for (int i = 0; i < MOST_LIGHTS; i++) {
		if (i >= light_count) break;
		vec4 at = LIGHT(i); // x, y, height, reach
		vec2 d = at.xy - p;
		float q = dot(d, d) / (at.w * at.w);
		if (q >= 1.0) continue;
		float fall = (1.0 - q) * (1.0 - q) / (1.0 + 6.0 * q);
		vec3 c = LIGHT(MOST_LIGHTS + i).rgb * fall;
		vec4 sh = vec4(normalize(vec3(d, at.z - z)), 0.16);
		lr += sh * c.r;
		lg += sh * c.g;
		lb += sh * c.b;
	}
}

// Light on a surface. Albedo comes in as display colour; the result is linear.
vec3 shade(vec3 albedo, vec3 n, float ao, float gloss, float sun, vec4 lr, vec4 lg, vec4 lb) {
	vec3 alb = albedo * albedo;
	float nl = max(0.0, dot(n, SUN)) * sun;
	float side = 0.5 + 0.5 * dot(n.xy, vec2(0.78, 0.62));
	vec3 light = SUN_LIGHT * nl + mix(SKY_WARM, SKY_COOL, side) * (1.1 + n.z) * ao;
	vec4 n1 = vec4(n, 1.0);
	vec3 dyn = max(vec3(0.0), vec3(dot(lr, n1), dot(lg, n1), dot(lb, n1)));
	light += dyn * (0.35 + 0.65 * ao);
	// Highlights: the sun's, and one for all the dynamic light, along its average direction.
	float e = mix(10.0, 150.0, gloss * gloss);
	float f = (0.03 + 0.17 * gloss) * (e + 8.0) * 0.04;
	vec3 h = normalize(SUN + vec3(0.0, 0.0, 1.0));
	vec3 spec = SUN_LIGHT * (pow(max(0.0, dot(n, h)), e) * f * nl);
	vec3 avg = lr.xyz + lg.xyz + lb.xyz;
	float strength = length(avg);
	if (strength > 0.002) {
		vec3 h2 = normalize(avg / strength + vec3(0.0, 0.0, 1.0));
		spec += dyn * (pow(max(0.0, dot(n, h2)), e * 0.6) * f * 1.4);
	}
	// A faint sky reflection, so turning metal catches different parts of it, and a cool rim on the far side.
	float band = smoothstep(0.15, 0.55, n.y) * (1.0 - smoothstep(0.55, 0.95, n.y));
	spec += (SKY_COOL * band * 1.6 + SKY_WARM * max(0.0, -n.x) * 0.5) * gloss * ao;
	float rim = pow(1.0 - clamp(n.z, 0.0, 1.0), 3.0) * side;
	return alb * light + spec * ao + vec3(0.010, 0.026, 0.055) * rim;
}

// Linear light to what's stored in the world view.
vec3 store(vec3 linear) { return sqrt(max(vec3(0.0), linear)) * HEADROOM; }

vec2 turn(vec2 v, vec2 cs) { return vec2(v.x * cs.x - v.y * cs.y, v.x * cs.y + v.y * cs.x); }
vec2 unturn(vec2 v, vec2 cs) { return vec2(v.x * cs.x + v.y * cs.y, v.y * cs.x - v.x * cs.y); }
