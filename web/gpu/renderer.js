// Draws the table with WebGPU. Gets points and the match, keeps nothing of the game.
import { BILL, SEAT, SIZE, STATE } from '../gen/ids.js';
import { box, cross, lookAt, perspective, seated, sub, times, unit } from './math.js';
import { TALL, VALUES, WIDE, moneyPictures } from './money.js';

export class NoGpu extends Error {}

/** What each gel lets through 8 mm of itself, and what it looks like where it scatters. */
export const GELS = [
  { name: 'Blue', through: [0.10, 0.52, 0.96], look: [0.012, 0.20, 0.84], css: '#1f9bff' },
  { name: 'Yellow', through: [0.99, 0.84, 0.10], look: [0.96, 0.64, 0.015], css: '#ffd21a' },
  { name: 'Red', through: [0.97, 0.10, 0.06], look: [0.88, 0.025, 0.018], css: '#ff3b2f' },
  { name: 'Green', through: [0.42, 0.93, 0.16], look: [0.17, 0.72, 0.03], css: '#6fdc2c' },
  { name: 'Magenta', through: [0.95, 0.12, 0.88], look: [0.86, 0.05, 0.72], css: '#ff3ee0' },
];
export const QUALITY = {
  low: { scale: 0.6, shadow: 1024, rounds: 4 },
  medium: { scale: 0.85, shadow: 2048, rounds: 8 },
  high: { scale: 1, shadow: 3072, rounds: 12 },
};
const FOV = 41 * Math.PI / 180, SAMPLES = 4, HDR = 'rgba16float', DEPTH = 'depth32float';
const text = async (name) => (await fetch(new URL(name, import.meta.url))).text();

