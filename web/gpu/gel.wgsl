// The gel itself: hands and cords.
@group(2) @binding(0) var behind: texture_2d<f32>;    // the picture without gel, with blurred smaller copies
@group(2) @binding(1) var deep: texture_2d<f32>;      // how much of each color the gel swallows on the way to the eye
@group(2) @binding(2) var smooth_: sampler;
@group(2) @binding(3) var sunMap: texture_depth_2d;
@group(2) @binding(4) var compare: sampler_comparison;

struct Out {
  @builtin(position) at: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) rest: vec3f,
  @location(3) light: vec3f, @location(4) more: vec2f, @location(5) @interpolate(flat) seat: u32,
};
@vertex fn hand_corner(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out {
  let i = seat * frame.counts.z + v;
  let p = skin[i]; let n = normal[i];
  return Out(frame.viewProj * vec4f(p.xyz, 1.0), p.xyz, n.xyz, place[v].xyz, light[i].rgb, vec2f(p.w, n.w), seat);
}
@vertex fn cord_corner(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out {
  let s = cord_spot(seat, v);
  let absorb = frame.absorb[seat].rgb;
  let l = frame.lightProj * vec4f(s.at + s.n * 0.001, 1.0);
  let lit = textureSampleCompareLevel(sunMap, compare, l.xy * vec2f(0.5, -0.5) + 0.5, l.z - 0.0012);
  let facing = dot(s.n, frame.sun.xyz);
  let inside = exp(-(absorb * 0.5 + 30.0) * s.more.z * 1.2);
  let sun = frame.sunColor.rgb * frame.sun.w * lit * panes(s.at) * (max(facing * 0.6 + 0.4, 0.0) * 0.24 + inside * 0.36);
  let around = s.more.x + s.uv.y * 0.02;
  return Out(frame.viewProj * vec4f(s.at, 1.0), s.at, s.n, vec3f(around, s.n.y * 0.003, 0.7 + s.uv.y * 0.02), sun + ambient(s.n) * 0.55, vec2f(0.0, s.more.y), seat);
}

/// For adding up the gel along each line of sight.
@fragment fn depth(i: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let far = distance(i.p, frame.eye.xyz) * select(1.0, -1.0, front);
  return vec4f(frame.absorb[i.seat].rgb * far, far);
}

/// Flakes of glitter inside: a few layers of cells, each with a tiny mirror that points its own way.
fn glitter(rest: vec3f, v: vec3f, n: vec3f, thick: f32) -> vec3f {
  var sum = vec3f(0);
  let half = normalize(frame.sun.xyz + v);
  for (var k = 0; k < 3; k++) {
    let q = (rest - vec3f(v.x, 0.4, v.z) * f32(k) * 0.0016) * vec3f(420.0, 300.0, 420.0) + f32(k) * 17.0;
    let cell = floor(q); let h = hash3(cell);
    if (h.x > 0.115) { continue; }
    let o = fract(q) - 0.5 - (hash3(cell + 5.0) - 0.5) * 0.5;
    let size = 0.13 + 0.10 * h.y;
    let on = smoothstep(size, size * 0.55, length(o.xz));
    let tilt = normalize(hash3(cell + 11.0) - 0.5 + n * 0.55);
    let flash = pow(max(dot(tilt, half), 0.0), 24.0) * 9.0 + pow(max(dot(tilt, normalize(v + vec3f(-0.4, 0.8, -0.6))), 0.0), 12.0) * 1.6 + 0.10;
    let hue = 0.75 + 0.5 * cos(6.283 * (h.z + vec3f(0.0, 0.33, 0.67)));
    sum += on * flash * hue * exp(-f32(k) * 0.35);
  }
  return sum * smoothstep(0.001, 0.004, thick);
}

@fragment fn gel(i: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let v = normalize(frame.eye.xyz - i.p);
  var n = normalize(i.n);
  if (dot(n, v) < 0.02) { n = normalize(n + v * (0.02 - dot(n, v))); }
  // Molded gel is never quite even.
  let q = i.rest * 260.0;
  n = normalize(n + (vec3f(noise(q.xz), noise(q.zx + 31.0), noise(q.xz + 77.0)) - 0.5) * 0.045);
  let uv = i.at.xy * frame.size.zw;
  let sum = textureSampleLevel(deep, smooth_, uv, 0.0);
  let thick = clamp(sum.a, 0.0, 0.05);
  // Where it lies wet on something there is no air between, so what is below shows clear and dark; elsewhere the
  // underside mirrors light back up and what is below looks pale and blurred.
  let blot = fbm(i.rest.xz * 170.0 + f32(i.seat) * 7.0) * 0.55 + noise(i.rest.xz * 900.0) * 0.12;
  let wet = smoothstep(0.30, 0.62, i.more.x - blot + 0.10);
  let rim = smoothstep(0.10, 0.0, abs(i.more.x - blot - 0.37)) * smoothstep(0.02, 0.2, i.more.x);
  let bent = vec2f(dot(n, frame.right.xyz), -dot(n, frame.up.xyz));
  let shift = bent * vec2f(frame.size.y / frame.size.x, 1.0) * -(0.010 + thick * 3.2);
  let blur = mix(1.9, 0.4, wet) + thick * 40.0;
  let seen = textureSampleLevel(behind, smooth_, clamp(uv + shift, vec2f(0.002), vec2f(0.998)), blur).rgb;
  let tau = max(sum.rgb, frame.absorb[i.seat].rgb * thick * 0.5);
  // Drawn out, gel turns paler and clearer.
  let drawn = smoothstep(1.2, 3.0, i.more.y);
  let clear = exp(-tau * mix(0.62, 0.35, drawn) * mix(1.0, 1.7, wet));
  let color = frame.gel[i.seat].rgb;
  let milky = (1.0 - exp(-thick * mix(85.0, 50.0, wet))) * mix(0.72, 0.5, drawn);
  let under = seen * clear * mix(0.86, 1.05, wet) ;
  let body = i.light * (color * 0.98 + pow(color, vec3f(0.6)) * 0.02);
  var c = mix(under, body, clamp(milky * mix(0.86, 0.60, wet) + rim * 0.05, 0.0, 1.0));
  // Light that comes in at the rim runs along inside and out again.
  let edge = pow(1.0 - max(dot(n, v), 0.0), 2.2);
  c += i.light * pow(color, vec3f(0.7)) * edge * 0.55;
  c += glitter(i.rest, v, n, thick) * mix(vec3f(1.0), color, 0.35) * (0.10 + 0.5 * i.light) * 0.85;
  // A wet-looking skin.
  let l = frame.lightProj * vec4f(i.p + n * 0.001, 1.0);
  let lit = textureSampleCompareLevel(sunMap, compare, l.xy * vec2f(0.5, -0.5) + 0.5, l.z - 0.0012);
  let shine = lit * panes(i.p);
  let f = fresnel(dot(n, v), 0.045);
  let r = reflect(-v, n);
  c = c * (1.0 - f) + room(vec3f(r.x, abs(r.y), r.z), 0.10) * f * 1.15;
  c += frame.sunColor.rgb * frame.sun.w * shine * (glint(n, v, frame.sun.xyz, 0.16) * 0.05 + glint(n, v, frame.sun.xyz, 0.42) * 0.02);
  return vec4f(c, 1.0);
}
