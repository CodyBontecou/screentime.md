import { spawn } from 'node:child_process';

/** Run independent checks concurrently; exit nonzero if any fails. */
/** @type {[string,string[]][]} */
const tasks = [
  ['prettier', ['--check', '--cache', '.']],
  ['tsc', ['-p', 'jsconfig.json']],
  ['tsc', ['-p', 'core/jsconfig.json']],
  ['tsc', ['-p', 'website/jsconfig.json']],
  ['tsc', ['-p', 'cloud/jsconfig.json']],
  ['node', ['scripts/verify-core.js']],
  ['node', ['scripts/verify-export.js']],
  ['node', ['scripts/verify-cloud.js']],
  ['node', ['scripts/verify-purchases.js']],
  ['node', ['scripts/verify-demo.js']],
  ['node', ['scripts/verify-ipad.js']],
  ['node', ['scripts/verify-website.js']],
  ['node', ['scripts/verify-milestones.js']],
  ['bash', ['scripts/test-release-ios-verify.sh']],
];
const results = await Promise.all(
  tasks.map(
    ([command, args]) =>
      /** @type {Promise<{name:string,code:number|null,output:string}>} */ (
        new Promise((resolve) => {
          const name = [command, ...args].join(' ');
          const bin =
            command === 'node'
              ? process.execPath
              : command === 'bash'
                ? 'bash'
                : `node_modules/.bin/${command}`;
          const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
          let output = '';
          child.stdout.on('data', (/** @type {Buffer} */ d) => (output += d));
          child.stderr.on('data', (/** @type {Buffer} */ d) => (output += d));
          child.on('close', (code) => resolve({ name, code, output }));
        })
      ),
  ),
);
for (const r of results) {
  console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${r.name}`);
  if (r.code !== 0) console.log(r.output);
}
process.exit(results.every((r) => r.code === 0) ? 0 : 1);
