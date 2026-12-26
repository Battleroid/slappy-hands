// Where the corners of everything are. Used for the picture and for every kind of shadow.
@group(1) @binding(0) var<storage, read> points: array<vec4f>;
@group(1) @binding(1) var<storage, read> skin: array<vec4f>;
@group(1) @binding(2) var<storage, read> normal: array<vec4f>;
@group(1) @binding(3) var<storage, read> light: array<vec4f>;
@group(1) @binding(4) var<storage, read> place: array<vec4f>;

struct Spot { at: vec3f, n: vec3f, uv: vec2f, more: vec4f };

fn catmull(a: vec3f, b: vec3f, c: vec3f, d: vec3f, t: f32) -> vec3f {
  return 0.5 * (2.0 * b + (c - a) * t + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t + (3.0 * b - a - 3.0 * c + d) * t * t * t);
}
fn slope(a: vec3f, b: vec3f, c: vec3f, d: vec3f, t: f32) -> vec3f {
  return 0.5 * ((c - a) + 2.0 * (2.0 * a - 5.0 * b + 4.0 * c - d) * t + 3.0 * (3.0 * b - a - 3.0 * c + d) * t * t);
}

const RINGS = 4u;      // between two points of the cord
const SIDES = 12u;
const CORD_QUADS = 28u * 4u * 12u;

/// The end of the cord, inside the wrist.
fn cord_at(seat: u32, i: i32) -> vec3f {
  let body = seat * frame.counts.y + frame.counts.x;
  let k = clamp(i, 0, 28);
  if (k < 28) { return points[body + u32(k)].xyz; }
  let first = seat * frame.counts.y;
  return (points[first + (frame.counts.w & 0xffffu)].xyz + points[first + (frame.counts.w >> 16u)].xyz) * 0.5;
}

struct Line { at: vec3f, along: vec3f, r: f32, q: f32, stretch: f32 };
/// The middle of the cord at one of its rings, and how thick it is there.
fn cord_line(seat: u32, ring: u32) -> Line {
  let i = i32(min(ring / RINGS, 27u)); let t = f32(ring - u32(i) * RINGS) / f32(RINGS);
  let a = cord_at(seat, i - 1); let b = cord_at(seat, i); let c = cord_at(seat, i + 1); let d = cord_at(seat, i + 2);
  let q = (f32(i) + t) / 28.0;
  // Stretch changes slowly along the cord, whatever two neighboring points do.
  let stretch = (length(b - a) + length(c - b) + length(d - c)) / (3.0 * 0.36 / 28.0);
  // Thinner where it is drawn out. It widens into the wrist and closes inside it.
  let r = (0.0031 / sqrt(clamp(stretch, 0.8, 5.0)) + 0.0020 * smoothstep(0.90, 0.99, q) + 0.0014 * smoothstep(0.05, 0.0, q)) * sqrt(clamp((1.0 - q) * 40.0, 0.0, 1.0));
  return Line(catmull(a, b, c, d, t), normalize(slope(a, b, c, d, t) + vec3f(1e-7, 0, 0)), r, q, stretch);
}
/// A tube around the cord. `more`: x is meters along it at rest, y how far it is stretched, z its radius.
fn cord_spot(seat: u32, vertex: u32) -> Spot {
  let quad = vertex / 6u;
  let corner = array(vec2u(0, 0), vec2u(1, 0), vec2u(1, 1), vec2u(0, 0), vec2u(1, 1), vec2u(0, 1))[vertex % 6u];
  let side = f32(quad % SIDES + corner.y) / f32(SIDES);
  let c = cord_line(seat, quad / SIDES + corner.x);
  let u = normalize(cross(c.along, vec3f(0.13, 0.97, 0.21)) + vec3f(1e-6, 0, 0)); let w = cross(u, c.along);
  let n = u * cos(side * 2.0 * PI) + w * sin(side * 2.0 * PI);
  return Spot(c.at + n * c.r, n, vec2f(c.q, side), vec4f(c.q * 0.36, c.stretch, c.r, 0.0));
}

