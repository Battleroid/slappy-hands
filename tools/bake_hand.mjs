// Makes the hand from one smooth shape: the cage of tetrahedra that the physics bends (src/gen/hand.blood) and the
// fine skin the renderer draws, hung on that cage (web/gen/hand.json, web/gen/hand.bin).
// Units here are centimeters: x to the side, y toward the fingertips, z through the hand. Files are in meters with
// Y up: (x, z, -y), so a hand at rest lies flat with its fingers toward -Z.

const HALF = 0.42;        // half the thickness
const SPACING = 0.86;     // between cage points
const CELL = 0.12;        // of the grid the skin is made on
const REACH = 1.7;        // how far a cage point pulls on the skin
const BINDS = 12;

const capsule = (x, y, [ax, ay, bx, by, ra, rb]) => {
  const dx = bx - ax, dy = by - ay;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  const s = t * t * (3 - 2 * t);
  return Math.hypot(x - ax - dx * t, y - ay - dy * t) - (ra + (rb - ra) * s);
};
const blend = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const FINGERS = [
  [-1.9, -0.7, -4.5, 1.7, 0.82, 0.80],   // thumb
  [-1.75, 1.6, -2.75, 5.3, 0.58, 0.76],
  [-0.55, 2.0, -0.7, 6.3, 0.58, 0.78],
  [0.7, 1.9, 1.35, 5.95, 0.58, 0.76],
  [1.85, 1.2, 3.3, 4.6, 0.56, 0.72],
];
export function outline(x, y) {
  let palm = blend(Math.hypot((x + 0.0) * 0.98, y - 0.3) - 2.65, Math.hypot(x + 0.1, y + 1.2) - 2.0, 1.6);
  palm = blend(palm, capsule(x, y, [0, -1.8, 0, -4.5, 1.5, 0.42]), 1.2);
  let hand = palm;
  for (const f of FINGERS) hand = blend(hand, capsule(x, y, f), 0.7);
  return hand;
}
/** The solid: the outline with fully rounded rims, and a palm a little hollow in the middle. */
function solid(x, y, z) {
  const d = outline(x, y);
  const hollow = 0.07 * Math.exp(-(x * x + (y - 0.2) ** 2) / 2.6);
  const half = HALF - hollow;
  const a = d + half, b = Math.abs(z) - 0.02;
  return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - half + 0.02;
}
const slope = (f, p, e = 0.01) => {
  const g = p.map((_, i) => { const q = [...p], r = [...p]; q[i] += e; r[i] -= e; return (f(...q) - f(...r)) / (2 * e); });
  const l = Math.hypot(...g) || 1;
  return { g: g.map((v) => v / l), l };
};

function cagePoints() {
  const points = [], INSET = 0.12;
  // Around the rim first: walk the outline in small steps and keep a point every SPACING.
  let p = [0.42, -4.4], walked = SPACING;
  const pull = (q) => { for (let i = 0; i < 6; i++) { const d = outline(...q) + INSET, { g, l } = slope(outline, q); q = [q[0] - g[0] * d / l, q[1] - g[1] * d / l]; } return q; };
  p = pull(p);
  const start = p;
  const rim = [];
  for (let i = 0; i < 20000; i++) {
    const { g } = slope(outline, p);
    rim.push(p);
    p = pull([p[0] - g[1] * 0.02, p[1] + g[0] * 0.02]);
    if (i > 50 && Math.hypot(p[0] - start[0], p[1] - start[1]) < 0.02) break;
  }
  const count = Math.round(rim.length * 0.02 / SPACING);
  for (let i = 0; i < count; i++) points.push(rim[Math.floor(i * rim.length / count)]);
  const rimCount = points.length;
  // Then a honeycomb inside, evened out so no triangle is thin.
  for (let j = 0, y = -5; y < 7.5; y += SPACING * 0.86, j++) for (let x = -6 + (j % 2) * SPACING / 2; x < 5; x += SPACING) {
    if (outline(x, y) < -INSET - SPACING * 0.45 && points.slice(0, rimCount).every((q) => Math.hypot(q[0] - x, q[1] - y) > SPACING * 0.62)) points.push([x, y]);
  }
  for (let round = 0; round < 30; round++) {
    const next = points.map((q) => [...q]);
    for (let i = rimCount; i < points.length; i++) {
      let fx = 0, fy = 0;
      points.forEach((q, j) => {
        const dx = points[i][0] - q[0], dy = points[i][1] - q[1], d = Math.hypot(dx, dy);
        if (j !== i && d < SPACING * 1.3) { fx += dx / d * (SPACING * 1.3 - d); fy += dy / d * (SPACING * 1.3 - d); }
      });
      next[i][0] += fx * 0.12; next[i][1] += fy * 0.12;
    }
    next.forEach((q, i) => { if (i >= rimCount && outline(...q) < -INSET - 0.3) points[i] = q; });
  }
  return points;
}

