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
uniform vec4 bodies[15]; // three planets: see src/godot/bodies.ts
uniform vec4 lens; // a gravity well: centre (uv), radius of its throat (share of the height), strength

const vec3 SUN = vec3(-0.5513, -0.6515, 0.5212);

vec3 star_layer(vec2 px, float parallax, float size, float bright) {
	vec4 s = texture(stars, (px + cam * parallax) / size);
	float tw = 0.72 + 0.28 * sin(time * (1.1 + s.a * 3.0) + s.a * 40.0);
	return s.rgb * s.rgb * bright * tw;
}

// Dust and ice around a planet, seen from above its edge. Premultiplied; `near` is 1 on the side in front of it.
vec4 ring(vec2 p, float radius, vec3 tint, float strength, out float near) {
	const vec2 cs = vec2(0.9394, -0.3429);
	vec2 q = vec2(p.x * cs.x + p.y * cs.y, (p.y * cs.x - p.x * cs.y) / 0.27) / radius;
	near = step(0.0, q.y);
	float t = (length(q) - 1.32) / 0.62;
	if (t < 0.0 || t > 1.0) return vec4(0.0);
	float lanes = textureLod(nebula, vec2(t * 0.9 + 0.13, 0.41), 1.0).r * 0.65 + textureLod(nebula, vec2(t * 3.7, 0.77), 0.0).g * 0.35;
	float a = smoothstep(0.2, 0.75, lanes) * smoothstep(0.0, 0.06, t) * smoothstep(1.0, 0.8, t) * (1.0 - 0.85 * smoothstep(0.025, 0.012, abs(t - 0.62))) * strength;
	// The planet's shadow lies across the far side from the sun.
	vec2 s = normalize(SUN.xy), o = p / radius;
	float shade = 1.0 - 0.93 * step(dot(o, s), 0.0) * smoothstep(1.03, 0.97, abs(o.x * s.y - o.y * s.x));
	return vec4(tint * tint * (0.35 + 0.65 * lanes) * shade, 1.0) * a * 0.8;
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
	// A gravity well bends the light from behind it: the sky near it is drawn from further in, and past the middle from
	// the other side. Only the sky: ships have to be where they're seen.
	vec2 sv = uv;
	if (lens.w > 0.0) {
		vec2 d = (uv - lens.xy) * vec2(aspect, 1.0);
		float l = max(length(d), 0.001), e = lens.z * 2.1;
		sv = lens.xy + d / l * (l - e * e / l * lens.w) / vec2(aspect, 1.0);
	}
	vec2 px = (sv - 0.5) * view;

	vec3 back = texture(sky, sv).rgb / 0.62;
	back *= back;
	vec3 st = star_layer(px, 0.03, 590.0, 0.75);
	if (full) st += star_layer(px.yx + 311.0, 0.016, 910.0, 0.5) + star_layer(px * 0.8 + 177.0, 0.075, 1024.0, 1.0) * 0.8;
	// Thicker in some directions than others.
	st *= 0.25 + 1.6 * smoothstep(0.25, 0.85, textureLod(nebula, (px + cam * 0.03) / 1900.0 + 0.61, 2.0).r);
	back += st * (1.0 - clamp(dot(back, vec3(2.2)), 0.0, 0.8));
	if (full) {
		for (int i = 0; i < 15; i += 5) {
			vec4 b = bodies[i];
			vec2 p = px - b.xy;
			if (b.w <= 0.0 || dot(p, p) > b.z * b.z * 4.0) continue;
			vec4 r = vec4(0.0);
			float near = 0.0;
			if (bodies[i + 4].x > 0.0) r = ring(p, b.z, mix(bodies[i + 1].rgb, bodies[i + 2].rgb, 0.75), bodies[i + 4].x, near) * b.w;
			back = back * (1.0 - r.a * (1.0 - near)) + r.rgb * (1.0 - near);
			vec4 g = planet(p, b.z, bodies[i + 1].rgb, bodies[i + 2].rgb, bodies[i + 3].rgb, bodies[i + 1].w, bodies[i + 2].w, bodies[i + 3].w) * b.w;
			back = back * (1.0 - g.a) + g.rgb;
			back = back * (1.0 - r.a * near) + r.rgb * near;
		}
	}
	back *= 0.86;

	vec4 w = texture(world, uv);
	if (jolt > 0.001) {
		vec2 fringe = (uv - 0.5) * 0.0065 * jolt;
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
