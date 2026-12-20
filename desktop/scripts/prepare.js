import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Copy the dependency-free shared core into the app (packaged apps can't import outside
 * their folder) and build the native front-app helper when its source is newer. */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shared = join(root, 'shared', 'core');
rmSync(shared, { recursive: true, force: true });
mkdirSync(shared, { recursive: true });
cpSync(join(root, '..', 'core'), shared, {
  recursive: true,
  filter: (src) => !src.endsWith('jsconfig.json'),
});

const source = join(root, 'native', 'frontmost.swift');
const binary = join(root, 'build', 'native', 'frontmost');
// The helper is macOS-only (swiftc, lipo). Elsewhere (a Linux CI runner) only the shared core is
// prepared; packaging the Mac app happens on a Mac.
if (process.platform !== 'darwin') console.log('skipped the native helper: not macOS');
else if (!existsSync(binary) || statSync(binary).mtimeMs < statSync(source).mtimeMs) {
  mkdirSync(dirname(binary), { recursive: true });
  const archs = ['arm64', 'x86_64'].map((arch) => {
    const out = `${binary}-${arch}`;
    execFileSync('swiftc', ['-O', '-target', `${arch}-apple-macos12`, source, '-o', out], {
      stdio: 'inherit',
    });
    return out;
  });
  execFileSync('lipo', ['-create', ...archs, '-output', binary], { stdio: 'inherit' });
  for (const a of archs) rmSync(a);
}
console.log('prepared shared core');
