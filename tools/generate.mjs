// Writes what both sides must agree on from its one source: src/core/ids.blood -> web/gen/ids.js, and the hand.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bakeHand } from './bake_hand.mjs';
import { ROOT, Stop, main } from './toolchain.mjs';

export function generate() {
  write('web/gen/ids.js', ids(readFileSync(join(ROOT, 'src/core/ids.blood'), 'utf8')));
  // The hand only changes with its script.
  const from = readFileSync(join(ROOT, 'tools/bake_hand.mjs'), 'utf8');
  const stamp = join(ROOT, 'web/gen/hand.from');
  if (existsSync(stamp) && existsSync(join(ROOT, 'src/gen/hand.blood')) && readFileSync(stamp, 'utf8') === from) return;
  const { blood, bin, json } = bakeHand();
  write('src/gen/hand.blood', blood);
  writeFileSync(join(ROOT, 'web/gen/hand.bin'), bin);
  write('web/gen/hand.json', JSON.stringify(json));
  write('web/gen/hand.from', from);
}

/** Leaves a file that is already right alone, so nothing that watches it runs again. */
function write(name, text) {
  const path = join(ROOT, name);
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

export function ids(source) {
  const groups = new Map();
  for (const line of source.split('\n')) {
    if (!/^\s*(pub |priv )?const/.test(line)) continue;
    const found = /^pub const ([A-Z]+)_([A-Z0-9]+): u32 = (0x[0-9a-f]+|\d+)\r?$/.exec(line);
    if (!found) throw new Stop(`src/core/ids.blood: cannot read "${line}". Write: pub const GROUP_NAME: u32 = number`);
    const [, group, name, value] = found;
    if (!groups.has(group)) groups.set(group, new Map());
    groups.get(group).set(name, value);
  }
  return `// Made by tools/generate.mjs from src/core/ids.blood. Do not edit.\n${[...groups].map(([group, values]) => `export const ${group} = {\n${[...values].map(([name, value]) => `  ${name}: ${value},\n`).join('')}};\n`).join('')}`;
}

if (process.argv[1] === import.meta.filename) main(generate);
