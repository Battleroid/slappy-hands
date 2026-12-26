// node tools/match.mjs [matches=48] [level=1] [seats=15] [key=value of TUNE ...]
// Plays whole matches between bots, on all cores, and says how they went.
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { EVENT, PHASE, SEAT, SIZE, STATE, TUNE } from '../web/gen/ids.js';
import { INPUT_WORDS, Module } from '../web/module.js';
import { ROOT, main } from './toolchain.mjs';

export function loadModule() {
  const { points } = JSON.parse(readFileSync(join(ROOT, 'web/gen/hand.json'), 'utf8'));
  const all = SIZE.SEATS * (points + SIZE.CORD) + SIZE.BILLS * SIZE.ACROSS * SIZE.DOWN;
  return new Module(new WebAssembly.Module(readFileSync(join(ROOT, 'web/slappy.wasm'))), all);
}

/** One match. `seconds` is its length on the clock. */
export function play(module, { seed, seats = 15, level = 1, seconds = 0, tune = [] }) {
  module.begin(seed, seats, level, seconds);
  for (const [which, to] of tune) module.tune(which, to);
  const input = new Uint32Array(INPUT_WORDS), counts = {};
  let state, slowest = 0, spent = 0, ticks = 0, wild = 0;
  for (; ticks < 60 * 700; ticks++) {
    const start = performance.now();
    module.step(input);
    const took = performance.now() - start;
    spent += took;
    slowest = Math.max(slowest, took);
    for (const { kind } of module.readEvents()) counts[kind] = (counts[kind] ?? 0) + 1;
    if (ticks % 30 === 0) {
      for (const v of module.readPoints()) if (!(Math.abs(v) < 4)) { wild++; break; }
    }
    state = module.readState();
    if (state[STATE.PHASE] === PHASE.OVER) break;
  }
  return {
    seed, seconds: ticks / 60 - 3, winner: state[STATE.WINNER], counts, wild, average: spent / ticks, slowest,
    money: Array.from({ length: 4 }, (_, s) => state[STATE.SEATS + s * SEAT.WORDS + SEAT.MONEY]),
  };
}

if (!isMainThread && workerData?.matches) {
  const module = loadModule();
  for (const match of workerData.matches) {
    try { parentPort.postMessage(play(module, match)); } catch (error) { parentPort.postMessage({ seed: match.seed, error: error.message }); }
  }
}

export async function playMany(matches) {
  // Half the cores: the rest of the computer stays usable, and the times mean something.
  const workers = Math.min(matches.length, Math.max(1, availableParallelism() >> 1)), results = [];
  await Promise.all(Array.from({ length: workers }, (_, i) => new Promise((resolve, reject) => {
    const worker = new Worker(import.meta.filename, { workerData: { matches: matches.filter((_, j) => j % workers === i) } });
    worker.on('message', (result) => results.push(result));
    worker.on('error', reject);
    worker.on('exit', resolve);
  })));
  return results.sort((a, b) => a.seed - b.seed);
}

export function report(results) {
  const good = results.filter((r) => !r.error), mean = (f) => good.reduce((s, r) => s + f(r), 0) / good.length;
  const of = (kind) => mean((r) => r.counts[kind] ?? 0).toFixed(1);
  const lengths = good.map((r) => r.seconds).sort((a, b) => a - b), at = (q) => lengths[Math.floor(q * (lengths.length - 1))]?.toFixed(0);
  return [
    `${good.length} matches, ${results.length - good.length} stopped${results.find((r) => r.error) ? `: ${results.find((r) => r.error).error}` : ''}`,
    `length ${at(0)} / ${at(0.25)} / ${at(0.5)} / ${at(0.75)} / ${at(1)} s; reached $100: ${good.filter((r) => Math.max(...r.money) >= 100).length}`,
    `wins by seat: ${[0, 1, 2, 3].map((s) => good.filter((r) => r.winner === s).length).join(' ')}`,
    `per match: ${of(EVENT.THROW)} throws, ${of(EVENT.GRAB)} grabs, ${of(EVENT.BANK)} banked, ${of(EVENT.STEAL)} stolen, ${of(EVENT.DEAL)} dealt`,
    `step ${mean((r) => r.average).toFixed(2)} ms, slowest ${Math.max(...good.map((r) => r.slowest)).toFixed(1)} ms; points gone wild in ${good.filter((r) => r.wild).length} matches`,
  ].join('\n');
}

if (isMainThread && process.argv[1] === import.meta.filename) main(async () => {
  const [count = 48, level = 1, seats = 15] = process.argv.slice(2).filter((a) => !a.includes('=')).map(Number);
  const tune = process.argv.slice(2).filter((a) => a.includes('=')).map((a) => { const [k, v] = a.split('='); return [TUNE[k.toUpperCase()], Number(v)]; });
  console.log(report(await playMany(Array.from({ length: count }, (_, i) => ({ seed: i + 1, level, seats, tune })))));
});
