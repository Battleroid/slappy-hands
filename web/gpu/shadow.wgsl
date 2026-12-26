// What the sun sees, and what is seen from straight above.
@group(2) @binding(0) var<uniform> from_: mat4x4f;

struct Out { @builtin(position) at: vec4f, @location(0) @interpolate(flat) seat: u32 };
fn put(p: vec3f, seat: u32) -> Out { return Out(from_ * vec4f(p, 1.0), seat); }
const GONE = vec4f(0.0, 0.0, -9.0, 1.0);

@vertex fn hand_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out {
  return put(skin[seat * frame.counts.z + v].xyz, seat);
}
@vertex fn cord_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out { return put(cord_spot(seat, v).at, seat); }
@vertex fn grip_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) seat: u32) -> Out { return put(grip_spot(seat, v).at, seat); }
@vertex fn bill_shadow(@builtin(vertex_index) v: u32, @builtin(instance_index) bill: u32) -> Out {
  if (frame.bills[bill].z < 0.5) { return Out(GONE, 0u); }
  return put(bill_spot(bill, v).at, 0u);
}

/// Adds up how much of each color the gel between the sun and a place swallows: what is behind counts for, what is in
/// front against.
@fragment fn swallow(@builtin(position) at: vec4f, @builtin(front_facing) front: bool, @location(0) @interpolate(flat) seat: u32) -> @location(0) vec4f {
  let deep = at.z * 1.5;
  let way = select(1.0, -1.0, front);
  return vec4f((frame.absorb[seat].rgb * 0.8 + vec3f(30.0)) * deep * way, deep * way);
}
