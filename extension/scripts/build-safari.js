import { cpSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './build.js';

/** Build dist/safari and copy it into the Xcode wrapper's extension resources.
 * The wrapper was generated once with `xcrun safari-web-extension-converter` (see README).
 * Folders (core, lib, icons) are folder references, so their contents sync automatically; a
 * new top-level file must also be added to the Xcode project, which this script checks. */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const app = 'screentime.md for Safari';
const projectDir = join(root, 'safari', app);
const resources = join(projectDir, `${app} Extension`, 'Resources');
const projectFile = join(projectDir, `${app}.xcodeproj`, 'project.xcproj');

if (!existsSync(projectFile)) {
  console.error(`No Xcode project at ${projectFile}. Generate it first (see README).`);
  process.exit(1);
}

const [out] = build(['safari']);
if (!out) throw new Error('safari build produced nothing');
rmSync(resources, { recursive: true, force: true });
cpSync(out, resources, { recursive: true });

const project = readFileSync(projectFile, 'utf8');
const missing = readdirSync(out).filter((name) => !project.includes(`"Resources/${name}"`));
if (missing.length) {
  console.error(
    `Not in the Xcode project's extension resources: ${missing.join(', ')}. Add them in Xcode ` +
      'or regenerate the wrapper with safari-web-extension-converter --force.',
  );
  process.exit(1);
}
console.log(`copied ${out} -> ${resources}`);
