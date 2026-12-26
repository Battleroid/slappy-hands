// The page: starts the match, draws it, and passes on what the player does.
import { EVENT, PHASE, SEAT, SIZE, STATE, TUNE } from './gen/ids.js';
import { createRenderer, GELS } from './gpu/renderer.js';
import { seated } from './gpu/math.js';
import { watchPointer } from './input.js';
import { createHud } from './hud.js';
import { createMenu } from './menu.js';
import { createSound } from './audio.js';
import { hostRoom, joinRoom } from './net.js';

const query = new URLSearchParams(location.search);
const saved = (() => { try { return JSON.parse(localStorage.getItem('slappy') ?? '{}'); } catch { return {}; } })();
const settings = { level: 1, quality: 'high', sound: 'on', ...saved };
const keep = () => { try { localStorage.setItem('slappy', JSON.stringify(settings)); } catch { /* private window: fine */ } };

const canvas = document.getElementById('view'), card = document.getElementById('card');
const menu = createMenu(card, settings), sound = createSound(() => settings.sound === 'on');
const absolute = () => performance.timeOrigin + performance.now();
let renderer, worker, compiled, hand, points, hud;
/** The card or the table: `held`, beside it, is the mouse's. */
const show = (what) => { document.body.classList.toggle('menu', what === 'menu'); document.body.classList.toggle('play', what === 'play'); };
let turn = 0, before = null, latest = null, match = null, room = null;
const mix = [];

/** A match on this page. `role` is alone, host or guest; the menu's background is one of bots only. */
function start({ role = 'alone', seat = 0, seats = 15, seed = crypto.getRandomValues(new Uint32Array(1))[0], level = settings.level, seconds = 0, names = [], watch = false, from = null }) {
  match = { role, seat, seats, names, watch, over: false };
  before = latest = null;
  renderer.camera.seat = Math.max(0, seat);
  hud.begin(match);
  worker.postMessage({ type: 'start', turn: ++turn, compiled, points, hand: hand.points, role: role === 'guest' ? 'guest' : 'host', seat, seeds: 0, seed, seats, level, seconds, tune: tuned() });
  if (from) worker.postMessage({ type: 'load', saved: from });
  show(watch ? 'menu' : 'play');
  pointer.place(0, 0.42);
  pointer.on = !watch;
  if (!watch) menu.clear();
}
const attract = () => { room?.close(); room = null; start({ watch: true, seat: -1, level: 2 }); };
const tuned = () => [...query].filter(([k]) => k.toUpperCase() in TUNE).map(([k, v]) => [TUNE[k.toUpperCase()], Number(v)]);

const pointer = watchPointer(canvas, ({ x, z, hold }) => worker?.postMessage({ type: 'mouse', x, z, hold }), {
  held: (yes) => document.body.classList.toggle('held', yes),
  lost: pause,
});

/** The player has taken the mouse back. Alone, the match waits; in a room it goes on. */
function pause() {
  if (!match || match.watch || match.over) return;
  const own = match, waits = match.role === 'alone';
  pointer.on = false;
  if (waits) worker.postMessage({ type: 'pause', on: true });
  show('menu');
  menu.pause({ waits, leave: home, go: () => {
    if (match !== own) return;
    menu.clear();
    show('play');
    if (waits) worker.postMessage({ type: 'pause', on: false });
    pointer.on = true;
  } });
}

function onWorker({ data }) {
  if (data.turn !== turn) return;      // still about the match before
  if (data.view) {
    if (before) worker.postMessage({ type: 'spare', points: before.points }, [before.points.buffer]);
    before = latest; latest = data.view;
    for (const event of latest.events) happen(event);
    const phase = latest.state[STATE.PHASE];
    if (phase === PHASE.OVER && !match.over) { match.over = true; finish(); }
  }
  if (data.event) happen(data.event);
  if (data.frame && match?.role === 'host') room?.frame(data.frame);
  if (data.mine && match?.role === 'guest') room?.mine(data.mine);
  if (data.saved) room?.saved(data.saved);
  if (data.astray) room?.astray();
  if (data.error) { pointer.on = false; show('menu'); menu.problem(data.error, attract); }
}

function happen(event) {
  if (match.watch) return;
  hud.happen(event, renderer);
  sound.happen(event, match.seat);
  if (event.kind === EVENT.SLAP) renderer.camera.shake = Math.max(renderer.camera.shake, Math.min(0.004, event.strength * 0.0006) * (event.seat === match.seat ? 1 : 0.4));
}

function finish() {
  if (room) room.over = true;
  if (match.watch) { setTimeout(() => { if (match.watch) attract(); }, 2500); return; }
  const state = latest.state, own = match;
  setTimeout(() => {
    if (match !== own) return;
    show('menu'); pointer.on = false;
    const money = Array.from({ length: SIZE.SEATS }, (_, s) => ({ seat: s, name: hud.nameOf(s), money: state[STATE.SEATS + s * SEAT.WORDS + SEAT.MONEY], css: GELS[s].css, me: s === match.seat })).filter((p) => match.seats >> p.seat & 1).sort((a, b) => b.money - a.money);
    menu.results({ money, won: state[STATE.WINNER] === match.seat, canAgain: match.role !== 'guest', again: () => (match.role === 'host' ? room.start() : start({})), leave: home });
  }, 2600);
}

