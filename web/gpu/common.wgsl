// Shared by every pass. Meters, Y up, the table's top at y = 0.
struct Frame {
  viewProj: mat4x4f,
  lightProj: mat4x4f,     // the sun through the window
  topProj: mat4x4f,       // straight down, for the dimness around things
  eye: vec4f,             // w: seconds
  sun: vec4f,             // toward the sun; w: how strong
  sunColor: vec4f,        // w: how far off the lens is sharp
  size: vec4f,            // width, height, and one over them
  right: vec4f,           // the camera's axes, for refraction
  up: vec4f,
  look: vec4f,            // w: how many seats around the table the viewer sits
  counts: vec4u,          // points in a hand, in a body, corners of a skin, two points of the wrist, 16 bits each
  absorb: array<vec4f, 5>, // what a meter of each gel takes out of the light; w: 1 if the seat is taken
  gel: array<vec4f, 5>,    // what each gel looks like where it scatters
  grip: array<vec4f, 4>,
  bills: array<vec4f, 36>, // picture, layer, used, lit
};
@group(0) @binding(0) var<uniform> frame: Frame;

const PI = 3.14159265;
const CORD = 28u;

fn hash1(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn hash3(p: vec3f) -> vec3f {
  let q = vec3f(dot(p, vec3f(127.1, 311.7, 74.7)), dot(p, vec3f(269.5, 183.3, 246.1)), dot(p, vec3f(113.5, 271.9, 124.6)));
  return fract(sin(q) * 43758.5453);
}
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2f(1, 0)), u.x), mix(hash1(i + vec2f(0, 1)), hash1(i + vec2f(1, 1)), u.x), u.y);
}
fn fbm(p: vec2f) -> f32 {
  var s = 0.0; var a = 0.5; var q = p;
  for (var i = 0; i < 5; i++) { s += a * noise(q); q = q * 2.03 + vec2f(17.3, 9.1); a *= 0.5; }
  return s;
}

/// Turns the world so that the viewer always sits at +Z: the room is lit the same from every seat.
fn mine(v: vec3f) -> vec3f {
  let s = u32(frame.look.w);
  if (s == 0u) { return v; }
  if (s == 1u) { return vec3f(-v.z, v.y, v.x); }
  if (s == 2u) { return vec3f(-v.x, v.y, -v.z); }
  return vec3f(v.z, v.y, -v.x);
}

fn pane(d: vec3f, at: vec3f, u: vec3f, v: vec3f, half: vec2f, soft: f32) -> f32 {
  // A bright rectangle far away, seen in direction d, its edges softened by the roughness of what mirrors it.
  let n = normalize(at);
  let t = dot(d, n);
  if (t <= 0.02) { return 0.0; }
  let p = d * (length(at) / t) - at;
  let a = vec2f(abs(dot(p, u)), abs(dot(p, v)));
  let e = smoothstep(half + soft, half - soft, a);
  return e.x * e.y;
}

/// The room, as something of this roughness mirrors it.
fn room(dir: vec3f, rough: f32) -> vec3f {
  let d = mine(dir);
  let soft = 0.03 + rough * 1.5;
  let up = d.y * 0.5 + 0.5;
  var c = mix(vec3f(0.10, 0.075, 0.055), vec3f(0.42, 0.38, 0.34), smoothstep(0.15, 0.95, up));
  // The window's side of the room is brighter.
  c *= 0.75 + 0.6 * smoothstep(-0.6, 1.0, -d.z * 0.8 - d.x * 0.45);
  let sky = vec3f(4.6, 5.6, 7.2);
  let u = normalize(vec3f(0.86, 0.0, -0.5)); let v = vec3f(0.0, 1.0, 0.0);
  let w = vec3f(-1.55, 1.75, -2.65);
  let win = pane(d, w - u * 0.56, u, v, vec2f(0.47, 0.34), soft) + pane(d, w + u * 0.56, u, v, vec2f(0.47, 0.34), soft)
          + pane(d, w - u * 0.56 + v * 0.80, u, v, vec2f(0.47, 0.34), soft) + pane(d, w + u * 0.56 + v * 0.80, u, v, vec2f(0.47, 0.34), soft);
  c += sky * min(win, 1.0) / (1.0 + rough * 2.5);
  // A lamp over the table and a smaller window behind the viewer.
  c += vec3f(5.0, 3.6, 2.2) * pane(d, vec3f(0.5, 2.6, 0.7), vec3f(1, 0, 0), vec3f(0, 0, 1), vec2f(0.32), soft) / (1.0 + rough * 4.0);
  c += vec3f(1.4, 1.5, 1.7) * pane(d, vec3f(1.9, 1.3, 2.4), normalize(vec3f(0.78, 0, -0.62)), v, vec2f(0.5, 0.6), soft) / (1.0 + rough * 2.0);
  return c;
}
/// All the room's light on a surface that faces n.
fn ambient(n: vec3f) -> vec3f {
  let d = mine(n);
  let up = d.y * 0.5 + 0.5;
  let toward = max(dot(d, normalize(vec3f(-1.55, 1.7, -2.65))), 0.0);
  return mix(vec3f(0.135, 0.088, 0.055), vec3f(0.20, 0.20, 0.21), up) + vec3f(0.36, 0.45, 0.60) * toward * 0.75;
}

/// The sun comes through four panes: soft-edged patches of light with the bars' shadows between them.
fn panes(p: vec3f) -> f32 {
  let s = mine(frame.sun.xyz); let q = mine(p);
  let g = q.xz - s.xz * (q.y / s.y);
  let turn = vec2f(g.x * 0.86 + g.y * 0.50, g.y * 0.86 - g.x * 0.50) - vec2f(-0.02, 0.015);
  let soft = 0.020;
  let x = abs(abs(turn.x) - 0.262) - 0.245; let y = abs(abs(turn.y) - 0.262) - 0.245;
  return smoothstep(soft, -soft, x) * smoothstep(soft, -soft, y);
}

fn fresnel(c: f32, f0: f32) -> f32 { let m = 1.0 - clamp(c, 0.0, 1.0); let m2 = m * m; return f0 + (1.0 - f0) * m2 * m2 * m; }
fn glint(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let h = normalize(v + l);
  let a = rough * rough; let a2 = a * a;
  let nh = max(dot(n, h), 0.0); let nl = max(dot(n, l), 0.0); let nv = max(dot(n, v), 0.001);
  let d = nh * nh * (a2 - 1.0) + 1.0;
  let k = a * 0.5;
  let vis = 1.0 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k) * 4.0);
  return min(a2 / (PI * d * d) * vis * nl, 60.0);
}
