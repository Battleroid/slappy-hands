// The table, the bills, the handles and the room: everything that isn't gel.
@group(2) @binding(0) var sunMap: texture_depth_2d;
@group(2) @binding(1) var gelMap: texture_2d<f32>;
@group(2) @binding(2) var topMap: texture_depth_2d;
@group(2) @binding(3) var compare: sampler_comparison;
@group(2) @binding(4) var smooth_: sampler;
@group(2) @binding(5) var wood: texture_2d<f32>;
@group(2) @binding(6) var art: texture_2d_array<f32>;
@group(2) @binding(7) var caustics: texture_2d<f32>;

struct Out {
  @builtin(position) at: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
  @location(3) @interpolate(flat) which: u32,
};
fn show(s: Spot, which: u32) -> Out { return Out(frame.viewProj * vec4f(s.at, 1.0), s.at, s.n, s.uv, which); }

const DISC = array(vec2f(-0.94, -0.40), vec2f(0.95, -0.77), vec2f(-0.09, -0.93), vec2f(0.34, 0.29), vec2f(-0.92, 0.46), vec2f(-0.82, -0.88), vec2f(-0.38, 0.28), vec2f(0.97, 0.76), vec2f(0.44, -0.97), vec2f(0.54, -0.47), vec2f(-0.26, -0.42), vec2f(0.79, 0.19), vec2f(-0.24, 0.997), vec2f(-0.81, 0.91), vec2f(0.20, 0.79), vec2f(0.14, -0.14));

/// The sun at a place: blocked by paper and handles, colored by gel. Softer the farther away what blocks it is.
fn sunlight(p: vec3f, n: vec3f, pixel: vec2f) -> vec3f {
  let l = frame.lightProj * vec4f(p + n * 0.0006, 1.0);
  let uv = l.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec3f(1.0); }
  let turn = hash1(pixel) * 6.283; let r = mat2x2f(cos(turn), sin(turn), -sin(turn), cos(turn));
  // First how far off it is, then how wide to look.
  let size = vec2f(textureDimensions(sunMap));
  var gap = 0.0; var hits = 0.0;
  for (var i = 0; i < 8; i++) {
    let z = textureLoad(sunMap, vec2i(clamp(uv + r * DISC[i] * 0.012, vec2f(0), vec2f(0.999)) * size), 0);
    if (z < l.z - 0.0008) { gap += l.z - z; hits += 1.0; }
  }
  let wide = clamp(gap / max(hits, 1.0) * 0.045, 0.0006, 0.012);
  var lit = 0.0;
  for (var i = 0; i < 16; i++) {
    let o = r * DISC[i];
    lit += textureSampleCompareLevel(sunMap, compare, uv + o * wide, l.z - 0.0007);
  }
  // Where gel is in the way, light arrives only as the gel has bent it, and a little that it has scattered.
  var open = 0.0; var glow = vec3f(0);
  for (var i = 0; i < 12; i++) {
    let near = textureSampleLevel(gelMap, smooth_, uv + r * DISC[i] * 0.0007, 0.0);
    open += smoothstep(0.0009, 0.0002, near.a);
    let wide_ = textureSampleLevel(gelMap, smooth_, uv + r * DISC[i] * 0.010, 0.0);
    glow += exp(-max(wide_.rgb, vec3f(0)) * 0.6) * smoothstep(0.0, 0.004, wide_.a);
  }
  let g = p - frame.sun.xyz * (p.y / frame.sun.y);
  let at = g.xz / 1.04 + 0.5;
  var bent = vec3f(0);
  for (var i = 0; i < 12; i++) { bent += textureSampleLevel(caustics, smooth_, at + r * DISC[i] * 0.0009, 0.0).rgb; }
  return (vec3f(open / 12.0) + bent / 12.0 + glow / 12.0 * 0.26) * lit / 16.0 * panes(p);
}