const FOLDS = vec2u(48u, 20u);
fn paper(first: u32, x: i32, y: i32) -> vec3f { return points[first + u32(clamp(y, 0, 5)) * 13u + u32(clamp(x, 0, 12))].xyz; }
/// A smooth sheet through the points of a bill.
fn bill_spot(bill: u32, vertex: u32) -> Spot {
  let quad = vertex / 6u;
  let corner = array(vec2u(0, 0), vec2u(1, 0), vec2u(1, 1), vec2u(0, 0), vec2u(1, 1), vec2u(0, 1))[vertex % 6u];
  let uv = vec2f(vec2u(quad % FOLDS.x, quad / FOLDS.x) + corner) / vec2f(FOLDS);
  let first = frame.counts.y * 4u + bill * 78u;
  let g = uv * vec2f(12.0, 5.0);
  let i = vec2i(min(floor(g), vec2f(11.0, 4.0))); let t = g - vec2f(i);
  var row: array<vec3f, 4>; var run: array<vec3f, 4>;
  for (var k = 0; k < 4; k++) {
    let y = i.y + k - 1;
    let a = paper(first, i.x - 1, y); let b = paper(first, i.x, y); let c = paper(first, i.x + 1, y); let d = paper(first, i.x + 2, y);
    row[k] = catmull(a, b, c, d, t.x); run[k] = slope(a, b, c, d, t.x);
  }
  let at = catmull(row[0], row[1], row[2], row[3], t.y);
  let du = catmull(run[0], run[1], run[2], run[3], t.y);
  let dv = slope(row[0], row[1], row[2], row[3], t.y);
  return Spot(at, normalize(cross(dv, du) + vec3f(0, 1e-9, 0)), uv, vec4f(0.0));
}

const GRIP = vec2u(24u, 30u);
/// The black handle, turned on a lathe and pressed a little flat, with the cord coming out of its nose.
fn grip_spot(seat: u32, vertex: u32) -> Spot {
  let quad = vertex / 6u;
  let corner = array(vec2u(0, 0), vec2u(1, 0), vec2u(1, 1), vec2u(0, 0), vec2u(1, 1), vec2u(0, 1))[vertex % 6u];
  let c = vec2u(quad % GRIP.x, quad / GRIP.x) + corner;
  let t = f32(c.y) / f32(GRIP.y); let angle = f32(c.x) / f32(GRIP.x) * 2.0 * PI;
  let nose = points[seat * frame.counts.y + frame.counts.x].xyz;
  let next = points[seat * frame.counts.y + frame.counts.x + 2u].xyz;
  var home = vec3f(0, 0, 1);
  if (seat == 1u) { home = vec3f(1, 0, 0); } else if (seat == 2u) { home = vec3f(0, 0, -1); } else if (seat == 3u) { home = vec3f(-1, 0, 0); }
  let pull = normalize(nose - next + home * 0.004);
  let axis = normalize(home * 0.85 + vec3f(0, 0.42, 0) + pull * 0.35);
  let u = normalize(cross(vec3f(0, 1, 0), axis)); let w = cross(axis, u);
  let r = grip_radius(t); let e = 0.004;
  let s = (grip_radius(min(t + e, 1.0)) - grip_radius(max(t - e, 0.0))) / (2.0 * e * 0.098);
  let round = u * cos(angle) * 1.0 + w * sin(angle) * 0.78;
  let n = normalize(u * cos(angle) + w * sin(angle) / 0.78 - axis * s);
  return Spot(nose + axis * (t * 0.098 - 0.004) + round * r, n, vec2f(t, angle), vec4f(0.0));
}
fn grip_radius(t: f32) -> f32 {
  let ends = sqrt(max(1.0 - pow(abs(t * 2.0 - 1.0), 14.0), 0.0));
  let neck = mix(0.0098, 0.0158, smoothstep(0.0, 0.30, t));
  // Waves for the fingers.
  return (neck + 0.0016 * sin((t - 0.2) * 25.0) * smoothstep(0.2, 0.35, t) * smoothstep(1.0, 0.85, t)) * max(ends, 0.02);
}