function home(problem) {
  attract();
  menu.home({
    problem: typeof problem === 'string' ? problem : '',
    alone: () => { sound.wake(); keep(); start({}); },
    host: () => { sound.wake(); keep(); openRoom(null); },
    join: (code) => { sound.wake(); keep(); openRoom(code); },
    changed: () => { keep(); renderer.quality = settings.quality; },
  });
}

async function openRoom(code) {
  menu.wait(code ? `Joining ${code.toUpperCase()}…` : 'Opening a room…', home);
  const talk = {
    people: (people, seat) => { if (!match || match.watch || match.over) menu.lobby({ code: room.code, people, seat, host: !code, start: () => room.start(), leave: home }); if (match && !match.watch) hud.people(people); },
    begin: (options) => { menu.clear(); start({ ...options, role: code ? 'guest' : 'host' }); },
    worker: (message, transfer) => worker.postMessage(message, transfer ?? []),
    ended: (why) => home(why),
    level: () => settings.level,
  };
  try {
    room = code ? await joinRoom(code, talk) : await hostRoom(talk);
    talk.people(room.people, room.seat);
  } catch (error) { home(error.message); }
}

let last = 0;
function draw(time) {
  requestAnimationFrame(draw);
  const w = Math.round(innerWidth * Math.min(devicePixelRatio, 2)), h = Math.round(innerHeight * Math.min(devicePixelRatio, 2));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; renderer.resize(); }
  if (!latest) return;
  // One step behind, between the last two: smooth on a screen of any speed.
  const t = before ? Math.max(0, Math.min(1, (absolute() - latest.time) / (1000 / 60))) : 1;
  const a = (before ?? latest).points, b = latest.points;
  for (let i = 0; i < b.length; i++) mix[i] = a[i] + (b[i] - a[i]) * t;
  // A bill that has just been dealt or laid on a pile doesn't slide there.
  const first = SIZE.SEATS * (hand.points + SIZE.CORD) * 4, bill = SIZE.ACROSS * SIZE.DOWN * 4;
  for (let i = first; i < b.length; i += bill) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 0.12) for (let j = i; j < i + bill; j++) mix[j] = b[j];
  mixed.set(mix);
  const dt = Math.min(0.1, (time - last) / 1000); last = time;
  renderer.camera.shake *= Math.exp(-dt * 14);
  renderer.render(mixed, latest.state, time / 1000);
  hud.draw(latest.state, renderer);
  sound.follow(latest.state, match.seat, !match.watch);
  frames++;
}
let mixed, frames = 0;

function lab() {
  const box = document.getElementById('lab');
  box.hidden = false;
  for (const [name, which] of Object.entries(TUNE)) {
    if (name === 'COUNT') continue;
    const usual = labModule.sl_tuned(which), label = document.createElement('label'), slider = document.createElement('input'), out = document.createElement('output');
    Object.assign(slider, { type: 'range', min: 0, max: usual * 3 || 1, step: (usual || 1) / 50, value: usual });
    out.value = Number(usual.toPrecision(3));
    slider.oninput = () => { out.value = Number(Number(slider.value).toPrecision(3)); worker.postMessage({ type: 'tune', which, to: Number(slider.value) }); };
    label.append(name.toLowerCase(), slider, out); box.append(label);
  }
}
let labModule;

async function boot() {
  menu.wait('Unwrapping…');
  if (!navigator.gpu) throw new Error('Slappy draws with WebGPU, and this browser doesn’t have it. A current Chrome, Edge or Safari does.');
  [renderer, compiled] = await Promise.all([
    createRenderer(canvas, { quality: query.get('quality') ?? settings.quality, onLost: (why) => menu.problem(`The graphics card stopped drawing. ${why}`, () => location.reload()) }),
    fetch('slappy.wasm').then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)),
  ]);
  hand = renderer.hand;
  sound.compiled = compiled;
  points = SIZE.SEATS * (hand.points + SIZE.CORD) + SIZE.BILLS * SIZE.ACROSS * SIZE.DOWN;
  mixed = new Float32Array(points * 4);
  hud = createHud(seated);
  worker = new Worker('sim.js', { type: 'module' });
  worker.onmessage = onWorker;
  worker.onerror = (event) => menu.problem(event.message ?? 'The game could not start.', () => location.reload());
  if (query.has('tune')) { labModule = new WebAssembly.Instance(compiled, {}).exports; lab(); }
  requestAnimationFrame(draw);
  const code = query.get('room');
  if (query.has('play')) { menu.clear(); start({ seed: Number(query.get('seed') ?? 1), seats: Number(query.get('seats') ?? 15), seconds: Number(query.get('seconds') ?? 0) }); }
  else home();
  if (code && !query.has('play')) menu.fill(code);
  // For the scripts in tools/ that look at the page.
  window.slappy = { get turn() { return turn; }, get state() { return latest; }, get frames() { return frames; }, renderer, worker, pointer, get match() { return match; }, get room() { return room; }, start, attract };
}
boot().catch((error) => { console.error(error); menu.problem(error.message, () => location.reload()); });
