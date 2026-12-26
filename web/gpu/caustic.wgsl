// Sunlight bent by the gel. Every corner of a hand's sunny side is the start of a ray: it bends on its way in, crosses
// the gel, bends again on its way out and lands on the table. Where the net of landings is drawn together the light
// is brighter by as much as the net has shrunk, and it has the color that the gel has let through.
@group(2) @binding(0) var back: texture_2d<f32>;    // the far side of the gel, seen from the sun: its normal and depth

const INTO = 1.0 / 1.43;
struct Out { @builtin(position) at: vec4f, @location(0) start: vec3f, @location(1) end: vec3f, @location(2) light: vec3f };

/// The table's plane, 1.04 m wide, as a picture.
fn lay(p: vec3f, d: vec3f, start: vec3f, light: vec3f) -> Out {
  if (d.y > -0.12 || p.y < -0.004) { return Out(vec4f(0, 0, -9, 1), start, p, vec3f(0)); }
  let end = p + d * (max(p.y, 0.0) / -d.y);
  return Out(vec4f(end.x / 0.52, -end.z / 0.52, 0.5, 1.0), start, end, light);
}

@vertex fn hand_rays(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out {
  let i = seat * frame.counts.z + v;
  let p = skin[i].xyz; let n = normal[i].xyz; let s = frame.sun.xyz;
  let facing = dot(n, s);
  let q = place[v].xyz * 340.0;
  // The molded skin's small unevenness is what draws the finest lines.
  let m = normalize(n + (vec3f(noise(q.xz), noise(q.zx + 31.0), noise(q.xz + 77.0)) - 0.5) * 0.075);
  let d1 = refract(-s, m, INTO);
  var far = 0.0; var out = vec3f(0, 1, 0);
  let size = vec2f(textureDimensions(back));
  var to = p - s * 0.001;
  for (var k = 0; k < 3; k++) {
    let l = frame.lightProj * vec4f(to, 1.0);
    let uv = clamp(l.xy * vec2f(0.5, -0.5) + 0.5, vec2f(0), vec2f(0.999));
    let b = textureLoad(back, vec2i(uv * size), 0);
    if (dot(b.xyz, b.xyz) < 0.2) { break; }
    let l0 = frame.lightProj * vec4f(p, 1.0);
    far = clamp((b.w - l0.z) * 1.5 / max(dot(d1, -s), 0.3), 0.0, 0.03);
    out = normalize(b.xyz); to = p + d1 * far;
  }
  var d2 = refract(d1, -out, 1.43);
  var pass_ = 1.0;
  if (dot(d2, d2) < 0.5) { d2 = d1; pass_ = 0.0; }
  let shine = 1.0 - fresnel(facing, 0.032);
  let light = exp(-(frame.absorb[seat].rgb * 0.75 + vec3f(24.0)) * far) * shine * shine * pass_ * smoothstep(0.02, 0.10, facing);
  return lay(to, d2, p, light);
}

const FINE = 40u;
/// The cord is a rod, and a rod in the sun draws a bright line.
@vertex fn cord_rays(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out {
  let quad = v / 6u; let corner = array(vec2u(0, 0), vec2u(1, 0), vec2u(1, 1), vec2u(0, 0), vec2u(1, 1), vec2u(0, 1))[v % 6u];
  let ring = quad / FINE + corner.x; let side = f32(quad % FINE + corner.y) / f32(FINE);
  let c = cord_line(seat, ring);
  let s = frame.sun.xyz;
  // Only the sunny half, from rim to rim.
  let u = normalize(s - c.along * dot(s, c.along)); let w = cross(u, c.along);
  let a = asin(clamp(side * 2.0 - 1.0, -0.985, 0.985));
  let n = u * cos(a) + w * sin(a);
  let p = c.at + n * c.r;
  let d1 = refract(-s, n, INTO);
  let across = d1 - c.along * dot(d1, c.along);
  let far = -2.0 * dot(across, n) * c.r / max(dot(across, across), 0.05);
  let to = p + d1 * far;
  let e = to - c.at; let out = normalize(e - c.along * dot(e, c.along));
  let d2 = refract(d1, -out, 1.43);
  let shine = 1.0 - fresnel(dot(n, s), 0.032);
  return lay(to, d2, p, exp(-(frame.absorb[seat].rgb * 0.75 + vec3f(24.0)) * far) * shine * shine * step(0.5, dot(d2, d2)));
}

@fragment fn land(i: Out) -> @location(0) vec4f {
  // How much the net has shrunk: the area of a pixel before and after, both as the sun sees them.
  let before = abs(dot(cross(dpdx(i.start), dpdy(i.start)), frame.sun.xyz));
  let after = abs(dot(cross(dpdx(i.end), dpdy(i.end)), frame.sun.xyz));
  return vec4f(i.light * min(before / max(after, 1e-12), 14.0), 1.0);
}

struct Far { @builtin(position) at: vec4f, @location(0) n: vec3f };
@vertex fn hand_back(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Far {
  let i = seat * frame.counts.z + v;
  return Far(frame.lightProj * vec4f(skin[i].xyz, 1.0), normal[i].xyz);
}
@fragment fn keep_back(i: Far) -> @location(0) vec4f { return vec4f(normalize(i.n), i.at.z); }
