// Runs the match in its own thread, 60 steps a second, whatever the page is doing.
//   alone or host: takes the newest input of every seat, steps, and tells the page the step's inputs for the guests;
//   guest: steps only with the inputs the host sends, and shows its own hand a little ahead of that.
import { FLAG, IN, SEAT, SIZE, STATE } from './gen/ids.js';
import { INPUT_WORDS, Module } from './module.js';

const STEP = 1000 / 60;
const now = () => performance.timeOrigin + performance.now();

let module, ghost, role = 'host', seat = 0, paused = true, due = 0, tick = 0, timer = null, body = 0, hands = 0;
let mouse = { x: 0, z: 0.42, hold: false };
const input = new Uint32Array(INPUT_WORDS), floats = new Float32Array(input.buffer);
/** The number of the last input used, for each seat: a guest sees in it how much of its own is still on the way. */
const heard = new Uint32Array(SIZE.SEATS), waiting = Array.from({ length: SIZE.SEATS }, () => []);
let spare = [], turn = 0;
/** Every message says which match it is about: the page may have begun another while it was on its way. */
const tell = (message, transfer = []) => self.postMessage({ turn, ...message }, transfer);

// Only for guests.
let frames = [], sent = [], number = 0, blend = 0, ghosted = null, late = 3;

const flags = (hold, human = true) => (hold ? FLAG.HOLD : 0) | (human ? FLAG.HUMAN : 0);
function put(s, x, z, f) {
  floats[s * IN.WORDS + IN.X] = x; floats[s * IN.WORDS + IN.Z] = z; input[s * IN.WORDS + IN.FLAGS] = f;
}

function show(points) {
  const state = module.readState(), events = module.readEvents();
  tell({ view: { tick, time: now(), points, state, events } }, [points.buffer]);
}
const takePoints = () => module.readPoints(spare.pop() ?? new Float32Array(module.points * 4));

function hostStep() {
  put(seat, mouse.x, mouse.z, flags(mouse.hold, seat >= 0));
  for (let s = 0; s < SIZE.SEATS; s++) {
    // One a step keeps a guest's motion as it was made; more than a few waiting would only be delay.
    const queue = waiting[s];
    if (queue.length > 4) queue.splice(0, queue.length - 2);
    const next = queue.shift();
    if (next) { put(s, next.x, next.z, flags(next.hold)); heard[s] = next.number; }
  }
  module.step(input);
  tick++;
  const frame = new Uint32Array(INPUT_WORDS + SIZE.SEATS);
  frame.set(input); frame.set(heard, INPUT_WORDS);
  tell({ frame: { tick, words: frame, hash: tick % 60 === 0 ? module.hash() : undefined } }, [frame.buffer]);
  show(takePoints());
}

function guestStep() {
  number++;
  const mine = { x: mouse.x, z: mouse.z, hold: mouse.hold, number };
  sent.push(mine);
  if (sent.length > 40) sent.shift();
  tell({ mine });
  // Play what has come. A small stock evens out the network; a growing one is worked off quickly.
  let steps = frames.length > late + 4 ? 2 : frames.length > 0 ? 1 : 0;
  if (frames.length > 60) steps = frames.length - late;
  let acknowledged = 0;
  for (let i = 0; i < steps; i++) {
    const { words, hash } = frames.shift();
    input.set(words.subarray(0, INPUT_WORDS));
    module.step(input);
    tick++;
    acknowledged = words[INPUT_WORDS + seat];
    if (hash !== undefined && hash !== module.hash()) { tell({ astray: tick }); }
    if (i < steps - 1) for (const event of module.readEvents()) tell({ event });
  }
  if (!steps) return;
  sent = sent.filter((m) => m.number > acknowledged);
  const points = takePoints();
  lead(points);
  show(points);
}

/** Moves the guest's own hand on to where its latest inputs take it, as long as it is free in the air. */
function lead(points) {
  const state = module.readState(), at = STATE.SEATS + seat * SEAT.WORDS;
  const busy = state[at + SEAT.STUCK] + state[at + SEAT.HOLDS] > 0;
  blend = Math.max(0, Math.min(1, blend + (busy ? -0.12 : 0.06)));
  if (blend === 0 || sent.length === 0 || sent.length > 20) return;
  ghost.load(module.save());
  ghost.exports.sl_solo(ghost.run, seat);
  const words = new Uint32Array(INPUT_WORDS), f = new Float32Array(words.buffer);
  for (const m of sent) {
    f[seat * IN.WORDS + IN.X] = m.x; f[seat * IN.WORDS + IN.Z] = m.z; words[seat * IN.WORDS + IN.FLAGS] = flags(m.hold);
    ghost.step(words);
  }
  ghosted = ghost.readPoints(ghosted ?? undefined);
  for (let i = seat * body * 4; i < (seat + 1) * body * 4; i++) if (i % 4 !== 3) points[i] += (ghosted[i] - points[i]) * blend;
}

function loop() {
  timer = setTimeout(loop, 4);
  if (paused || !module) return;
  try {
    if (now() - due > 250) due = now();     // the computer slept, or was far too busy
    for (let n = 0; now() >= due && n < 6; n++) { due += STEP; if (role === 'guest') guestStep(); else hostStep(); }
  } catch (error) {
    paused = true;
    tell({ error: error.message });
  }
}

self.onmessage = ({ data }) => {
  switch (data.type) {
    case 'start':
      turn = data.turn;
      hands = data.hand; body = hands + SIZE.CORD;
      module ??= new Module(data.compiled, data.points);
      role = data.role; seat = data.seat; tick = 0; frames = []; sent = []; number = 0; blend = 0; input.fill(0); heard.fill(0);
      for (const queue of waiting) queue.length = 0;
      mouse = { x: 0, z: 0.42, hold: false };
      if (role === 'guest') { ghost ??= new Module(data.compiled, data.points); ghost.reserve(); }
      module.begin(data.seed, data.seats, data.level, data.seconds);
      for (const [which, to] of data.tune ?? []) module.tune(which, to);
      due = now(); paused = false;
      if (!timer) loop();
      break;
    case 'mouse': mouse = data; break;
    case 'input': waiting[data.seat].push(data); break;
    case 'leave': waiting[data.seat].length = 0; put(data.seat, 0, 0.42, 0); break;
    case 'frames': frames.push(...data.frames); break;
    case 'save': { const saved = module.save(); tell({ saved: { ...saved, tick, to: data.to } }, [saved.memory]); break; }
    case 'load':
      module.load(data.saved); tick = data.saved.tick; frames = frames.filter((f) => f.tick > tick); sent = []; blend = 0;
      break;
    case 'pause': paused = data.on; due = now(); break;
    case 'tune': module.tune(data.which, data.to); break;
    case 'spare': if (spare.length < 6) spare.push(data.points); break;
  }
};
