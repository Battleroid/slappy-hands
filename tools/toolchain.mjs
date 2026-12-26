// Finds Blood and LLVM and checks their versions. Used by the other scripts.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..');
const exe = process.platform === 'win32' ? '.exe' : '';

export class Stop extends Error {}

function find(name, chosen, places) {
  if (chosen && !existsSync(chosen)) throw new Stop(`${chosen} does not exist.`);
  const found = chosen || [...places, ...process.env.PATH.split(delimiter)].map((dir) => join(dir, name + exe)).find((path) => existsSync(path));
  if (!found) throw new Stop(`Cannot find ${name}. See README.md, "What you need".`);
  return found;
}

let known;
export function toolchain() {
  if (known) return known;
  const wanted = readFileSync(join(ROOT, 'tools/blood-version'), 'utf8').trim();
  const blood = find('blood', process.env.BLOOD, [join(homedir(), `.local/blood-${wanted}/bin`), join(homedir(), '.blood/bin'), join(homedir(), 'AppData/Local/Programs/Blood/bin')]);
  const version = spawnSync(blood, ['--version'], { encoding: 'utf8' }).stdout?.split(/\s+/)[1];
  if (version !== wanted) throw new Stop(`${blood} is version ${version}, but tools/blood-version asks for ${wanted}. Do not upgrade it as part of other work.`);
  const llvm = ['C:/Program Files/LLVM/bin', '/usr/lib/llvm-23/bin'];
  known = {
    blood, version,
    env: {
      ...process.env,
      // Never fetch another compiler on its own.
      BLOOD_TOOLCHAIN_AUTO: '0',
      BLOOD_CC: find('clang', process.env.BLOOD_CC, llvm),
      BLOOD_WASM_LD: find('wasm-ld', process.env.BLOOD_WASM_LD, llvm),
    },
  };
  return known;
}

/** Runs Blood in the project. Its output goes to the terminal, unless `quiet`, which returns it. */
export function blood(args, { quiet = false } = {}) {
  const { blood: path, env } = toolchain();
  const done = spawnSync(path, args, { cwd: ROOT, env, encoding: 'utf8', stdio: quiet ? 'pipe' : 'inherit' });
  if (done.error) throw done.error;
  return { ok: done.status === 0, output: `${done.stdout ?? ''}${done.stderr ?? ''}` };
}

/** Runs a script's main function: a `Stop` prints only its message. */
export async function main(run) {
  try {
    await run();
  } catch (error) {
    console.error(error instanceof Stop ? error.message : error);
    process.exitCode = 1;
  }
}