/** Bowyer-Watson; slow and fine for a hundred points. */
function delaunay(points) {
  const all = [...points, [-100, -100], [100, -100], [0, 150]], n = points.length;
  const circle = (t) => {
    const [[ax, ay], [bx, by], [cx, cy]] = t.map((i) => all[i]);
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    const a = ax * ax + ay * ay, b = bx * bx + by * by, c = cx * cx + cy * cy;
    const x = (a * (by - cy) + b * (cy - ay) + c * (ay - by)) / d, y = (a * (cx - bx) + b * (ax - cx) + c * (bx - ax)) / d;
    return { t, x, y, r: Math.hypot(ax - x, ay - y) };
  };
  let made = [circle([n, n + 1, n + 2])];
  points.forEach(([x, y], i) => {
    const bad = made.filter((c) => Math.hypot(c.x - x, c.y - y) < c.r * (1 - 1e-10));
    const edges = new Map();
    for (const { t } of bad) for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) {
      const key = `${Math.min(a, b)},${Math.max(a, b)}`;
      if (edges.has(key)) edges.delete(key); else edges.set(key, [a, b]);
    }
    made = made.filter((c) => !bad.includes(c));
    for (const [a, b] of edges.values()) made.push(circle([a, b, i]));
  });
  return made.map((c) => c.t).filter((t) => t.every((i) => i < n)).filter((t) => {
    const c = [0, 1].map((k) => (all[t[0]][k] + all[t[1]][k] + all[t[2]][k]) / 3);
    return outline(...c) < -0.05 && [[0, 1], [1, 2], [2, 0]].every(([a, b]) => outline((all[t[a]][0] + all[t[b]][0]) / 2, (all[t[a]][1] + all[t[b]][1]) / 2) < 0.12);
  });
}

const det = (a, b, c) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
const sub = (a, b) => a.map((v, i) => v - b[i]);

function cage() {
  let flat = cagePoints();
  let triangles = delaunay(flat);
  const used = [...new Set(triangles.flat())].sort((a, b) => a - b);
  flat = used.map((i) => flat[i]);
  triangles = triangles.map((t) => t.map((i) => used.indexOf(i)));
  const n = flat.length;
  const points = [...flat.map(([x, y]) => [x, y, -0.34]), ...flat.map(([x, y]) => [x, y, 0.34])].map(([x, y, z]) => [x / 100, z / 100, -y / 100]);
  const tets = [];
  for (const t of triangles) {
    const [a, b, c] = [...t].sort((x, y) => x - y);
    for (let tet of [[a, b, c, c + n], [a, b, b + n, c + n], [a, a + n, b + n, c + n]]) {
      const v = det(...tet.slice(1).map((i) => sub(points[i], points[tet[0]])));
      if (v < 0) tet = [tet[0], tet[2], tet[1], tet[3]];
      tets.push(tet);
    }
  }
  return { points, tets, layer: n };
}

/** Surface nets on the solid, with every corner then moved onto the true surface. */
function skin() {
  const lo = [-6, -5.6, -0.75], size = [Math.ceil(11 / CELL), Math.ceil(13.4 / CELL), Math.ceil(1.5 / CELL)];
  const at = (i, j, k) => i + (size[0] + 1) * (j + (size[1] + 1) * k);
  const value = new Float64Array((size[0] + 1) * (size[1] + 1) * (size[2] + 1));
  for (let k = 0; k <= size[2]; k++) for (let j = 0; j <= size[1]; j++) for (let i = 0; i <= size[0]; i++) value[at(i, j, k)] = solid(lo[0] + i * CELL, lo[1] + j * CELL, lo[2] + k * CELL);
  const index = new Map(), points = [], triangles = [];
  for (let k = 0; k < size[2]; k++) for (let j = 0; j < size[1]; j++) for (let i = 0; i < size[0]; i++) {
    let n = 0, sum = [0, 0, 0];
    const corner = (c) => value[at(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2 & 1))];
    for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) {
      const va = corner(a), vb = corner(a | bit);
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      [0, 1, 2].forEach((q) => { sum[q] += (a >> q & 1) + (bit === 1 << q ? t : 0); });
      n++;
    }
    if (!n) continue;
    let p = [i, j, k].map((v, q) => lo[q] + (v + sum[q] / n) * CELL);
    for (let r = 0; r < 4; r++) { const d = solid(...p), { g, l } = slope(solid, p); p = p.map((v, q) => v - g[q] * d / Math.max(l, 0.5)); }
    index.set(at(i, j, k), points.length);
    points.push(p);
  }
  const quad = (a, b, c, d, flip) => {
    const v = [a, b, c, d].map((x) => index.get(x));
    if (v.includes(undefined)) return;
    triangles.push(...(flip ? [[v[0], v[2], v[1]], [v[0], v[3], v[2]]] : [[v[0], v[1], v[2]], [v[0], v[2], v[3]]]));
  };
  for (let k = 1; k < size[2]; k++) for (let j = 1; j < size[1]; j++) for (let i = 1; i < size[0]; i++) {
    const inside = value[at(i, j, k)] < 0;
    if (inside !== value[at(i + 1, j, k)] < 0) quad(at(i, j - 1, k - 1), at(i, j, k - 1), at(i, j, k), at(i, j - 1, k), !inside);
    if (inside !== value[at(i, j + 1, k)] < 0) quad(at(i - 1, j, k - 1), at(i - 1, j, k), at(i, j, k), at(i, j, k - 1), !inside);
    if (inside !== value[at(i, j, k + 1)] < 0) quad(at(i - 1, j - 1, k), at(i, j - 1, k), at(i, j, k), at(i - 1, j, k), !inside);
  }
  return { points, triangles };
}