/// How open the sky is over a place, from the heights around it.
fn openness(p: vec3f, pixel: vec2f) -> f32 {
  let uv = (frame.topProj * vec4f(p, 1.0)).xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 1.0; }
  let size = vec2f(textureDimensions(topMap));
  let turn = hash1(pixel + 7.7) * 6.283; let r = mat2x2f(cos(turn), sin(turn), -sin(turn), cos(turn));
  var shut = 0.0;
  for (var i = 0; i < 16; i++) {
    let far = 0.004 + 0.045 * f32(i) / 16.0;
    let o = r * normalize(DISC[i]) * far;
    let z = textureLoad(topMap, vec2i(clamp(uv + o / 1.4, vec2f(0), vec2f(0.999)) * size), 0);
    let up = 0.6 - z * 0.7 - p.y - 0.0012;
    shut += clamp(up / far, 0.0, 1.0) * (1.0 - smoothstep(0.03, 0.14, up));
  }
  return 1.0 - shut / 16.0 * 0.85;
}

// ---------- the room ----------
struct Sky { @builtin(position) at: vec4f, @location(0) ray: vec2f };
@vertex fn sky_corner(@builtin(vertex_index) v: u32) -> Sky {
  let p = vec2f(f32(v & 1u), f32(v >> 1u)) * 4.0 - 1.0;
  return Sky(vec4f(p, 1.0, 1.0), p);
}
@fragment fn sky(i: Sky) -> @location(0) vec4f {
  let d = normalize(frame.look.xyz + frame.right.xyz * i.ray.x * frame.right.w + frame.up.xyz * i.ray.y * frame.up.w);
  var c = room(d, 0.35) * 0.4;
  if (d.y < 0.0) {
    // A plank floor far below, out of focus.
    let t = (-0.74 - frame.eye.y) / d.y;
    let q = mine(frame.eye.xyz + d * t).xz;
    let plank = floor(q.x / 0.14);
    let tone = 0.88 + 0.22 * hash1(vec2f(plank, floor(q.y / 1.1 + hash1(vec2f(plank, 3.0)))));
    let seam = smoothstep(0.0, 0.34, abs(fract(q.x / 0.14) - 0.5) * 2.0 * -1.0 + 1.0);
    var wood_ = vec3f(0.105, 0.056, 0.030) * tone * (0.82 + 0.18 * seam);
    // A round rug under the table, and the table's own shade.
    let far = length(q);
    let rug = smoothstep(1.02, 1.0, far);
    let ring = 0.5 + 0.5 * smoothstep(0.35, 0.65, abs(fract(far * 7.0) - 0.5) * 2.0);
    wood_ = mix(wood_, mix(vec3f(0.095, 0.022, 0.020), vec3f(0.12, 0.085, 0.05), ring * 0.7) * (0.8 + 0.4 * noise(q * 160.0)), rug);
    let square = max(abs(q.x - 0.10), abs(q.y - 0.15));
    let shade = mix(0.16, 1.0, smoothstep(0.30, 0.95, square));
    let beam = panes(vec3f(q.x * 0.42 + 0.33, 0.0, q.y * 0.42 + 0.1)) * smoothstep(0.6, 0.9, square) * 2.2;
    c = wood_ * (ambient(vec3f(0, 1, 0)) * 2.0 * shade + frame.sunColor.rgb * frame.sun.w * 0.30 * beam);
  }
  return vec4f(c, 1.0);
}

