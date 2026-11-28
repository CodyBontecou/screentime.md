import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Run independent checks concurrently; exit nonzero if any fails. */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** @type {[string,string[]][]} */
const tasks = [
  ['prettier', ['--check', '--cache', '.']],
  ['tsc', ['-p', 'jsconfig.json']],
  ['tsc', ['-p', 'scripts/jsconfig.json']],
  ['node', ['scripts/test.js']],
];
const results = await Promise.all(
  tasks.map(
    ([command, args]) =>
      /** @type {Promise<{name:string,code:number|null,output:string}>} */ (
        new Promise((done) => {
          const name = [command, ...args].join(' ');
          const bin = command === 'node' ? process.execPath : `node_modules/.bin/${command}`;
          const child = spawn(bin, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
          let output = '';
          child.stdout.on('data', (/** @type {Buffer} */ d) => (output += d));
          child.stderr.on('data', (/** @type {Buffer} */ d) => (output += d));
          child.on('close', (code) => done({ name, code, output }));
        })
      ),
  ),
);
for (const r of results) {
  console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.name}`);
  if (r.code !== 0) console.log(r.output);
}
process.exit(results.every((r) => r.code === 0) ? 0 : 1);
