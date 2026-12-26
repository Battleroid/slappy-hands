// node tools/play.mjs
// Plays the page with a real mouse: whirls, throws, drags bills home, and looks at sound, clock, results and frame times.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withChrome } from './chrome.mjs';
import { serve } from './serve.mjs';
import { ROOT, Stop, main } from './toolchain.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const W = 1280, H = 720;
/** Records the loudest sample that reaches the speakers. */
const EAR = `{ const connect = AudioNode.prototype.connect; window.loud = 0;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to === this.context.destination) { const ear = this.context.createAnalyser(), wave = new Float32Array(2048); connect.call(this, ear); setInterval(() => { ear.getFloatTimeDomainData(wave); for (const v of wave) loud = Math.max(loud, Math.abs(v)); }, 30); }
    return connect.call(this, to, ...rest);
  }; }`;

export async function live() {
  mkdirSync(join(ROOT, 'captures'), { recursive: true });
  const { server, address } = await serve();
  const check = (ok, what) => { if (!ok) throw new Stop(`Play: ${what}`); console.log(`ok  ${what}`); };
  const snap = async (page, name) => writeFileSync(join(ROOT, 'captures', `${name}.png`), await page.capture());
  const mouse = (page, type, x, y, held) => page.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons: held ? 1 : 0, clickCount: 1 });
  const press = async (page, text) => {
    const [x, y] = await page.evaluate(`(() => { const r = [...document.querySelectorAll('button')].find((b) => b.textContent === '${text}').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await mouse(page, 'mousePressed', x, y, true);
    await mouse(page, 'mouseReleased', x, y, false);
  };
  const look = (page) => page.evaluate('(() => { const v = slappy.state, f = new Float32Array(v.state.buffer); return { phase: v.state[1], clock: f[2], money: [0, 1, 2, 3].map((s) => v.state[8 + s * 8 + 3]), stuck: v.state[12], holds: v.state[13], speed: f[14] }; })()');
  /** How far from the nearest loose bill the hand would come down if it were let go now, as a player sees it coming, and where that bill is. */
  const EYE = `window.eye = { miss: 9, x: 0, z: 0 }; { let old = null;
    slappy.worker.addEventListener('message', ({ data }) => { const v = data.view; if (!v) return;
      const p = v.points, n = (p.length / 4 - 36 * 78) / 4 - 28, c = [0, 0, 0]; for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) c[k] += p[i * 4 + k] / n;
      if (old) { const w = c.map((q, k) => (q - old[k]) * 60), t = (w[1] + Math.sqrt(w[1] ** 2 + 19.6 * Math.max(0, c[1] - 0.01))) / 9.8, x = c[0] + w[0] * t, z = c[2] + w[2] * t;
        eye = { miss: 9, x: 0, z: 0 };
        for (let b = 0; b < 36; b++) if (v.state[40 + b * 4] && v.state[41 + b * 4] !== 0) { const o = ((n + 28) * 4 + b * 78 + 39) * 4, miss = Math.hypot(p[o] - x, p[o + 2] - z); if (miss < eye.miss) eye = { miss, x: p[o], z: p[o + 2] }; } }
      old = c; }); }`;

  async function playing(open) {
    const page = await open(address, { width: W, height: H, before: EAR });
    await page.until("slappy.state && document.querySelector('button.big')", 40);
    await wait(1500);
    await snap(page, 'play-menu');
    await press(page, 'Play against bots');
    await page.until('slappy.match && !slappy.match.watch && slappy.state?.state[1] === 1', 15);
    await page.evaluate(EYE);
    check(await page.evaluate("document.pointerLockElement?.id === 'view' && document.body.classList.contains('held')"), 'the match takes the mouse');
    await page.evaluate('document.exitPointerLock()');
    await page.until("document.querySelector('#card h2')?.textContent === 'Paused'", 5);
    const stopped = await page.evaluate('slappy.state.tick'); await wait(400);
    check(await page.evaluate('slappy.state.tick') <= stopped + 2, 'giving the mouse back pauses a match against bots');
    await press(page, 'Keep playing'); await wait(400);
    check(await page.evaluate("document.pointerLockElement?.id === 'view' && slappy.state.tick") > stopped + 10, 'and it goes on with the mouse taken again');
    await mouse(page, 'mouseMoved', W / 2, H * 0.66, false); await wait(50);
    await page.evaluate('slappy.pointer.place(0, 0.436)');
    let fastest = 0, most = 0, stuck = 0, held = 0, throws = 0;
    for (const end = Date.now() + 35_000; Date.now() < end;) {
      // Up with the hand, circles of about 9 cm, let go when it flies at a bill, wait, pull back.
      const cx = W / 2, cy = H * 0.66, r = 72, begin = performance.now();
      await mouse(page, 'mouseMoved', cx, cy + r, false);
      await mouse(page, 'mousePressed', cx, cy + r, true);
      for (let t = 0; t < 4; t = (performance.now() - begin) / 1000) {
        const a = t * 14;
        await mouse(page, 'mouseMoved', cx + Math.sin(a) * r, cy + Math.cos(a) * r, true);
        fastest = Math.max(fastest, (await look(page)).speed);
        if (t > 0.8 && await page.evaluate('eye.miss') < 0.07) break;
        await wait(4);
      }
      await mouse(page, 'mouseReleased', cx, cy, false);
      throws++;
      await wait(420);
      const hit = await look(page);
      if (hit.stuck > 0) stuck++;
      if (hit.holds > 0) held++;
      if (throws === 3) await snap(page, 'play-hit');
      for (let i = 0; i <= 40; i++) { await mouse(page, 'mouseMoved', cx - i, cy + i * 5.5, false); await wait(18); }
      await wait(300);
      most = Math.max(most, (await look(page)).money[0]);
    }
    console.log(`    ${throws} throws: ${stuck} stuck, ${held} on a bill; fastest hand ${fastest.toFixed(1)} m/s; most money $${most}`);
    check(fastest > 1.5, 'circling the mouse whirls the hand');
    check(stuck > throws / 2, 'throws land and stick');
    check(held > 0, 'throws take hold of bills');
    check(most > 0, 'bills are dragged home');
    check(await page.evaluate('!!document.pointerLockElement'), 'the mouse stays with the game');
    const loud = await page.evaluate('loud');
    check(loud > 0.02, `sound is heard (loudest ${loud.toFixed(2)})`);
    check(page.complaints.length === 0, `no complaints from the page ${page.complaints.slice(0, 3).join('; ')}`);
    await page.close();
  }

  async function ending(open) {
    const page = await open(`${address}?play&seed=7&seconds=12`, { width: W, height: H });
    await page.until("document.querySelector('.score')", 70);
    const { money, phase } = await look(page);
    await snap(page, 'play-results');
    const table = await page.evaluate("[...document.querySelectorAll('.score tr')].map((r) => r.textContent)");
    check(phase === 3 && Math.max(...money) < 100, `time runs out with ${JSON.stringify(money)}: ${table.join(', ')}`);
    await press(page, 'Play again');
    await page.until("!document.querySelector('.score') && slappy.state?.tick > 30 && slappy.state.tick < 600", 10);
    check(true, 'another match starts from the results');
    await page.close();
  }

  async function speed(open, quality) {
    const page = await open(`${address}?play&seed=3&quality=${quality}`, { width: 1920, height: 1080 });
    await page.until('slappy.state?.tick > 240', 40);
    const times = await page.evaluate('new Promise((done) => { const t = []; const f = (n) => { t.push(n); if (t.length < 241) requestAnimationFrame(f); else done(t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b)); }; requestAnimationFrame(f); })');
    console.log(`    ${quality} at 1920x1080: middle frame ${times[120].toFixed(1)} ms, slowest of 20 ${times[228].toFixed(1)} ms`);
    check(times[120] < 17.5 && page.complaints.length === 0, `${quality} keeps up with 60 frames a second ${page.complaints[0] ?? ''}`);
    await page.close();
  }

  try {
    await withChrome(async (open) => {
      await Promise.all([playing(open), ending(open)]);
      // Alone, so that nothing else takes the graphics card's time.
      for (const quality of ['low', 'medium', 'high']) await speed(open, quality);
    });
  } finally { server.close(); }
}

if (process.argv[1] === import.meta.filename) main(async () => { await live(); process.exit(0); });
