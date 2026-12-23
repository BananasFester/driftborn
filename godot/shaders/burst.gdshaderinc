// How a burst's pieces fly. Everything about a burst sits in one MultiMesh instance, written once when it spawns
// (view/bursts.gd), so nothing runs per particle on the CPU:
//   transform columns: drift velocity | axis times speed | birth time, life | origin      (full floats)
//   custom data: pieces + 32 * kind | half angle of the cone | size | seed                 (half floats)
#include "common.gdshaderinc"

struct Piece {
	vec2 at;
	vec2 vel;
	float t; // seconds since birth
	float age; // 0..1
	float size;
	float kind;
	vec4 r; // four random numbers
};

bool piece(int i, float shortest, mat4 m, vec4 data, float drag, out Piece p) {
	int count = int(data.x) % 32;
	float seed = data.w * 61.7 + float(i) * 7.31;
	p.r = vec4(hash1(seed), hash1(seed + 1.7), hash1(seed + 3.1), hash1(seed + 5.9));
	p.t = sim_time - m[2].x;
	p.age = p.t / (m[2].y * mix(shortest, 1.0, p.r.x));
	p.kind = floor(data.x / 32.0);
	p.size = data.z;
	float a = (p.r.y * 2.0 - 1.0) * data.y;
	vec2 dir = turn(m[1].xy, vec2(cos(a), sin(a))) * mix(0.15, 1.0, p.r.z);
	float slow = exp(-drag * p.t);
	p.at = m[3].xy + m[0].xy * p.t + dir * (1.0 - slow) / drag;
	p.vel = m[0].xy + dir * slow;
	return i < count && p.t >= 0.0 && p.age < 1.0;
}