const float = (x) => { const t = Number(x.toPrecision(7)).toString(); return /[.e]/.test(t) ? (t.includes('e') ? Number(t).toFixed(12) : t) : `${t}.0`; };

export function bakeHand() {
  const { points, tets, layer } = cage();
  const near = points.map((_, i) => new Set([i]));
  for (const t of tets) for (const a of t) for (const b of t) near[a].add(b);
  const wrist = points.map((p, i) => i).filter((i) => points[i][2] > 0.0375);

  const made = skin();
  const place = made.points.map(([x, y, z]) => [x / 100, z / 100, -y / 100]);
  const normals = made.points.map((p) => { const { g } = slope(solid, p); return [g[0], g[2], -g[1]]; });
  const binds = [], weights = [];
  for (const p of place) {
    // Only cage points next to the closest one count, so that a finger never pulls on its neighbor.
    let best = 0;
    points.forEach((q, i) => { if (Math.hypot(...sub(p, q)) < Math.hypot(...sub(p, points[best]))) best = i; });
    const ring = new Set(); for (const a of near[best]) for (const b of near[a]) ring.add(b);
    const list = [...ring].map((i) => ({ i, w: Math.max(0, 1 - (Math.hypot(...sub(p, points[i])) * 100 / REACH) ** 2) ** 3 })).filter((b) => b.w > 0).sort((a, b) => b.w - a.w).slice(0, BINDS);
    const total = list.reduce((s, b) => s + b.w, 0);
    while (list.length < BINDS) list.push({ i: best, w: 0 });
    for (const b of list) { binds.push(b.i); weights.push(b.w / total); }
  }
  // For every cage point, its neighbors: enough to know how it is stretched and turned.
  const ringStart = [0], ring = [];
  near.forEach((set, i) => { for (const j of set) if (j !== i) ring.push(j); ringStart.push(ring.length); });
  // For every corner of the skin, its triangles, so that normals can be made after bending.
  const faces = place.map(() => []);
  made.triangles.forEach((t, i) => t.forEach((v) => faces[v].push(i)));
  const faceStart = [0]; const faceList = [];
  for (const f of faces) { faceList.push(...f); faceStart.push(faceList.length); }

  // The two points, one above the other, at the middle of the wrist: the cord is drawn to between them.
  const middle = wrist.filter((i) => i < layer).sort((a, b) => Math.hypot(points[a][0], points[a][2] - 0.042) - Math.hypot(points[b][0], points[b][2] - 0.042))[0];
  const ends = [middle, middle + layer];

  const parts = {
    rest: new Float32Array(points.flatMap((p) => [...p, 0])), ringStart: new Uint32Array(ringStart), ring: new Uint32Array(ring),
    place: new Float32Array(place.flatMap((p, i) => [...p, 0])), normal: new Float32Array(normals.flatMap((p) => [...p, 0])),
    binds: new Uint32Array(binds), weights: new Float32Array(weights),
    triangles: new Uint32Array(made.triangles.flat()), faceStart: new Uint32Array(faceStart), faceList: new Uint32Array(faceList),
  };
  const layout = {}, chunks = [];
  let offset = 0;
  for (const [name, data] of Object.entries(parts)) {
    layout[name] = { offset, count: data.length, type: data instanceof Float32Array ? 'f32' : 'u32' };
    chunks.push(Buffer.from(data.buffer)); offset += data.byteLength;
  }
  const blood = `// Made by tools/bake_hand.mjs. Do not edit.
namespace hand

pub const POINTS: u64 = ${points.length}
/// Points in one layer: the underside comes first, then the top in the same order.
pub const LAYER: u64 = ${layer}
pub const TETS: u64 = ${tets.length}
pub const WRISTS: u64 = ${wrist.length}
pub const REST: [f32; ${points.length * 3}] = [${points.flat().map(float).join(', ')}]
pub const TET: [u32; ${tets.length * 4}] = [${tets.flat().join(', ')}]
pub const WRIST: [u32; ${wrist.length}] = [${wrist.join(', ')}]
`;
  const volumes = tets.map((t) => det(...t.slice(1).map((i) => sub(points[i], points[t[0]]))) / 6);
  return { blood, bin: Buffer.concat(chunks), json: { points: points.length, wrist: ends, skin: place.length, triangles: made.triangles.length, binds: BINDS, parts: layout }, points, tets, triangles: made.triangles, place, volume: volumes.reduce((a, b) => a + b, 0), thinnest: Math.min(...volumes) / Math.max(...volumes), wrist };
}