export async function createRenderer(canvas, { quality = 'high', onLost } = {}) {
  const adapter = await navigator.gpu?.requestAdapter({  });
  if (!adapter) throw new NoGpu('This browser has no WebGPU.');
  const device = await adapter.requestDevice({ requiredLimits: { maxStorageBuffersPerShaderStage: Math.min(10, adapter.limits.maxStorageBuffersPerShaderStage) } });
  device.lost.then((why) => { if (why.reason !== 'destroyed') onLost?.(why.message); });
  device.addEventListener('uncapturederror', ({ error }) => console.error(error.message));
  const context = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });

  const [common, bendCode, shapes, shadowCode, sceneCode, gelCode, causticCode, postCode, woodCode, hand, bin] = await Promise.all([
    text('common.wgsl'), text('bend.wgsl'), text('shapes.wgsl'), text('shadow.wgsl'), text('scene.wgsl'), text('gel.wgsl'), text('caustic.wgsl'), text('post.wgsl'), text('wood.wgsl'),
    fetch(new URL('../gen/hand.json', import.meta.url)).then((r) => r.json()), fetch(new URL('../gen/hand.bin', import.meta.url)).then((r) => r.arrayBuffer()),
  ]);
  const shader = (...code) => device.createShaderModule({ code: code.join('\n') });
  const modules = { bend: shader(common, bendCode), shadow: shader(common, shapes, shadowCode), scene: shader(common, shapes, sceneCode), gel: shader(common, shapes, gelCode), caustic: shader(common, shapes, causticCode), post: shader(common, postCode), wood: shader(woodCode) };

  // ---------- buffers ----------
  const part = (name) => { const { offset, count, type } = hand.parts[name]; return new (type === 'f32' ? Float32Array : Uint32Array)(bin, offset, count); };
  const U = GPUBufferUsage;
  const buffer = (data, usage) => { const b = device.createBuffer({ size: Math.max(16, data.byteLength ?? data), usage: usage | U.COPY_DST }); if (data.byteLength) device.queue.writeBuffer(b, 0, data); return b; };
  const body = hand.points + SIZE.CORD, all = SIZE.SEATS * body + SIZE.BILLS * SIZE.ACROSS * SIZE.DOWN;
  const names = ['ringStart', 'ring', 'binds', 'triangles', 'faceStart', 'faceList'], starts = [];
  let total = 0; for (const n of names) { starts.push(total); total += part(n).length; }
  const lists = new Uint32Array(total); names.forEach((n, i) => lists.set(part(n), starts[i]));
  const place = part('place');
  const mouth = hand.wrist[0] | hand.wrist[1] << 16;
  const frameData = new ArrayBuffer(64 * 3 + 16 * 8 + 16 * (5 + 5 + 4 + 36)), F = new Float32Array(frameData), I = new Uint32Array(frameData);
  const b = {
    frame: buffer(frameData.byteLength, U.UNIFORM), points: buffer(all * 16, U.STORAGE), rest: buffer(part('rest'), U.STORAGE), lists: buffer(lists, U.STORAGE),
    place: buffer(place, U.STORAGE), weights: buffer(part('weights'), U.STORAGE), turn: buffer(SIZE.SEATS * hand.points * 48, U.STORAGE),
    skin: buffer(SIZE.SEATS * hand.skin * 16, U.STORAGE), normal: buffer(SIZE.SEATS * hand.skin * 16, U.STORAGE), light: buffer(SIZE.SEATS * hand.skin * 32, U.STORAGE),
    at: buffer(new Uint32Array([...starts, hand.points, hand.skin]), U.UNIFORM), index: buffer(part('triangles'), U.INDEX),
    sun: buffer(64, U.UNIFORM), top: buffer(64, U.UNIFORM), there: buffer(new Uint32Array([0, 1]), U.UNIFORM), back: buffer(new Uint32Array([1, 0]), U.UNIFORM),
  };

  // ---------- layouts ----------
  const V = GPUShaderStage.VERTEX, P = GPUShaderStage.FRAGMENT, C = GPUShaderStage.COMPUTE;
  const layout = (...entries) => device.createBindGroupLayout({ entries: entries.map((e, binding) => ({ binding, ...e })) });
  const uniform = (visibility) => ({ visibility, buffer: { type: 'uniform' } }), read = (visibility) => ({ visibility, buffer: { type: 'read-only-storage' } });
  const write = { visibility: C, buffer: { type: 'storage' } };
  const picture = (visibility, more = {}) => ({ visibility, texture: { sampleType: 'float', ...more } }), depthOf = (visibility) => ({ visibility, texture: { sampleType: 'depth' } });
  const sampler = (visibility, type = 'filtering') => ({ visibility, sampler: { type } });
  const L = {
    frame: layout(uniform(V | P | C)),
    bend: layout(read(C), read(C), read(C), read(C), read(C), write, write, write, write, uniform(C)),
    caught: layout(depthOf(C), depthOf(C), sampler(C, 'comparison')), round: layout(uniform(C)),
    shapes: layout(read(V), read(V), read(V), read(V), read(V)), from: layout(uniform(V)),
    scene: layout(depthOf(P), picture(P), depthOf(P), sampler(P, 'comparison'), sampler(P), picture(P), picture(P, { viewDimension: '2d-array' }), picture(P)),
    caustic: layout(picture(V, { sampleType: 'unfilterable-float' })), lens: layout({ visibility: P, texture: { sampleType: 'depth', multisampled: true } }),
    gel: layout(picture(P), picture(P), sampler(P), depthOf(V | P), sampler(V | P, 'comparison')),
    post: layout(picture(P), sampler(P), picture(P)),
  };
  const layouts = (...list) => device.createPipelineLayout({ bindGroupLayouts: list });
  const compute = (entryPoint) => device.createComputePipelineAsync({ layout: layouts(L.frame, L.bend, L.caught, L.round), compute: { module: modules.bend, entryPoint } });
  const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  const cast = (vertex, { cull = 'none', swallow = false } = {}) => device.createRenderPipelineAsync({
    layout: layouts(L.frame, L.shapes, L.from), vertex: { module: modules.shadow, entryPoint: vertex }, primitive: { topology: 'triangle-list', cullMode: cull },
    ...(swallow ? { fragment: { module: modules.shadow, entryPoint: 'swallow', targets: [{ format: HDR, blend: add }] } } : { depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'less' } }),
  });
  const draw = (module, vertex, fragment, group, { blend, writes = true, compare = 'less', cull = 'none' } = {}) => device.createRenderPipelineAsync({
    layout: layouts(L.frame, L.shapes, group), vertex: { module, entryPoint: vertex }, fragment: { module, entryPoint: fragment, targets: [{ format: HDR, blend }] },
    primitive: { topology: 'triangle-list', cullMode: cull }, depthStencil: { format: DEPTH, depthWriteEnabled: writes, depthCompare: compare }, multisample: { count: SAMPLES },
  });
  const cover = (fragment, target, blend) => device.createRenderPipelineAsync({ layout: layouts(L.frame, L.post), vertex: { module: modules.post, entryPoint: 'corner' }, fragment: { module: modules.post, entryPoint: fragment, targets: [{ format: target, blend }] }, primitive: { topology: 'triangle-list' } });
  const rays = (vertex, fragment, target, group, { blend, cull = 'none', depth = false } = {}) => device.createRenderPipelineAsync({
    layout: layouts(L.frame, L.shapes, ...group), vertex: { module: modules.caustic, entryPoint: vertex }, fragment: { module: modules.caustic, entryPoint: fragment, targets: [{ format: target, blend }] },
    primitive: { topology: 'triangle-list', cullMode: cull }, ...(depth ? { depthStencil: { format: DEPTH, depthWriteEnabled: true, depthCompare: 'greater' } } : {}),
  });
  const making = {
    handBack: rays('hand_back', 'keep_back', 'rgba32float', [], { depth: true }),
    handRays: rays('hand_rays', 'land', HDR, [L.caustic], { blend: add }), cordRays: rays('cord_rays', 'land', HDR, [L.caustic], { blend: add }),
    lens: device.createRenderPipelineAsync({ layout: layouts(L.frame, L.post, L.lens), vertex: { module: modules.post, entryPoint: 'corner' }, fragment: { module: modules.post, entryPoint: 'lens', targets: [{ format: HDR }] }, primitive: { topology: 'triangle-list' } }),
    turns: compute('turns'), bend: compute('bend'), normals: compute('normals'), caught: compute('catch_light'), spread: compute('spread'),
    handShadow: cast('hand_shadow'), cordShadow: cast('cord_shadow'), gripShadow: cast('grip_shadow'), billShadow: cast('bill_shadow'),
    handSwallow: cast('hand_shadow', { swallow: true }), cordSwallow: cast('cord_shadow', { swallow: true }),
    sky: draw(modules.scene, 'sky_corner', 'sky', L.scene, { writes: false, compare: 'always' }), table: draw(modules.scene, 'table_corner', 'table', L.scene),
    bill: draw(modules.scene, 'bill_corner', 'bill', L.scene), grip: draw(modules.scene, 'grip_corner', 'grip', L.scene),
    handDeep: draw(modules.gel, 'hand_corner', 'depth', L.gel, { blend: add, writes: false }), cordDeep: draw(modules.gel, 'cord_corner', 'depth', L.gel, { blend: add, writes: false }),
    hand: draw(modules.gel, 'hand_corner', 'gel', L.gel, { cull: 'back' }), cord: draw(modules.gel, 'cord_corner', 'gel', L.gel, { cull: 'none' }),
    smaller: cover('smaller', HDR), bright: cover('bright', HDR), larger: cover('larger', HDR, add), finish: cover('finish', format),
  };
  const pipe = Object.fromEntries(await Promise.all(Object.entries(making).map(async ([k, v]) => [k, await v])));

  // ---------- pictures made once ----------
  const T = GPUTextureUsage;
  const group = (l, ...resources) => device.createBindGroup({ layout: l, entries: resources.map((resource, binding) => ({ binding, resource: resource instanceof GPUBuffer ? { buffer: resource } : resource })) });
  const smooth = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', maxAnisotropy: 8 });
  const edge = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
  const compare = device.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
  const frameGroup = group(L.frame, b.frame);
  const plain = device.createTexture({ size: [1, 1], format: HDR, usage: T.TEXTURE_BINDING });
  async function copies(texture, layers, levels) {
    const pipeline = await cover('smaller', texture.format), encoder = device.createCommandEncoder();
    for (let layer = 0; layer < layers; layer++) for (let level = 1; level < levels; level++) {
      const one = (l) => texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel: l, mipLevelCount: 1 });
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view: one(level), loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(pipeline); pass.setBindGroup(0, frameGroup); pass.setBindGroup(1, group(L.post, one(level - 1), edge, plain.createView())); pass.draw(3); pass.end();
    }
    device.queue.submit([encoder.finish()]);
  }
  const wood = device.createTexture({ size: [2048, 2048], mipLevelCount: 9, format: 'rgba8unorm', usage: T.STORAGE_BINDING | T.TEXTURE_BINDING | T.RENDER_ATTACHMENT });
  {
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: modules.wood, entryPoint: 'grow' } }), encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, group(pipeline.getBindGroupLayout(0), wood.createView({ mipLevelCount: 1 }))); pass.dispatchWorkgroups(256, 256); pass.end();
    device.queue.submit([encoder.finish()]);
    await copies(wood, 1, 9);
  }
  const art = device.createTexture({ size: [WIDE, TALL, VALUES.length * 2], mipLevelCount: 8, format: 'rgba8unorm-srgb', usage: T.TEXTURE_BINDING | T.COPY_DST | T.RENDER_ATTACHMENT });
  moneyPictures().forEach((source, i) => device.queue.copyExternalImageToTexture({ source }, { texture: art, origin: [0, 0, i] }, [WIDE, TALL]));
  await copies(art, VALUES.length * 2, 8);

  // ---------- what depends on the quality and the window ----------
  const shapeGroup = group(L.shapes, b.points, b.skin, b.normal, b.light, b.place);
  const bendGroup = group(L.bend, b.points, b.rest, b.lists, b.place, b.weights, b.turn, b.skin, b.normal, b.light, b.at);
  const rounds = [group(L.round, b.there), group(L.round, b.back)];
  const fromSun = group(L.from, b.sun), fromTop = group(L.from, b.top);
  let q = QUALITY[quality], maps, targets;
  function makeMaps() {
    if (maps) for (const t of maps.all) t.destroy();
    const depth = (size) => device.createTexture({ size: [size, size], format: DEPTH, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const sun = depth(q.shadow), front = depth(q.shadow / 2), top = depth(1024), gel = device.createTexture({ size: [q.shadow / 2, q.shadow / 2], format: HDR, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const picture_ = (size, format, more = {}) => device.createTexture({ size: [size, size], format, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING, ...more });
    const back = picture_(q.shadow / 2, 'rgba32float'), backDepth = depth(q.shadow / 2), caustics = picture_(q.shadow >= 2048 ? 2048 : 1024, HDR);
    maps = { all: [sun, front, top, gel, back, backDepth, caustics], back: back.createView(), backDepth: backDepth.createView(), caustics: caustics.createView(), sun: sun.createView(), front: front.createView(), top: top.createView(), gel: gel.createView() };
    maps.caught = group(L.caught, maps.sun, maps.front, compare);
    maps.scene = group(L.scene, maps.sun, maps.gel, maps.top, compare, smooth, wood.createView(), art.createView({ dimension: '2d-array' }), maps.caustics);
    maps.caustic = group(L.caustic, maps.back);
  }
  function makeTargets() {
    if (targets) for (const t of targets.all) t.destroy();
    const [w, h] = [Math.max(16, Math.round(canvas.width * q.scale)), Math.max(16, Math.round(canvas.height * q.scale))], made = [];
    const target = (size, more = {}) => { const t = device.createTexture({ size, format: HDR, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING, ...more }); made.push(t); return t; };
    const levels = 6, clear = target([w, h], { mipLevelCount: levels }), level = (t, l) => t.createView({ baseMipLevel: l, mipLevelCount: 1 });
    const many = target([w, h], { sampleCount: SAMPLES, usage: T.RENDER_ATTACHMENT }), depth = target([w, h], { sampleCount: SAMPLES, format: DEPTH, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    const deepMany = target([w, h], { sampleCount: SAMPLES, usage: T.RENDER_ATTACHMENT }), deep = target([w, h]), raw = target([w, h]), done = target([w, h]);
    const glow = target([w >> 1, h >> 1], { mipLevelCount: levels }), none = plain.createView();
    targets = {
      all: made, w, h, many: many.createView(), depth: depth.createView(), deepMany: deepMany.createView(), deep: deep.createView(), clear: level(clear, 0), raw: raw.createView(), done: done.createView(), lens: { to: done.createView(), from: group(L.post, raw.createView(), edge, none) }, depthGroup: group(L.lens, depth.createView()),
      down: Array.from({ length: levels - 1 }, (_, i) => ({ to: level(clear, i + 1), from: group(L.post, level(clear, i), edge, none) })),
      bright: { to: level(glow, 0), from: group(L.post, done.createView(), edge, none) },
      glowDown: Array.from({ length: levels - 1 }, (_, i) => ({ to: level(glow, i + 1), from: group(L.post, level(glow, i), edge, none) })),
      glowUp: Array.from({ length: levels - 1 }, (_, i) => ({ to: level(glow, levels - 2 - i), from: group(L.post, level(glow, levels - 1 - i), edge, none) })),
      finish: group(L.post, done.createView(), edge, level(glow, 0)),
      deepGroup: group(L.gel, none, none, edge, maps.sun, compare), gel: group(L.gel, clear.createView(), deep.createView(), edge, maps.sun, compare),
    };
  }
  makeMaps();

  const camera = { seat: 0, eye: [0, 0.57, 0.90], at: [0, 0.0, 0.05], shake: 0 };
  let colors = [0, 1, 2, 3];

  function describe(points, state, seconds) {
    const f32 = new Float32Array(state.buffer, state.byteOffset, state.length);
    const { w, h } = targets, seat = camera.seat, aspect = w / h;
    // A narrow window sees the whole table from farther away.
    const back = Math.max(1, 1.42 / aspect), lean = camera.at.map((v, i) => v + (camera.eye[i] - v) * back);
    const jolt = [Math.sin(seconds * 71) * camera.shake, Math.cos(seconds * 83) * camera.shake, 0];
    const eye = seated(seat, lean.map((v, i) => v + jolt[i])), at = seated(seat, camera.at);
    F.set(times(perspective(FOV, aspect, 0.05, 12), lookAt(eye, at)), 0);
    const sun = seated(seat, unit([-0.56, 0.74, -0.66])), sunEye = sun.map((v) => v * 0.8);
    const light = times(box(0.66, 0.05, 1.55), lookAt(sunEye, [0, 0, 0]));
    const top = times(box(0.7, 0.4, 1.1), lookAt([0, 1, 0], [0, 0, 0], [0, 0, -1]));
    F.set(light, 16); F.set(top, 32); device.queue.writeBuffer(b.sun, 0, light); device.queue.writeBuffer(b.top, 0, top);
    const look = unit(sub(at, eye)), right = unit(cross(look, [0, 1, 0])), up = cross(right, look), tan = Math.tan(FOV / 2);
    F.set([...eye, seconds], 48); F.set([...sun, 5.4], 52); F.set([1, 0.87, 0.70, Math.hypot(...sub(eye, at)) * 0.97], 56); F.set([w, h, 1 / w, 1 / h], 60);
    F.set([...right, tan * aspect], 64); F.set([...up, tan], 68); F.set([...look, seat], 72); I.set([hand.points, body, hand.skin, mouth], 76);
    for (let s = 0; s < 5; s++) {
      const gel = GELS[colors[s] ?? 4], taken = s < 4 && f32 && (state[STATE.SEATS + s * SEAT.WORDS + SEAT.PAY] & 1);
      F.set([...gel.through.map((v) => -Math.log(v) / 0.008), taken ? 1 : 0], 80 + s * 4); F.set([...gel.look, 0], 100 + s * 4);
    }
    const bills = STATE.SEATS + SIZE.SEATS * SEAT.WORDS;
    for (let i = 0; i < SIZE.BILLS; i++) { const o = bills + i * BILL.WORDS, value = state[o + BILL.VALUE]; F.set([Math.max(0, VALUES.indexOf(value)), state[o + BILL.LAYER], value ? 1 : 0, 0], 136 + i * 4); }
    device.queue.writeBuffer(b.frame, 0, frameData);
    device.queue.writeBuffer(b.points, 0, points);
  }

  const CORD = 28 * 4 * 12 * 6, GRIP = 24 * 30 * 6, PAPER = 48 * 20 * 6, TABLE = 128 * 8 * 6;
  const api = {
    device, camera, hand,
    set quality(name) { q = QUALITY[name] ?? QUALITY.high; makeMaps(); makeTargets(); },
    set colors(list) { colors = list; },
    resize() { makeTargets(); },
    /** Where a place in the world is in the picture, 0 to 1 from the top left. */
    toScreen([x, y, z]) { const m = F.subarray(0, 16), c = (r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r], w = c(3); return [c(0) / w * 0.5 + 0.5, 0.5 - c(1) / w * 0.5, w]; },
    render(points, state, seconds) {
      if (!targets) makeTargets();
      describe(points, state, seconds);
      const seats = [0, 1, 2, 3].filter((s) => state[STATE.SEATS + s * SEAT.WORDS + SEAT.PAY] & 1);
      const encoder = device.createCommandEncoder();
      const each = (pass, pipeline, vertices, indexed) => { pass.setPipeline(pipeline); for (const s of seats) if (indexed) pass.drawIndexed(vertices, 1, 0, 0, s); else pass.draw(vertices, 1, 0, s); };

      const bend = encoder.beginComputePass();
      bend.setBindGroup(0, frameGroup); bend.setBindGroup(1, bendGroup); bend.setBindGroup(2, maps.caught); bend.setBindGroup(3, rounds[0]);
      bend.setPipeline(pipe.turns); bend.dispatchWorkgroups(Math.ceil(hand.points / 64), 4);
      bend.setPipeline(pipe.bend); bend.dispatchWorkgroups(Math.ceil(hand.skin / 64), 4);
      bend.setPipeline(pipe.normals); bend.dispatchWorkgroups(Math.ceil(hand.skin / 64), 4);
      bend.end();

      const shade = (view, from, casts) => {
        const pass = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        pass.setBindGroup(0, frameGroup); pass.setBindGroup(1, shapeGroup); pass.setBindGroup(2, from); pass.setIndexBuffer(b.index, 'uint32');
        casts(pass); pass.end();
      };
      const gelCast = (pass) => { each(pass, pipe.handShadow, hand.triangles * 3, true); each(pass, pipe.cordShadow, CORD); };
      const hardCast = (pass) => { each(pass, pipe.gripShadow, GRIP); pass.setPipeline(pipe.billShadow); pass.draw(PAPER, SIZE.BILLS); };
      shade(maps.sun, fromSun, hardCast); shade(maps.front, fromSun, gelCast); shade(maps.top, fromTop, (pass) => { gelCast(pass); hardCast(pass); });
      {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: maps.gel, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
        pass.setBindGroup(0, frameGroup); pass.setBindGroup(1, shapeGroup); pass.setBindGroup(2, fromSun); pass.setIndexBuffer(b.index, 'uint32');
        each(pass, pipe.handSwallow, hand.triangles * 3, true); each(pass, pipe.cordSwallow, CORD); pass.end();
      }
      const bent = (view, use, depth) => {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }], ...(depth ? { depthStencilAttachment: { view: maps.backDepth, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' } } : {}) });
        pass.setBindGroup(0, frameGroup); pass.setBindGroup(1, shapeGroup); pass.setIndexBuffer(b.index, 'uint32'); use(pass); pass.end();
      };
      bent(maps.back, (pass) => each(pass, pipe.handBack, hand.triangles * 3, true), true);
      bent(maps.caustics, (pass) => { pass.setBindGroup(2, maps.caustic); each(pass, pipe.handRays, hand.triangles * 3, true); each(pass, pipe.cordRays, 28 * 4 * 40 * 6); });
      const glow = encoder.beginComputePass();
      glow.setBindGroup(0, frameGroup); glow.setBindGroup(1, bendGroup); glow.setBindGroup(2, maps.caught); glow.setBindGroup(3, rounds[0]);
      glow.setPipeline(pipe.caught); glow.dispatchWorkgroups(Math.ceil(hand.skin / 64), 4);
      glow.setPipeline(pipe.spread);
      for (let i = 0; i < q.rounds; i++) { glow.setBindGroup(3, rounds[i % 2]); glow.dispatchWorkgroups(Math.ceil(hand.skin / 64), 4); }
      glow.end();

      const pictureOf = (view, resolveTarget, depthLoadOp, colorLoadOp, group2) => {
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view, resolveTarget, loadOp: colorLoadOp, storeOp: view === targets.many && colorLoadOp === 'clear' ? 'store' : 'discard', clearValue: [0, 0, 0, 0] }],
          depthStencilAttachment: { view: targets.depth, depthClearValue: 1, depthLoadOp, depthStoreOp: 'store' },
        });
        pass.setBindGroup(0, frameGroup); pass.setBindGroup(1, shapeGroup); pass.setBindGroup(2, group2); pass.setIndexBuffer(b.index, 'uint32');
        return pass;
      };
      const scene = pictureOf(targets.many, targets.clear, 'clear', 'clear', maps.scene);
      scene.setPipeline(pipe.sky); scene.draw(3); scene.setPipeline(pipe.table); scene.draw(TABLE);
      scene.setPipeline(pipe.bill); scene.draw(PAPER, SIZE.BILLS); each(scene, pipe.grip, GRIP); scene.end();
      const deep = pictureOf(targets.deepMany, targets.deep, 'load', 'clear', targets.deepGroup);
      each(deep, pipe.handDeep, hand.triangles * 3, true); each(deep, pipe.cordDeep, CORD); deep.end();
      const screen = (pipeline, { to, from }, loadOp = 'clear', more = null) => {
        const pass = encoder.beginRenderPass({ colorAttachments: [{ view: to, loadOp, storeOp: 'store' }] });
        pass.setPipeline(pipeline); pass.setBindGroup(0, frameGroup); pass.setBindGroup(1, from); if (more) pass.setBindGroup(2, more); pass.draw(3); pass.end();
      };
      for (const step of targets.down) screen(pipe.smaller, step);
      const gel = pictureOf(targets.many, targets.raw, 'load', 'load', targets.gel);
      each(gel, pipe.cord, CORD); each(gel, pipe.hand, hand.triangles * 3, true); gel.end();
      screen(pipe.lens, targets.lens, 'clear', targets.depthGroup);
      screen(pipe.bright, targets.bright);
      for (const step of targets.glowDown) screen(pipe.smaller, step);
      for (const step of targets.glowUp) screen(pipe.larger, step, 'load');
      screen(pipe.finish, { to: context.getCurrentTexture().createView(), from: targets.finish });
      device.queue.submit([encoder.finish()]);
    },
  };
  return api;
}
