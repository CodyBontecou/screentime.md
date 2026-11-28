import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Formatting, types, desktop tests and the shared sync tests, run concurrently. */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** @type {[string,string[]][]} */
const tasks = [
  [join(root, 'node_modules/.bin/prettier'), ['--check', '--cache', '.']],
  [join(root, 'node_modules/.bin/tsc'), ['-p', 'jsconfig.json']],
  [process.execPath, ['scripts/test.js']],
  [process.execPath, ['../scripts/verify-sync.js']],
];
const results = await Promise.all(
  tasks.map(
    ([bin, args]) =>
      /** @type {Promise<{name:string,code:number|null,output:string}>} */ (
        new Promise((resolve) => {
          const child = spawn(bin, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
          let output = '';
          child.stdout.on('data', (/** @type {Buffer} */ d) => (output += d));
          child.stderr.on('data', (/** @type {Buffer} */ d) => (output += d));
          child.on('close', (code) =>
            resolve({ name: [bin.split('/').pop(), ...args].join(' '), code, output }),
          );
        })
      ),
  ),
);
for (const r of results) {
  console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.name}`);
  if (r.code !== 0) console.log(r.output);
}
process.exit(results.every((r) => r.code === 0) ? 0 : 1);
