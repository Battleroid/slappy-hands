// Bends the fine skin of every hand after the cage that the physics moves, and spreads light inside the gel.
@group(1) @binding(0) var<storage, read> points: array<vec4f>;
@group(1) @binding(1) var<storage, read> rest: array<vec4f>;
@group(1) @binding(2) var<storage, read> lists: array<u32>;      // ringStart, ring, binds, faces' corners, faceStart, faceList
@group(1) @binding(3) var<storage, read> place: array<vec4f>;
@group(1) @binding(4) var<storage, read> weights: array<f32>;
@group(1) @binding(5) var<storage, read_write> turn: array<mat3x3f>;
@group(1) @binding(6) var<storage, read_write> skin: array<vec4f>;    // where; w: how wet it lies on something
@group(1) @binding(7) var<storage, read_write> normal: array<vec4f>;  // w: how far it is stretched
@group(1) @binding(8) var<storage, read_write> light: array<vec4f>;   // twice: what is read and what is written
struct Lists { ringStart: u32, ring: u32, binds: u32, tris: u32, faceStart: u32, faceList: u32, points: u32, skin: u32 };
@group(1) @binding(9) var<uniform> at: Lists;

const BINDS = 12u;

fn inverse3(m: mat3x3f) -> mat3x3f {
  let a = cross(m[1], m[2]); let b = cross(m[2], m[0]); let c = cross(m[0], m[1]);
  return transpose(mat3x3f(a, b, c)) * (1.0 / dot(m[0], a));
}

/// How each point of the cage is turned and stretched, from where its neighbors went.
@compute @workgroup_size(64)
fn turns(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; let seat = id.y;
  if (i >= at.points || seat >= 4u) { return; }
  let first = seat * frame.counts.y;
  let x = points[first + i].xyz; let r = rest[i].xyz;
  var a = mat3x3f(); var q = mat3x3f();
  for (var k = lists[at.ringStart + i]; k < lists[at.ringStart + i + 1u]; k++) {
    let j = lists[at.ring + k];
    let d = points[first + j].xyz - x; let e = rest[j].xyz - r;
    let w = 1.0 / dot(e, e);
    a += mat3x3f(d * e.x, d * e.y, d * e.z) * w;
    q += mat3x3f(e * e.x, e * e.y, e * e.z) * w;
  }
  turn[seat * at.points + i] = a * inverse3(q);
}

@compute @workgroup_size(64)
fn bend(@builtin(global_invocation_id) id: vec3u) {
  let v = id.x; let seat = id.y;
  if (v >= at.skin || seat >= 4u) { return; }
  let first = seat * frame.counts.y;
  let p = place[v].xyz;
  var sum = vec3f(0); var wet = 0.0; var stretch = 0.0;
  for (var k = 0u; k < BINDS; k++) {
    let w = weights[v * BINDS + k];
    if (w <= 0.0) { continue; }
    let i = lists[at.binds + v * BINDS + k];
    let q = points[first + i];
    let f = turn[seat * at.points + i];
    sum += w * (q.xyz + f * (p - rest[i].xyz));
    wet += w * min(q.w * 1.6, 1.0);
    stretch += w * length(f[2]);
  }
  skin[seat * at.skin + v] = vec4f(sum, wet * 2.0);
  normal[seat * at.skin + v] = vec4f(0.0, 1.0, 0.0, stretch);
}

@compute @workgroup_size(64)
fn normals(@builtin(global_invocation_id) id: vec3u) {
  let v = id.x; let seat = id.y;
  if (v >= at.skin || seat >= 4u) { return; }
  let first = seat * at.skin;
  var n = vec3f(0);
  for (var k = lists[at.faceStart + v]; k < lists[at.faceStart + v + 1u]; k++) {
    let t = at.tris + lists[at.faceList + k] * 3u;
    let a = skin[first + lists[t]].xyz; let b = skin[first + lists[t + 1u]].xyz; let c = skin[first + lists[t + 2u]].xyz;
    n += cross(b - a, c - a);
  }
  normal[first + v] = vec4f(normalize(n + vec3f(0, 1e-12, 0)), normal[first + v].w);
}

@group(2) @binding(0) var opaqueMap: texture_depth_2d;
@group(2) @binding(1) var gelFront: texture_depth_2d;
@group(2) @binding(2) var compare: sampler_comparison;

/// Light that reaches each corner of the skin: from outside, and through the gel from behind.
@compute @workgroup_size(64)
fn catch_light(@builtin(global_invocation_id) id: vec3u) {
  let v = id.x; let seat = id.y;
  if (v >= at.skin || seat >= 4u) { return; }
  let i = seat * at.skin + v;
  let p = skin[i].xyz; let n = normal[i].xyz;
  let l = frame.lightProj * vec4f(p + n * 0.0008, 1.0);
  let uv = l.xy * vec2f(0.5, -0.5) + 0.5;
  var lit = 0.0;
  for (var k = 0; k < 4; k++) {
    lit += textureSampleCompareLevel(opaqueMap, compare, uv + (vec2f(f32(k & 1), f32(k >> 1)) - 0.5) * 0.0018, l.z - 0.0012) * 0.25;
  }
  let size = vec2f(textureDimensions(gelFront));
  let front = textureLoad(gelFront, vec2i(clamp(uv, vec2f(0), vec2f(0.999)) * size), 0);
  // How much gel the sun has come through. The light's box is 1.5 m deep.
  let deep = max(l.z - front, 0.0) * 1.5;
  let absorb = frame.absorb[seat].rgb; let color = frame.gel[seat].rgb;
  let facing = dot(n, frame.sun.xyz);
  let through = exp(-(absorb * 0.55 + vec3f(38.0)) * deep) * (0.55 + 0.45 * smoothstep(0.5, -0.8, facing));
  let direct = max(facing * 0.8 + 0.2, 0.0) * exp(-deep * 260.0);
  let sun = frame.sunColor.rgb * frame.sun.w * lit * panes(p);
  // Under a hand that lies flat there is hardly any room for the room's light.
  let shut = mix(1.0, 0.35 + 0.65 * smoothstep(0.0, 0.03, p.y), smoothstep(0.3, -0.6, n.y));
  let sky = ambient(n) * shut + ambient(-n) * 0.35 * exp(-absorb * 0.006);
  light[i] = vec4f(sun * (direct * 0.24 + through * 0.52) + sky * 0.60, 1.0);
}

struct Spread { here: u32, there: u32 };
@group(3) @binding(0) var<uniform> pass_: Spread;
/// One round of light creeping to the neighboring corners. Colors that the gel swallows don't get as far.
@compute @workgroup_size(64)
fn spread(@builtin(global_invocation_id) id: vec3u) {
  let v = id.x; let seat = id.y;
  if (v >= at.skin || seat >= 4u) { return; }
  let first = seat * at.skin; let half = at.skin * 4u;
  var sum = vec3f(0); var n = 0.0;
  for (var k = lists[at.faceStart + v]; k < lists[at.faceStart + v + 1u]; k++) {
    let t = at.tris + lists[at.faceList + k] * 3u;
    for (var c = 0u; c < 3u; c++) { sum += light[pass_.here * half + first + lists[t + c]].rgb; }
    n += 3.0;
  }
  let own = light[pass_.here * half + first + v].rgb;
  let far = 0.35 + 0.6 * frame.gel[seat].rgb;
  light[pass_.there * half + first + v] = vec4f(mix(own, sum / n, far), 1.0);
}
