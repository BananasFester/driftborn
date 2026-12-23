shader_type canvas_item;
render_mode unshaded, blend_disabled;
// The finished frame: sky, stars and planets, the world over them bent by shock waves, bloom, tone mapping, grading.
uniform sampler2D world : filter_linear, repeat_disable;
uniform sampler2D bloom : filter_linear, repeat_disable;
uniform sampler2D sky : filter_linear, repeat_disable;
uniform sampler2D stars : filter_linear_mipmap, repeat_enable;
uniform sampler2D nebula : filter_linear_mipmap, repeat_enable;
uniform vec2 cam;
uniform vec2 view; // screen size in units of sky
uniform vec4 waves[4]; // centre (uv), radius and push (fractions of the height)
uniform float time;
uniform float glow = 2.0;
uniform float hurt = 0.0; // red at the edges when badly damaged
uniform float jolt = 0.0; // colour fringes after a hard hit
uniform float dim = 0.0; // for menus
uniform bool full = true; // planets and the third star layer

const vec3 SUN = vec3(-0.5513, -0.6515, 0.5212);

vec3 star_layer(vec2 px, float parallax, float size, float bright) {
	vec4 s = texture(stars, (px + cam * parallax) / size);
	float tw = 0.72 + 0.28 * sin(time * (1.1 + s.a * 3.0) + s.a * 40.0);
	return s.rgb * s.rgb * bright * tw;
}

// A lit ball with cloud bands and an edge of air. Returns premultiplied colour.
vec4 planet(vec2 p, float radius, vec3 dark, vec3 light, vec3 air, float tilt, float bands, float seed) {
	float r = length(p) / radius;
	if (r > 1.25) return vec4(0.0);
	vec3 n = vec3(p / radius, sqrt(max(0.0, 1.0 - r * r)));
	float day = dot(vec3(n.xy, n.z), normalize(vec3(SUN.xy, 0.22)));
	float cover = smoothstep(1.0 + 1.2 / radius, 1.0 - 1.2 / radius, r);
	vec2 q = vec2(n.x * cos(tilt) + n.y * sin(tilt), n.y * cos(tilt) - n.x * sin(tilt));
	float lon = asin(clamp(q.x / max(0.05, sqrt(1.0 - min(0.99, q.y * q.y))), -1.0, 1.0));
	vec2 uv = vec2(lon * 0.13 + time * 0.0006 + seed, q.y * bands);
	float warp = textureLod(nebula, uv * vec2(1.7, 0.8) + 0.3, 1.0).r - 0.5;
	float t = textureLod(nebula, vec2(uv.x * 0.35, uv.y + warp * 0.045), 0.0).r;
	float fine = textureLod(nebula, vec2(uv.x * 2.3 + warp * 0.2, uv.y * 3.1), 0.0).g;
	vec3 c = mix(dark, light, smoothstep(0.25, 0.8, t * 0.8 + fine * 0.25));
	c *= c;
	float sun = smoothstep(-0.12, 0.75, day);
	c *= sun * 1.25 + 0.004;
	float rim = pow(clamp(1.0 - n.z, 0.0, 1.0), 3.0) * smoothstep(-0.25, 0.5, day);
	c += air * air * rim * 0.9;
	float halo = exp(-max(0.0, r - 1.0) * 26.0) * smoothstep(-0.35, 0.55, day) * step(1.0, r) * smoothstep(1.25, 1.1, r);
	return vec4(c * cover + air * air * halo * 0.42 * (1.0 - cover), cover);
}

vec3 tone(vec3 c) {
	// Straight up to middling brightness, then a soft shoulder that lets strong colours drift to white.
	float l = max(c.r, max(c.g, c.b));
	c = mix(c, vec3(l), smoothstep(1.4, 9.0, l) * 0.6);
	return c * (1.0 + c * 0.09) / (1.0 + c * 0.72);
}

void fragment() {
	vec2 uv = UV;
	float aspect = view.x / view.y;
	vec2 bend = vec2(0.0);
	for (int i = 0; i < 4; i++) {
		if (waves[i].w > 0.0) {
			vec2 d = (uv - waves[i].xy) * vec2(aspect, 1.0);
			float l = length(d);
			float w = 0.035 + waves[i].z * 0.22;
			float k = (l - waves[i].z) / w;
			if (abs(k) < 1.0) bend -= d / max(l, 0.001) * (1.0 - k * k) * k * waves[i].w;
		}
	}
	uv += bend / vec2(aspect, 1.0);
	vec2 px = (uv - 0.5) * view;

	vec3 back = texture(sky, uv).rgb / 0.62;
	back *= back;
	vec3 st = star_layer(px, 0.03, 590.0, 0.75);
	if (full) st += star_layer(px.yx + 311.0, 0.016, 910.0, 0.5) + star_layer(px * 0.8 + 177.0, 0.075, 1024.0, 1.0) * 0.8;
	// Thicker in some directions than others.
	st *= 0.25 + 1.6 * smoothstep(0.25, 0.85, textureLod(nebula, (px + cam * 0.03) / 1900.0 + 0.61, 2.0).r);
	back += st * (1.0 - clamp(dot(back, vec3(2.2)), 0.0, 0.8));
	if (full) {
		vec4 g = planet(px - vec2(view.x * 0.31, view.y * 0.30) + cam * 0.022, view.y * 0.24, vec3(0.34, 0.17, 0.10), vec3(0.95, 0.78, 0.58), vec3(0.55, 0.75, 1.0), -0.42, 0.30, 0.0);
		back = back * (1.0 - g.a) + g.rgb;
		vec4 m = planet(px - vec2(view.x * 0.31 - view.y * 0.36, view.y * 0.17) + cam * 0.026, view.y * 0.029, vec3(0.22, 0.24, 0.28), vec3(0.62, 0.62, 0.64), vec3(0.5, 0.7, 0.9), 0.5, 0.9, 0.4);
		back = back * (1.0 - m.a) + m.rgb;
	}
	back *= 0.86;

	vec4 w = texture(world, uv);
	if (jolt > 0.001) {
		vec2 fringe = (uv - 0.5) * 0.012 * jolt;
		w.r = texture(world, uv + fringe).r;
		w.b = texture(world, uv - fringe).b;
	}
	vec3 c = sqrt(back) * (1.0 - w.a) + w.rgb / 0.6;
	c *= c;
	vec3 b = texture(bloom, uv).rgb;
	c += b * b * 1.7 * glow;
	c = tone(c);

	// Grade: cooler shadows, warmer lights, a little contrast; then the lens.
	float l = dot(c, vec3(0.25, 0.6, 0.15));
	c *= mix(vec3(0.90, 0.98, 1.12), vec3(1.05, 1.0, 0.94), smoothstep(0.0, 0.45, l));
	vec2 v = UV - 0.5;
	float corner = dot(v, v);
	c *= 1.0 - corner * 0.85;
	if (hurt > 0.0) c = mix(c, vec3(0.42, 0.01, 0.01) * (0.35 + l), smoothstep(0.10, 0.5, corner) * hurt);
	c *= 1.0 - dim;
	vec3 o = sqrt(clamp(c, 0.0, 1.0));
	o = o * (0.92 + 0.08 * o * (3.0 - 2.0 * o) / max(o, 0.001));
	float grain = fract(52.9829189 * fract(dot(FRAGCOORD.xy, vec2(0.06711056, 0.00583715)) + fract(time) * 0.0));
	COLOR = vec4(o + (grain - 0.5) / 255.0, 1.0);
}
