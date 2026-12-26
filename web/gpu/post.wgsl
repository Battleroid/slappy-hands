// Smaller copies, glow, and from light to screen. Each pass covers the screen with one triangle.
@group(1) @binding(0) var from_: texture_2d<f32>;
@group(1) @binding(1) var smooth_: sampler;
@group(1) @binding(2) var glow: texture_2d<f32>;

struct Out { @builtin(position) at: vec4f, @location(0) uv: vec2f };
@vertex fn corner(@builtin(vertex_index) v: u32) -> Out {
  let p = vec2f(f32(v & 1u), f32(v >> 1u)) * 4.0 - 1.0;
  return Out(vec4f(p, 0.0, 1.0), p * vec2f(0.5, -0.5) + 0.5);
}
/// Half the size, evenly blurred.
@fragment fn smaller(i: Out) -> @location(0) vec4f {
  let d = 1.0 / vec2f(textureDimensions(from_));
  var c = textureSampleLevel(from_, smooth_, i.uv, 0.0) * 0.25;
  for (var k = 0; k < 4; k++) {
    let o = vec2f(f32(k & 1), f32(k >> 1)) * 2.0 - 1.0;
    c += textureSampleLevel(from_, smooth_, i.uv + o * d, 0.0) * 0.1875;
  }
  return c;
}
/// The bright parts only.
@fragment fn bright(i: Out) -> @location(0) vec4f {
  let c = min(textureSampleLevel(from_, smooth_, i.uv, 0.0).rgb, vec3f(24.0));
  let l = max(c.r, max(c.g, c.b));
  return vec4f(c * max(l - 1.4, 0.0) / max(l, 0.001), 1.0);
}
@fragment fn larger(i: Out) -> @location(0) vec4f {
  let d = 1.0 / vec2f(textureDimensions(from_));
  var c = vec4f(0);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    c += textureSampleLevel(from_, smooth_, i.uv + vec2f(f32(x), f32(y)) * d, 0.0) * f32((2 - abs(x)) * (2 - abs(y))) / 16.0;
  } }
  return c * 0.72;
}

fn agx(color: vec3f) -> vec3f {
  let to = mat3x3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  var v = to * max(color, vec3f(1e-10));
  v = clamp((log2(v) + 12.47393) / (4.026069 + 12.47393), vec3f(0), vec3f(1));
  let a = v * v; let b = a * a;
  v = 15.5 * b * a - 40.14 * b * v + 31.96 * b - 6.868 * a * v + 0.4298 * a + 0.1191 * v - 0.00232;
  // A little more punch than plain AgX: these are toys.
  let l = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = pow(max(v, vec3f(0)), vec3f(1.28));
  v = l + (v - l) * 1.42;
  let back = mat3x3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  return clamp(back * v, vec3f(0), vec3f(1));
}
// How far away each thing is, for the lens.
@group(2) @binding(0) var depths: texture_depth_multisampled_2d;
fn away(uv: vec2f) -> f32 {
  let z = textureLoad(depths, vec2i(clamp(uv, vec2f(0), vec2f(0.9999)) * vec2f(textureDimensions(depths))), 0);
  return 0.05 * 12.0 / (12.0 - z * (12.0 - 0.05));
}
/// The radius of the blur, in parts of the picture's height: nothing around the middle of the table, much beyond it.
fn blur_at(far: f32) -> f32 {
  let focus = frame.sunColor.w;
  let off = max(abs(1.0 / focus - 1.0 / far) - 0.13, 0.0);
  return min(off * 0.0135, 0.010);
}
/// The lens: what is far from the table's middle is out of focus.
@fragment fn lens(i: Out) -> @location(0) vec4f {
  let own = blur_at(away(i.uv));
  let turn = hash1(i.at.xy) * 6.283;
  var sum = textureSampleLevel(from_, smooth_, i.uv, 0.0).rgb; var n = 1.0;
  for (var k = 0; k < 28; k++) {
    let r = sqrt((f32(k) + 0.5) / 28.0); let a = f32(k) * 2.39996 + turn;
    let o = vec2f(cos(a) * frame.size.y / frame.size.x, sin(a)) * r * max(own, 0.0004);
    // Something sharp doesn't bleed into the blur behind it.
    let there = blur_at(away(i.uv + o));
    let w = select(smoothstep(0.0, 1.0, there / max(own, 0.0001)), 1.0, own < 0.0006) + 0.001;
    sum += min(textureSampleLevel(from_, smooth_, i.uv + o, 0.0).rgb, vec3f(12.0)) * w; n += w;
  }
  return vec4f(select(sum / n, textureSampleLevel(from_, smooth_, i.uv, 0.0).rgb, own < 0.0006), 1.0);
}
@fragment fn finish(i: Out) -> @location(0) vec4f {
  var c = textureSampleLevel(from_, smooth_, i.uv, 0.0).rgb + textureSampleLevel(glow, smooth_, i.uv, 0.0).rgb * 0.10;
  let q = i.uv - 0.5;
  c *= 1.0 - dot(q, q) * 0.45;
  var o = agx(c * 0.98);
  o += (hash1(i.at.xy + fract(frame.eye.w) * 91.0) - 0.5) / 160.0;
  return vec4f(o, 1.0);
}
