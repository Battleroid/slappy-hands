// node tools/online.mjs [address of a running server]
// A room with four browsers' worth of pages: a direct guest, one on a slow and jumpy line, one that can only go through the
// server. Compares what they see step by step, then breaks one on purpose, joins midway, and leaves.
import { start } from '../server/server.mjs';
import { withChrome } from './chrome.mjs';
import { Stop, main } from './toolchain.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Everything a page sends and hears is late by `ms`, and now and then by a lot, but in order, as with lost packets that are sent again. */
const slow = (ms) => `{
  // A timer may fire a little early, so each takes the oldest in the queue, not its own.
  const later = (act) => { const queue = []; let free = 0; return (item) => {
    queue.push(item);
    free = Math.max(free, performance.now() + ${ms} + Math.random() * 30 + (Math.random() < 0.02 ? 250 : 0));
    setTimeout(() => act(queue.shift()), free - performance.now());
  }; };
  for (const kind of [WebSocket, RTCDataChannel]) {
    const send = kind.prototype.send, real = Object.getOwnPropertyDescriptor(kind.prototype, 'onmessage');
    kind.prototype.send = function (data) { (this.out ??= later((d) => { if (this.readyState === 1 || this.readyState === 'open') send.call(this, d); }))(data); };
    Object.defineProperty(kind.prototype, 'onmessage', { configurable: true, get() { return this.tell; }, set(tell) { this.tell = tell; real.set.call(this, this.into ??= later((event) => this.tell(event))); } });
  }
}`;
const NO_LINE = 'delete window.RTCPeerConnection;';
/** Notes a sum of the state and the bills of every step. Hands are left out: a guest sees its own a little ahead. */
const NOTE = `window.sums = new Map(); slappy.worker.addEventListener('message', ({ data }) => { const v = data.view; if (!v) return; if (data.turn !== window.turn) { sums.clear(); window.turn = data.turn; }
  const p = new Uint32Array(v.points.buffer), first = p.length - 36 * 13 * 6 * 4; let h = 7;
  for (const w of v.state) h = Math.imul(h ^ w, 16777619); for (let i = first; i < p.length; i++) h = Math.imul(h ^ p[i], 16777619);
  sums.set(v.tick, h >>> 0); if (sums.size > 900) sums.delete(sums.keys().next().value); });`;
const click = (text) => `[...document.querySelectorAll('button')].find((b) => b.textContent === '${text}').click()`;

