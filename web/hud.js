// What is written over the table: money, clock, the bill's worth, and calls.
import { EVENT, PHASE, SEAT, SIZE, STATE } from './gen/ids.js';
import { GELS } from './gpu/renderer.js';

const BOTS = ['Gummy', 'Splat', 'Tacky', 'Snapz'];

export function createHud(seated) {
  const get = (id) => document.getElementById(id);
  const clock = get('clock'), prize = get('prize'), plates = get('plates'), call = get('call'), floaters = get('floaters');
  for (const e of [clock, prize, call]) e.classList.add('puffy');
  let match = null, shown = [], names = [];

  function say(text, stay = false, color = '') {
    call.textContent = text; call.style.color = color;
    call.classList.remove('show', 'stay'); void call.offsetWidth; call.classList.add(stay ? 'stay' : 'show');
  }
  function float(text, at, renderer, color) {
    const [x, y, w] = renderer.toScreen(at);
    if (w <= 0) return;
    const e = document.createElement('div');
    e.className = 'floater puffy'; e.textContent = text; e.style.left = `${x * 100}%`; e.style.top = `${y * 100}%`; e.style.color = color;
    e.onanimationend = () => e.remove();
    floaters.append(e);
  }
  const nameOf = (s) => names[s] ?? (match && s === match.seat ? 'You' : BOTS[s]);

  return {
    nameOf,
    begin(next) {
      match = next; names = next.names ?? []; shown = []; plates.replaceChildren(); floaters.replaceChildren(); call.className = 'puffy';
      for (let s = 0; s < SIZE.SEATS; s++) {
        const e = document.createElement('div'), b = document.createElement('b'), n = document.createElement('span');
        e.className = `plate${s === match.seat ? ' me' : ''}`; e.style.setProperty('--gel', GELS[s].css); e.hidden = !(match.seats >> s & 1);
        b.className = n.className = 'puffy'; b.textContent = '$0'; n.textContent = nameOf(s);
        e.append(b, n); plates.append(e); shown.push({ e, b, n, money: 0 });
      }
    },
    people(people) { names = people.map((p) => p?.name); shown.forEach((p, s) => { p.n.textContent = nameOf(s); }); },
    happen({ kind, seat, strength, at, number }, renderer) {
      const css = GELS[seat]?.css;
      if (kind === EVENT.COUNT) say(number === 0 ? 'SLAP!' : String(number));
      if (kind === EVENT.BANK || kind === EVENT.STEAL) float(kind === EVENT.STEAL ? `Swiped $${number}!` : `+$${number}`, at, renderer, css);
      if (kind === EVENT.WIN) say(seat === match.seat ? 'You win!' : `${nameOf(seat)} wins!`, true, css);
    },
    draw(state, renderer) {
      if (!match || match.watch) return;
      const seconds = new Float32Array(state.buffer, state.byteOffset, state.length)[STATE.CLOCK], phase = state[STATE.PHASE];
      const whole = Math.ceil(phase === PHASE.READY ? 0 : seconds);
      const text = phase === PHASE.READY ? '' : phase === PHASE.SUDDEN ? 'Next bill wins' : `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
      if (clock.textContent !== text) clock.textContent = text;
      clock.classList.toggle('hurry', phase === PHASE.SUDDEN || phase === PHASE.PLAY && seconds <= 20);
      const value = state[STATE.VALUE] ? `$${state[STATE.VALUE]}` : '';
      if (prize.dataset.value !== value) { prize.dataset.value = value; prize.innerHTML = value ? `<small>On the table</small>${value}` : ''; }
      const viewer = Math.max(0, match.seat);
      shown.forEach((p, s) => {
        const money = state[STATE.SEATS + s * SEAT.WORDS + SEAT.MONEY];
        if (money !== p.money) { p.money = money; p.b.textContent = `$${money}`; p.e.classList.add('bump'); setTimeout(() => p.e.classList.remove('bump'), 160); }
        p.e.classList.toggle('near', money >= 80 && phase !== PHASE.OVER);
        // Beside each mat, on the side away from the pile.
        const turn = (s - viewer + 4) % 4, spot = [[-0.30, 0, 0.40], [0.52, 0, 0.02], [0, 0, -0.49], [-0.52, 0, 0.02]][turn];
        const world = [[spot[0], spot[2]], [spot[2], -spot[0]], [-spot[0], -spot[2]], [-spot[2], spot[0]]][viewer];
        const [x, y] = renderer.toScreen([world[0], 0, world[1]]);
        p.e.style.left = `${Math.min(95, Math.max(5, x * 100))}%`; p.e.style.top = `${Math.min(94, Math.max(6, y * 100))}%`;
      });
    },
  };
}
