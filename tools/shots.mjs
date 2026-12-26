// node tools/shots.mjs [name ...] [--quality=high]
// Pictures of fixed scenes at 1920 x 1080, into captures/. Every scene is a match between bots, stopped at a moment.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withChrome } from './chrome.mjs';
import { serve } from './serve.mjs';
import { ROOT, Stop, main } from './toolchain.mjs';

/** `when` is looked at in the page after every step from `after` seconds on; the first time it is true is the picture. */
const SEAT = (s, k) => `v.state[8+${s}*8+${k}]`;
export const SHOTS = {
  menu: { query: '', after: 6, when: 'true' },
  rest: { query: '?play&seed=3', after: 2, when: 'true' },
  swing: { query: '?play&seed=3', after: 4, when: '[1,2,3].some((s)=>f[8+s*8+6]>3.2)' },
  slap: { query: '?play&seed=3', after: 5, when: `[1,2,3].some((s)=>v.state[8+s*8+5]>45)` },
  tug: { query: '?play&seed=5', after: 6, when: `[1,2,3].filter((s)=>v.state[8+s*8+5]>12).length>1` },
  close: { query: '?play&seed=3', after: 5, when: `[1].some((s)=>v.state[8+s*8+5]>45)`, look: { eye: [0.10, 0.20, 0.17], at: [0.05, 0.0, -0.09] } },
  flight: { query: '?play&seed=3', after: 4, when: '[3].some((s)=>f[8+s*8+6]>3.2)', look: { eye: [-0.12, 0.33, 0.52], at: [-0.22, 0.05, -0.05] } },
  own: { query: '?play&seed=3', after: 4, when: 'true', look: { eye: [0.06, 0.20, 0.42], at: [0.0, 0.0, 0.20] } },
  piles: { query: '?play&seed=4', after: 55, when: 'true' },
};

export async function shoot(names, { quality = 'high', width = 1920, height = 1080 } = {}) {
  mkdirSync(join(ROOT, 'captures'), { recursive: true });
  const { server, address } = await serve(), problems = [];
  try {
    await withChrome((open) => Promise.all(names.map(async (name) => {
      const shot = SHOTS[name];
      if (!shot) throw new Stop(`No scene is called ${name}. There are: ${Object.keys(SHOTS).join(', ')}`);
      const page = await open(`${address}${shot.query}${shot.query ? '&' : '?'}quality=${quality}`, { width, height });
      await page.until("window.slappy?.state || document.querySelector('.problem')", 40);
      if (!await page.evaluate('!!window.slappy?.state')) throw new Stop(`${name}: ${await page.evaluate("document.querySelector('.problem')?.textContent")}\n${page.complaints.join('\n')}`);
      await page.evaluate(`new Promise((done) => { const look = () => { const v = slappy.state; if (v && v.tick > ${shot.after * 60}) { const f = new Float32Array(v.state.buffer); if (${shot.when} || v.tick > ${(shot.after + 40) * 60}) { slappy.worker.postMessage({ type: 'pause', on: true }); return setTimeout(done, 250); } } setTimeout(look, 8); }; look(); })`);
      if (shot.look) await page.evaluate(`Object.assign(slappy.renderer.camera, ${JSON.stringify(shot.look)}); document.getElementById('hud').style.display = 'none'; new Promise((done) => setTimeout(done, 300))`);
      writeFileSync(join(ROOT, 'captures', `${name}.png`), await page.capture());
      problems.push(...page.complaints.map((c) => `${name}: ${c}`));
      await page.close();
    })));
  } finally { server.close(); }
  return problems;
}

if (process.argv[1] === import.meta.filename) main(async () => {
  const names = process.argv.slice(2).filter((a) => !a.startsWith('--')), quality = process.argv.find((a) => a.startsWith('--quality='))?.slice(10);
  for (const line of await shoot(names.length ? names : Object.keys(SHOTS), { quality })) console.log(line);
});