// ---------- the table ----------
const HALF = 0.42;
@vertex fn table_corner(@builtin(vertex_index) v: u32) -> Out {
  // A top with rounded rims: 24 strips around, from the middle out, over the rim and down.
  let quad = v / 6u; let corner = array(vec2u(0, 0), vec2u(1, 0), vec2u(1, 1), vec2u(0, 0), vec2u(1, 1), vec2u(0, 1))[v % 6u];
  let step = quad % 128u + corner.x; let ring = quad / 128u + corner.y;
  let a = f32(step) / 128.0 * 2.0 * PI + PI / 128.0;
  let d = vec2f(cos(a), sin(a));
  // A square with round corners: a small circle pushed out to a square.
  let r = 0.022; let inner = HALF - r;
  let q = clamp(d * 3.0, vec2f(-1.0), vec2f(1.0)) * inner;
  let out = normalize(select(vec2f(0), d, abs(d * 3.0) >= vec2f(1.0)) + d * 1e-4);
  let o = select(normalize(vec2f(select(0.0, sign(d.x), abs(d.x) >= abs(d.y)), select(0.0, sign(d.y), abs(d.y) > abs(d.x)))), normalize(d), all(abs(d * 3.0) >= vec2f(1.0)));
  let rim = q + o * r;
  var p = vec3f(0); var n = vec3f(0, 1, 0);
  if (ring == 0u) { p = vec3f(0); }
  else if (ring <= 6u) {
    let t = f32(ring - 1u) / 5.0 * PI * 0.5;
    let e = 0.006;
    p = vec3f(rim.x - o.x * e * (1.0 - sin(t)), -e * (1.0 - cos(t)), rim.y - o.y * e * (1.0 - sin(t)));
    n = normalize(vec3f(o.x * sin(t), cos(t), o.y * sin(t)));
  } else { p = vec3f(rim.x, -0.034, rim.y); n = vec3f(o.x, 0, o.y); }
  return Out(frame.viewProj * vec4f(p, 1.0), p, n, p.xz, 0u);
}

fn box2(p: vec2f, half: vec2f, r: f32) -> f32 { let q = abs(p) - half + r; return length(max(q, vec2f(0))) + min(max(q.x, q.y), 0.0) - r; }
fn seated(s: u32, p: vec2f) -> vec2f {
  if (s == 0u) { return p; }
  if (s == 1u) { return vec2f(-p.y, p.x); }
  if (s == 2u) { return -p; }
  return vec2f(p.y, -p.x);
}

@fragment fn table(i: Out) -> @location(0) vec4f {
  let v = normalize(frame.eye.xyz - i.p);
  var n = normalize(i.n);
  let uv = i.p.xz / 0.9 + 0.5;
  let w = textureSample(wood, smooth_, uv);
  var albedo = w.rgb * w.rgb; var rough = 0.17 + 0.22 * w.a; var f0 = 0.04; var gloss = 1.0;
  // Hairlines and wear in the lacquer.
  n = normalize(n + vec3f(w.a - 0.5, 0.0, fbm(i.p.xz * 90.0) - 0.47) * 0.030 * n.y);
  if (n.y > 0.7) {
    // A felt mat in front of every seat: a pile on it counts.
    for (var s = 0u; s < 4u; s++) {
      let q = seated(s, i.p.xz) - vec2f(0.0, 0.326);
      let d = box2(q, vec2f(0.214, 0.084), 0.02);
      if (d > 0.012) { continue; }
      let taken = frame.absorb[s].w;
      let fuzz = fbm(q * 420.0); let weave = noise(q * 1500.0);
      let on = smoothstep(0.0006, -0.0006, d + (weave - 0.5) * 0.0010);
      var felt = mix(vec3f(0.030), frame.gel[s].rgb * 0.050 + vec3f(0.017, 0.016, 0.018), taken) * (0.62 + 0.62 * fuzz) * (0.8 + 0.4 * weave);
      let stitch = smoothstep(0.0011, 0.0005, abs(d + 0.007)) * smoothstep(0.35, 0.45, abs(fract((atan2(q.y, q.x) * 0.12 + q.x + q.y * 0.6) * 90.0) - 0.5) * 2.0);
      felt = mix(felt, frame.gel[s].rgb * 0.8 + 0.05, stitch * 0.9 * taken);
      albedo = mix(albedo * (1.0 - 0.45 * smoothstep(0.010, 0.0, d) * (1.0 - on)), felt, on);
      rough = mix(rough, 0.95, on); gloss = mix(gloss, 0.12, on);
      n = normalize(mix(n, vec3f((fuzz - 0.5) * 0.5, 1.0, (weave - 0.5) * 0.5), on));
    }
  }
  let open = openness(i.p, i.at.xy);
  let sun = frame.sunColor.rgb * frame.sun.w * sunlight(i.p, i.n, i.at.xy);
  let nl = max(dot(n, frame.sun.xyz), 0.0);
  let f = fresnel(dot(n, v), f0) * gloss;
  var c = albedo * (ambient(n) * open + sun * nl / PI * 2.4) * (1.0 - f);
  c += room(reflect(-v, n), rough) * f * mix(open, 1.0, 0.2);
  c += sun * glint(n, v, frame.sun.xyz, max(rough, 0.2)) * f0 * gloss * 0.8;
  return vec4f(c, 1.0);
}

