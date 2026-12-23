shader_type canvas_item;
render_mode unshaded, blend_disabled;
// The nebula, drawn small (it's soft anyway) and scaled up by the screen shader. Clouds are lit from the sun's side.
uniform sampler2D nebula : filter_linear_mipmap, repeat_enable;
uniform vec2 cam;
uniform vec2 view = vec2(1280.0, 720.0); // in world units at zoom 1
uniform vec3 deep = vec3(0.012, 0.039, 0.086);
uniform vec3 mid = vec3(0.06, 0.20, 0.40);
uniform vec3 high = vec3(0.31, 0.62, 0.82);
uniform vec3 warm = vec3(0.72, 0.25, 0.20);
uniform float time;
uniform float sun = 1.0;

void fragment() {
	vec2 px = (UV - 0.5) * view;
	vec2 far = (cam * 0.045 + px) / 2300.0;
	vec2 near = (cam * 0.085 + px) / 1500.0 + 0.37;
	vec4 a = texture(nebula, far);
	vec4 b = texture(nebula, near.yx * vec2(1.0, -1.0));
	vec4 c = texture(nebula, far * 3.1 + vec2(time * 0.0006, 0.2));
	float cloud = a.r * 0.62 + b.r * 0.22 + c.r * 0.16;
	// The same clouds a little nearer the sun: where they're thinner, light gets through to here.
	float shade_to = textureLod(nebula, far - vec2(0.55, 0.65) * 0.030, 1.0).r * 0.62 + b.r * 0.22 + c.r * 0.16;
	float lit = clamp((cloud - shade_to) * 2.6 + 0.42, 0.0, 1.0);
	float dust = smoothstep(0.42, 0.85, a.b * 0.7 + c.b * 0.3);
	float body = smoothstep(0.34, 0.86, cloud);
	vec3 col = mix(deep * 0.55, mid, body * (0.35 + lit * 0.8));
	col = mix(col, high, smoothstep(0.62, 1.0, cloud) * lit * 0.55);
	float ember = smoothstep(0.52, 0.88, a.a * 0.75 + b.g * 0.3) * body;
	col = mix(col, warm * (0.35 + lit * 0.85), ember * 0.72);
	float thread = pow(a.g, 3.2) * 0.5 + pow(c.g, 4.0) * 0.22;
	col += mix(high, vec3(1.0, 0.72, 0.5), ember) * thread * body * (0.25 + lit * 0.55);
	col *= 1.0 - dust * 0.72;
	// Sunlight scattered through it all, from the upper left.
	float s = 1.0 - clamp(length((px + view * vec2(0.44, 0.42)) / 820.0), 0.0, 1.0);
	float haze = 0.45 + 0.75 * cloud * (1.0 - dust * 0.7);
	col += (vec3(0.62, 0.36, 0.34) * s * s * 0.26 * haze + vec3(1.0, 0.70, 0.38) * pow(s, 4.0) * 0.55 * haze + vec3(1.0, 0.9, 0.7) * pow(s, 12.0) * 0.9) * sun;
	float grain = fract(52.9829189 * fract(dot(FRAGCOORD.xy, vec2(0.06711056, 0.00583715))));
	COLOR = vec4(col * 0.62 + (grain - 0.5) / 255.0, 1.0);
}
