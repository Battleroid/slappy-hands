// node tools/grab.mjs [KEY=value of TUNE ...]
// One seat alone, played the way people move a mouse: aims with an error, lets go a little late, pulls back at some speed.
// Says how often a slap at the money takes hold, and how often the bill then comes home.
import { SEAT, SIZE, STATE, TUNE } from '../web/gen/ids.js';
import { INPUT_WORDS } from '../web/module.js';
import { loadModule } from './match.mjs';
import { main } from './toolchain.mjs';

const BILL0 = STATE.SEATS + SIZE.SEATS * SEAT.WORDS;

export function grab(module, { seed, error, late, pause, pull, tune = [] }) {
  module.begin(seed, 1, 0, 0);
  for (const [k, v] of tune) module.tune(k, v);
  const body = (module.points - SIZE.BILLS * SIZE.ACROSS * SIZE.DOWN) / SIZE.SEATS, hand = body - SIZE.CORD, words = new Uint32Array(INPUT_WORDS), f = new Float32Array(words.buffer);
  let old = null, at = [0, 0, 0], v = [0, 0, 0], bill = [0, 0, 0], state;
  const step = (x, z, hold) => {
    f[0] = x; f[1] = z; words[2] = 2 | (hold ? 1 : 0); module.step(words); state = module.readState();
    const p = module.readPoints(); at = [0, 0, 0]; bill = [0, 0, 0];
    for (let i = 0; i < hand; i++) for (let k = 0; k < 3; k++) at[k] += p[i * 4 + k] / hand;
    const n = SIZE.ACROSS * SIZE.DOWN; for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) bill[k] += p[(SIZE.SEATS * body + i) * 4 + k] / n;
    v = old ? at.map((a, k) => (a - old[k]) * 60) : v; old = at;
  };
  const holds = () => state[STATE.SEATS + SEAT.HOLDS], stuck = () => state[STATE.SEATS + SEAT.STUCK], money = () => state[STATE.SEATS + SEAT.MONEY];
  for (let i = 0; i < 270; i++) step(0, 0.42, i > 150);
  // Where the player means to hit, which is not quite where the bill is.
  const a = seed * 2.4, off = [Math.cos(a) * error, Math.sin(a) * error];
  let t = 0, miss = 9;
  for (; t < 300; t++) {
    const w = t / 60 * 14; step(Math.sin(w) * 0.07, 0.40 + Math.cos(w) * 0.07, true);
    const fall = (v[1] + Math.sqrt(v[1] ** 2 + 19.6 * Math.max(0, at[1] - 0.01))) / 9.81;
    miss = Math.hypot(at[0] + v[0] * fall - bill[0] - off[0], at[2] + v[2] * fall - bill[2] - off[1]);
    if (t > 50 && miss < 0.05) break;
  }
  // Nobody lets go at the very moment.
  for (let i = 1; i <= late; i++) { const w = (t + i) / 60 * 14; step(Math.sin(w) * 0.07, 0.40 + Math.cos(w) * 0.07, true); }
  let landed = 0;
  for (let i = 0; i < 40 && !landed; i++) { step(0, 0.40, false); if (stuck() + holds() > 12) landed = i; }
  const near = Math.hypot(at[0] - bill[0], at[2] - bill[2]);
  let most = holds();
  for (let i = 0; i < pause * 60; i++) { step(0, 0.40, false); most = Math.max(most, holds()); }
  const took = holds();
  let lost = 0, z = 0.40, frames = 0, again = 0, jerk = 0, last = null, lv = 0;
  for (; frames < 240 && !money(); frames++) {
    z = Math.min(0.74, z + pull / 60); step(0, z, false);
    if (!lost && holds() === 0 && took) lost = frames + 1; if (lost && holds()) again = 1;
    if (last !== null) { const s = (bill[2] - last) * 60; jerk = Math.max(jerk, Math.abs(s - lv)); lv = s; } last = bill[2];
  }
  return { seed, thrown: t < 300, landed, near, took, most, lost, home: money() > 0, seconds: frames / 60, jerk, end: bill[2] };
}

main(async () => {
  const module = loadModule(), tune = process.argv.slice(2).map((a) => { const [k, v] = a.split('='); return [TUNE[k.toUpperCase()], Number(v)]; });
  console.log('late   pause  pull   thrown  over it  took hold  came home  lost  seconds  points held  jerk');
  for (const late of [0, 2, 4, 6]) for (const [pause, pull] of [[0.05, 2.5], [0.25, 1], [0.25, 4]]) {
    const all = Array.from({ length: 12 }, (_, i) => grab(module, { seed: i + 1, error: 0.04, late, pause, pull, tune })).filter((r) => r.thrown), over = all.filter((r) => r.near < 0.085);
    const mean = (l, k) => l.length ? (l.reduce((s, r) => s + r[k], 0) / l.length).toFixed(2) : '-', n = (k) => String(over.filter((r) => r[k]).length).padStart(2);
    console.log(`${late}      ${pause.toFixed(2)}   ${pull.toFixed(1)}    ${String(all.length).padStart(2)}      ${String(over.length).padStart(2)}       ${n('took')}         ${n('home')}         ${n('lost')}    ${mean(over.filter((r) => r.home), 'seconds')}     ${mean(over, 'took')}       ${mean(over, 'jerk')}`);
  }
});
