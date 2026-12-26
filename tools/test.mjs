// node tools/test.mjs [--quick]
// Everything that says whether the game works, on what is built. --quick leaves out what needs Chrome.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { playMany, report } from './match.mjs';
import { ROOT, Stop, main, toolchain } from './toolchain.mjs';

function run(name, path, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(path, args, { cwd: ROOT, env }), begin = Date.now();
    let text = '';
    child.stdout.on('data', (d) => { text += d; });
    child.stderr.on('data', (d) => { text += d; });
    child.on('error', reject);
    child.on('exit', (code) => {
      console.log(`${code === 0 ? 'ok   ' : 'FAIL '} ${name}, ${((Date.now() - begin) / 1000).toFixed(0)} s\n${text.trim().replace(/^/gm, '       ')}`);
      if (code === 0) resolve(); else reject(new Stop(`${name} failed.`));
    });
  });
}

main(async () => {
  const { blood, env } = toolchain(), script = (name) => run(name, process.execPath, [join(ROOT, 'tools', `${name}.mjs`)]);
  const code = async () => {
    for (const command of ['check', 'lint', 'test']) await run(`blood ${command}`, blood, [command], env);
    const results = await playMany(Array.from({ length: 8 }, (_, i) => ({ seed: i + 1, level: i % 3 })));
    console.log(report(results));
    if (results.some((r) => r.error || r.wild)) throw new Stop('Not every match went well.');
  };
  const pages = async () => { await script('online'); await script('play'); };
  const done = await Promise.allSettled(process.argv.includes('--quick') ? [code()] : [code(), pages()]);
  const wrong = done.filter((d) => d.status === 'rejected').map((d) => d.reason);
  for (const reason of wrong) console.error(reason instanceof Stop ? reason.message : reason);
  if (wrong.length) process.exitCode = 1; else console.log('All good.');
});