export async function online(running) {
  const server = running ? null : await start({ port: 0, host: '127.0.0.1' }), address = `${running ?? `http://localhost:${server.port}/`}?quality=low`;
  const say = (line) => console.log(line);
  const check = (ok, what) => { if (!ok) throw new Stop(`Online: ${what}`); say(`ok  ${what}`); };
  try {
    await withChrome(async (open) => {
      const size = { width: 640, height: 360 };
      const enter = async (before) => { const page = await open(address, { ...size, before }); await page.until("window.slappy && document.querySelector('.field input')"); await page.evaluate(NOTE); return page; };
      const join = async (page, code) => { await page.evaluate(`document.querySelector('.field input').value = '${code.toLowerCase()}'; ${click('Join')}`); await page.until('slappy.room', 10).catch(async (e) => { throw new Stop(`Joining: ${await page.evaluate("document.getElementById('card').innerText")}\n${e.message}`); }); };
      const tick = (page) => page.evaluate('slappy.state?.tick ?? 0');
      /** Steps that both pages have seen, and how many of them differ. */
      const compare = async (a, b, from = 0) => {
        const [x, y] = await Promise.all([a, b].map((p) => p.evaluate('[...sums]'))), other = new Map(y);
        const both = x.filter(([t]) => t > from && other.has(t));
        return { both: both.length, wrong: both.filter(([t, h]) => other.get(t) !== h).map(([t]) => t) };
      };
      const same = async (host, page, name, from = 0) => { const { both, wrong } = await compare(host, page, from); check(both > 60 && wrong.length === 0, `${name}: ${both} steps compared, ${wrong.length} differ${wrong.length ? `, ${wrong[0]} to ${wrong.at(-1)}; it is at ${await tick(page)} after ${await page.evaluate('slappy.room.repairs')} repairs` : ''}`); };

      const [host, near, far] = await Promise.all([enter(''), enter(''), enter(slow(80))]);
      await host.evaluate(click('Host a room')); await host.until('slappy.room', 10);
      const code = await host.evaluate('slappy.room.code');
      await near.evaluate(`document.querySelector('.field input').value = 'IIII'; ${click('Join')}`);
      await near.until("document.querySelector('.problem')", 10);
      check(true, 'a wrong code is refused with a reason');
      await join(near, code); await join(far, code);
      await host.until('slappy.room.people.filter(Boolean).length === 3', 10);
      await host.until('slappy.room.direct === 2', 10).catch(() => {});
      say(`    direct lines: ${await host.evaluate('slappy.room.direct')} of 2`);
      for (const page of [host, near, far]) await page.evaluate('sums.clear()');
      await host.evaluate(click('Start'));
      await Promise.all([near, far].map((p) => p.until("slappy.match.role === 'guest' && slappy.state?.tick > 60", 20)));
      // Everybody whirls and throws.
      for (const page of [host, near, far]) await page.evaluate(`window.whirl = setInterval(() => { const t = performance.now() / 1000; slappy.worker.postMessage({ type: 'mouse', x: Math.sin(t * 9) * 0.09, z: 0.42 + Math.cos(t * 9) * 0.09, hold: t % 2 < 1.3 }); }, 8)`);
      await wait(9000);
      await same(host, near, 'direct guest'); await same(host, far, 'slow guest');
      check(await near.evaluate('slappy.room.repairs') + await far.evaluate('slappy.room.repairs') === 0, 'no repairs were needed');
      const [h, n, f] = await Promise.all([host, near, far].map(tick));
      say(`    behind the host: direct ${h - n} steps, slow ${h - f} steps`);
      check(h - n < 30 && h - f < 60, 'guests keep up');

      const relayed = await enter(NO_LINE);
      await join(relayed, code);
      await relayed.until("slappy.match.role === 'guest' && slappy.state?.tick > 300", 20);
      const joined = await tick(relayed); await wait(3000);
      await same(host, relayed, 'guest that joined midway, through the server only', joined);
      check(await relayed.evaluate('slappy.room.direct') === 0, 'that guest has no direct line');

      await near.evaluate("slappy.worker.postMessage({ type: 'tune', which: 3, to: 0.01 })");
      await near.until('slappy.room.repairs > 0', 15); await wait(1500);
      const mended = await tick(near); await wait(3000);
      await same(host, near, 'guest broken on purpose, after its repair', mended);

      const seat = await relayed.evaluate('slappy.room.seat');
      await relayed.close();
      await host.until('slappy.room.people.filter(Boolean).length === 3', 10);
      await host.evaluate(`window.grip = []; window.watch = setInterval(() => { const f = new Float32Array(slappy.state.state.buffer); grip.push(f[8 + ${seat} * 8] + f[8 + ${seat} * 8 + 2]); }, 100)`);
      await wait(5000);
      check(await host.evaluate('Math.max(...grip) - Math.min(...grip)') > 0.05, 'a bot takes the seat of the guest that left');
      await same(host, far, 'slow guest after that');

      await host.close();
      await Promise.all([near, far].map((p) => p.until("/host has left/.test(document.querySelector('.problem')?.textContent)", 10)));
      check(true, 'guests are told when the host leaves');
      await wait(200);
      if (server) check(server.rooms.size === 0, 'the room is gone');
      const bad = [near, far].flatMap((p) => p.complaints).filter((c) => !c.includes('AudioContext'));   // clicks of a script don't unlock sound
      check(bad.length === 0, `no complaints from the pages ${bad.join('; ')}`);
    });
  } finally { server?.close(); }
}

if (process.argv[1] === import.meta.filename) main(async () => { await online(process.argv[2]); process.exit(0); });
