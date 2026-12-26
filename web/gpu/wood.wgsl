// The table's wood, made once. a: how rough it is.
@group(0) @binding(0) var to: texture_storage_2d<rgba8unorm, write>;
fn hash1(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn noise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2f(1, 0)), u.x), mix(hash1(i + vec2f(0, 1)), hash1(i + vec2f(1, 1)), u.x), u.y);
}
fn fbm(p: vec2f) -> f32 { var s = 0.0; var a = 0.5; var q = p; for (var i = 0; i < 6; i++) { s += a * noise(q); q = q * 2.07 + vec2f(17.3, 9.1); a *= 0.5; } return s; }
@compute @workgroup_size(8, 8)
fn grow(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(to));
  let p = (vec2f(id.xy) / size - 0.5) * 0.9;   // meters
  let board = floor(p.y / 0.105 + 0.5); let h = hash1(vec2f(board, 4.0));
  let y = p.y - board * 0.105;
  var q = vec2f(p.x + h * 9.0, y + h * 3.0);
  // Growth rings cut lengthwise: long stretched waves, bent around a knot here and there.
  let knot = vec2f((hash1(vec2f(board, 8.0)) - 0.5) * 0.7, (hash1(vec2f(board, 12.0)) - 0.5) * 0.06);
  let k = (p - vec2f(knot.x, board * 0.105 + knot.y)) * vec2f(1.0, 3.2);
  let near = exp(-dot(k, k) * 900.0) * step(0.55, h);
  let bend = fbm(vec2f(q.x * 1.6, q.y * 7.0)) * 0.085 + near * 0.06;
  // The rings themselves are uneven: wide in good years, close in bad ones.
  let r = (q.y * 0.55 + bend) * 95.0;
  let ring = smoothstep(0.15, 0.95, noise(vec2f(r, h * 40.0)) * 0.62 + noise(vec2f(r * 2.7, h * 90.0)) * 0.38);
  let streak = fbm(vec2f(q.x * 3.0, q.y * 210.0));
  let fine = fbm(vec2f(q.x * 26.0, q.y * 1300.0));
  let pores = smoothstep(0.60, 0.84, noise(vec2f(q.x * 70.0, q.y * 2300.0))) * (0.25 + 0.75 * ring);
  var c = mix(vec3f(0.300, 0.176, 0.094), vec3f(0.150, 0.078, 0.038), ring * 0.62 + near * 0.5);
  c *= 0.62 + 0.62 * streak; c *= 0.80 + 0.36 * fine; c *= 0.86 + 0.26 * h; c = mix(c, c * 0.45, pores * 0.6);
  let seam = smoothstep(0.0009, 0.0002, abs(abs(y) - 0.0525));
  c *= 1.0 - 0.72 * seam;
  textureStore(to, id.xy, vec4f(sqrt(c), clamp(0.30 + 0.35 * fine + pores * 0.35 + seam * 0.4, 0.0, 1.0)));
}
