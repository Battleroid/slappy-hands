// node tools/build.mjs [--dev]
// Builds web/slappy.wasm from src/, and the files both sides share. `--dev` skips optimizing.
import { mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { generate } from './generate.mjs';
import { ROOT, Stop, blood, main } from './toolchain.mjs';

export function build({ dev = false } = {}) {
  const start = performance.now();
  generate();
  mkdirSync(join(ROOT, 'build'), { recursive: true });
  const made = join(ROOT, 'build/slappy.wasm');
  // With symbols a trap can say in which function it happened. They cost about 6 KB.
  const { ok } = blood(['build', '.', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--symbols', ...(dev ? ['--dev'] : []), '-o', 'build/slappy.wasm']);
  if (!ok) throw new Stop('The build failed.');
  const bytes = readFileSync(made);
  inspect(bytes);
  renameSync(made, join(ROOT, 'web/slappy.wasm'));
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  console.log(`web/slappy.wasm: ${kb(statSync(join(ROOT, 'web/slappy.wasm')).size)}, ${kb(gzipSync(bytes).length)} gzipped, in ${((performance.now() - start) / 1000).toFixed(1)} s`);
}

/** What the page counts on: nothing imported, and no state outside the memory but the stack pointer. */
function inspect(bytes) {
  const module = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(module);
  if (imports.length) throw new Stop(`The module must not import anything, but wants: ${imports.map((i) => i.name).join(', ')}`);
  const globals = changingGlobals(bytes);
  if (globals !== 1) throw new Stop(`The module has ${globals} changing globals. The page moves a run to another instance by copying only the memory, so there may be just the stack pointer.`);
}

export function changingGlobals(bytes) {
  let at = 8;
  const number = () => {
    let value = 0, shift = 0, byte;
    do {
      byte = bytes[at++];
      value |= (byte & 0x7f) << shift;
      shift += 7;
    } while (byte & 0x80);
    return value >>> 0;
  };
  while (at < bytes.length) {
    const section = bytes[at++];
    const end = number() + at;
    if (section === 6) {
      let changing = 0;
      for (let left = number(); left > 0; left--) {
        at++;
        if (bytes[at++] === 1) changing++;
        while (bytes[at++] !== 0x0b) number();
      }
      return changing;
    }
    at = end;
  }
  return 0;
}

if (process.argv[1] === import.meta.filename) main(() => build({ dev: process.argv.includes('--dev') }));