// ---------- the money ----------
@vertex fn bill_corner(@builtin(vertex_index) v: u32, @builtin(instance_index) bill: u32) -> Out {
  if (frame.bills[bill].z < 0.5) { return Out(vec4f(0, 0, -9, 1), vec3f(0), vec3f(0), vec2f(0), 0u); }
  return show(bill_spot(bill, v), bill);
}
@fragment fn bill(i: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let v = normalize(frame.eye.xyz - i.p);
  var n = normalize(i.n);
  if (dot(n, v) < 0.0) { n = -n; }
  let top = dot(normalize(i.n), v) >= 0.0;
  var uv = i.uv;
  if (!top) { uv.x = 1.0 - uv.x; }
  let kind = i32(frame.bills[i.which].x);
  let ink = textureSample(art, smooth_, uv, kind * 2 + select(1, 0, top)).rgb;
  // Fibers, and soft wrinkles of long use.
  let q = i.uv * vec2f(156.0, 66.0) + f32(i.which) * 31.0;
  let fiber = fbm(q * vec2f(2.2, 5.0));
  let wrinkle = vec2f(fbm(q * 0.13) - fbm(q * 0.13 + vec2f(0.35, 0.0)), fbm(q * 0.13 + 9.0) - fbm(q * 0.13 + vec2f(9.0, 9.35)));
  n = normalize(n + (vec3f(wrinkle.x, 0.0, wrinkle.y) * 0.9) + (fiber - 0.5) * 0.05);
  let albedo = ink * (0.90 + 0.16 * fiber);
  let open = openness(i.p, i.at.xy);
  let sun = frame.sunColor.rgb * frame.sun.w * sunlight(i.p, n, i.at.xy);
  let nl = dot(n, frame.sun.xyz);
  // Paper lets some light through from behind.
  let lit = max(nl, 0.0) + max(-nl, 0.0) * 0.35;
  var c = albedo * (ambient(n) * open + ambient(-n) * 0.15 + sun * lit / PI * 2.4);
  c += room(reflect(-v, n), 0.8) * fresnel(dot(n, v), 0.035) * 0.35 * open;
  return vec4f(c, 1.0);
}

// ---------- the handles ----------
@vertex fn grip_corner(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out { return show(grip_spot(seat, v), seat); }
@fragment fn grip(i: Out) -> @location(0) vec4f {
  let v = normalize(frame.eye.xyz - i.p);
  var n = normalize(i.n);
  // Molded plastic with fine ribs and a band of the player's color at the end.
  let rib = sin(i.uv.x * 210.0) * smoothstep(0.28, 0.34, i.uv.x) * smoothstep(0.86, 0.80, i.uv.x);
  n = normalize(n + vec3f(0.0, rib * 0.10, 0.0));
  let band = smoothstep(0.90, 0.905, i.uv.x) * smoothstep(0.965, 0.96, i.uv.x);
  let albedo = mix(vec3f(0.013, 0.013, 0.015), frame.gel[i.which].rgb * 0.7, band);
  let sun = frame.sunColor.rgb * frame.sun.w * sunlight(i.p, n, i.at.xy);
  let nl = max(dot(n, frame.sun.xyz), 0.0);
  let f = fresnel(dot(n, v), 0.045);
  var c = albedo * (ambient(n) + sun * nl / PI * 2.4) * (1.0 - f);
  c += room(reflect(-v, n), 0.32) * f + sun * glint(n, v, frame.sun.xyz, 0.34) * 0.045;
  return vec4f(c, 1.0);
}
