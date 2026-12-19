// Renders the store frames in frames/ to out/ at each store's exact pixel size.
// node store/screenshots/render.mjs   (headless Chrome; CHROME_PATH to override; Geist loads from Google Fonts)
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const chrome =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** Frames in upload order, per store folder in out/. */
const sets = /** @type {Record<string, string[]>} */ ({
  'app-store/iphone-6.9': ['Main', 'iPhone2', 'iPhone3', 'iPhone4', 'iPhone5', 'iPhone6'],
  'app-store/ipad-13': ['iPad', 'iPad2', 'iPad3', 'iPad4'],
  'mac-app-store/desktop': ['Mac', 'Mac2', 'Mac3', 'Mac4'],
  'mac-app-store/safari': ['MacSafari', 'MacSafari2', 'MacSafari3'],
  'google-play/phone': ['PlayPhone', 'Play2', 'Play3', 'Play4', 'Play5', 'Play6'],
  'google-play/feature-graphic': ['PlayFeature'],
  'chrome-web-store': ['Chrome', 'Chrome2', 'Chrome3'],
  'edge-add-ons': ['Edge', 'Edge2', 'Edge3'],
  'firefox-add-ons': ['Firefox', 'Firefox2', 'Firefox3'],
});

const canvas = JSON.parse(readFileSync(join(here, 'frames/canvas.json'), 'utf8'));
/** @type {Record<string, string>} Canvas image blob id → repo path. */
const blobs = JSON.parse(readFileSync(join(here, 'frames/blobs.json'), 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'store-frames-'));
const profile = join(tmp, 'profile');

for (const [dir, frames] of Object.entries(sets)) {
  mkdirSync(join(here, 'out', dir), { recursive: true });
  frames.forEach((name, i) => {
    const src = readFileSync(join(here, 'frames', `${name}.dc.html`), 'utf8');
    const head = src.match(/<helmet>([\s\S]*?)<\/helmet>/)?.[1] ?? '';
    const body = (src.match(/<\/helmet>([\s\S]*?)<\/x-dc>/)?.[1] ?? '').replace(
      /\/_blob\/([0-9a-f]{32})/g,
      (_, /** @type {string} */ id) => {
        if (!blobs[id]) throw new Error(`${name}: unknown image ${id}`);
        return 'file://' + join(root, blobs[id]);
      },
    );
    const { w, h } = canvas.boards[`${name}.dc.html`];
    const html = join(tmp, `${name}.html`);
    writeFileSync(html, `<!doctype html><meta charset=utf-8>${head}${body}`);
    const file =
      dir === 'google-play/feature-graphic'
        ? 'feature-graphic.png'
        : `${String(i + 1).padStart(2, '0')}.png`;
    execFileSync(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--allow-file-access-from-files',
        '--force-device-scale-factor=1',
        '--virtual-time-budget=6000',
        `--user-data-dir=${profile}`,
        `--window-size=${w},${h}`,
        `--screenshot=${join(here, 'out', dir, file)}`,
        'file://' + html,
      ],
      { stdio: 'ignore' },
    );
    console.log(`${dir}/${file}  ${w}×${h}`);
  });
}
rmSync(tmp, { recursive: true, force: true });
