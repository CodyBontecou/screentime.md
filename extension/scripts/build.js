import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

/** Build dist/<browser> for each target. Plain file copies: no bundler, no runtime deps. */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'src');
const repoCore = resolve(root, '..', 'core');
/** Shared core modules the extension runs unchanged. */
const CORE_FILES = ['focus-sessions.js', 'collections.js'];
export const TARGETS = /** @type {const} */ (['chrome', 'firefox', 'safari']);
const ICON_SIZES = [16, 32, 48, 128];
const BRIDGE_ORIGIN = 'http://127.0.0.1:47615/*';

/** @typedef {typeof TARGETS[number]} Target */

/** @param {Target} target @param {string} version */
export function manifest(target, version) {
  const icons = Object.fromEntries(ICON_SIZES.map((s) => [String(s), `icons/icon-${s}.png`]));
  /** @type {Record<string, unknown>} */
  const base = {
    manifest_version: 3,
    name: 'screentime.md',
    short_name: 'screentime.md',
    version,
    description:
      'Free. Counts time on each site (domain only) and sends it to the screentime.md app on this computer.',
    icons,
    action: { default_title: 'screentime.md', default_popup: 'popup.html', default_icon: icons },
    permissions: ['tabs', 'idle', 'storage', 'alarms'],
    host_permissions: [BRIDGE_ORIGIN],
    incognito: 'not_allowed',
  };
  if (target === 'chrome') {
    return {
      ...base,
      minimum_chrome_version: '116',
      background: { service_worker: 'background.js', type: 'module' },
    };
  }
  if (target === 'firefox') {
    return {
      ...base,
      background: { scripts: ['background.js'], type: 'module' },
      browser_specific_settings: {
        gecko: {
          id: 'extension@screentime.md',
          strict_min_version: '115.0',
          data_collection_permissions: { required: ['none'] },
        },
      },
    };
  }
  // Safari has no idle API and no "incognito" key (the converter flags both). It only exposes
  // tab URLs for sites the user grants, so it asks for all sites; the extension still reads
  // nothing but the hostname and injects no scripts.
  const { incognito: _incognito, ...safari } = base;
  return {
    ...safari,
    permissions: ['tabs', 'storage', 'alarms'],
    background: { service_worker: 'background.js', type: 'module' },
    host_permissions: [BRIDGE_ORIGIN, '<all_urls>'],
  };
}

/** @param {string} from @param {string} to */
function copyDir(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const a = join(from, entry.name);
    const b = join(to, entry.name);
    if (entry.isDirectory()) copyDir(a, b);
    else copyFileSync(a, b);
  }
}

/** Copy the shared core modules, refusing ones that import outside the copied set. */
function copyCore(/** @type {string} */ out) {
  const dir = join(out, 'core');
  mkdirSync(dir, { recursive: true });
  for (const file of CORE_FILES) {
    const text = readFileSync(join(repoCore, file), 'utf8');
    for (const [, spec] of text.matchAll(
      /^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gm,
    )) {
      const name = spec?.replace(/^\.\//, '') ?? '';
      if (!spec?.startsWith('./') || !CORE_FILES.includes(name)) {
        throw new Error(`core/${file} imports ${spec}; add it to CORE_FILES in scripts/build.js`);
      }
    }
    writeFileSync(join(dir, file), text);
  }
}

// ---- icons: a dark rounded square with the "day in bars" mark, drawn with 4x4 supersampling ----

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** @param {Buffer} buf */
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = (CRC[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {string} type @param {Buffer} data */
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Bars as [x, top, height, kind] in a 24-unit box, bottoms on one line. Large icons show the
 * phone icon's day as 12 two-hour bars (the first three with no records, as grey stubs); 16 and
 * 32 px show five bars so each stays at least a pixel wide. */
const DAY = /** @type {[number, number, number, number][]} */ (
  [null, null, null, 43, 287, 165, 308, 179, 222, 430, 480, 129].map((h, i) => {
    const k = 24 / 1024;
    return h === null
      ? [(158 + 60 * i) * k, 740 * k, 20 * k, 0]
      : [(158 + 60 * i) * k, (760 - h) * k, h * k, i === 10 ? 2 : 1];
  })
);
const SMALL = /** @type {[number, number, number, number][]} */ ([
  [4.3, 16.8, 1.2, 0],
  [7.9, 11.8, 6.2, 1],
  [11.5, 8.6, 9.4, 1],
  [15.1, 5.4, 12.6, 2],
  [18.7, 13, 5, 1],
]);
/** Tile, unknown stub, observed bar, "now" bar. */
const PALETTE = [
  [0x17, 0x17, 0x17],
  [0x3d, 0x3d, 0x3d],
  [0x00, 0x6b, 0xff],
  [0x5a, 0xa2, 0xff],
];

/** Palette index at a point in a 24-unit icon box, or -1 outside the tile.
 * @param {number} u @param {number} v @param {boolean} small */
function shade(u, v, small) {
  const r = 5.5;
  const qx = Math.max(Math.abs(u - 12) - (12 - r), 0);
  const qy = Math.max(Math.abs(v - 12) - (12 - r), 0);
  if (Math.hypot(qx, qy) > r) return -1;
  const w = small ? 2.4 : 48 / (1024 / 24);
  for (const [x, y, h, kind] of small ? SMALL : DAY) {
    const rr = Math.min(w / 2, h / 2, small ? 0.9 : 0.28);
    const dx = Math.max(Math.abs(u - (x + w / 2)) - (w / 2 - rr), 0);
    const dy = Math.max(Math.abs(v - (y + h / 2)) - (h / 2 - rr), 0);
    if (Math.hypot(dx, dy) <= rr) return kind + 1;
  }
  return 0;
}

/** @param {number} size */
export function iconPng(size) {
  const rows = [];
  const S = 4;
  const small = size <= 32;
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let px = 0; px < size; px++) {
      let tile = 0;
      const rgb = [0, 0, 0];
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const s = shade(
            ((px + (sx + 0.5) / S) / size) * 24,
            ((py + (sy + 0.5) / S) / size) * 24,
            small,
          );
          if (s < 0) continue;
          tile++;
          const c = PALETTE[s] ?? [0, 0, 0];
          for (let i = 0; i < 3; i++) rgb[i] = (rgb[i] ?? 0) + (c[i] ?? 0);
        }
      }
      const alpha = tile / (S * S);
      const avg = rgb.map((c) => (tile ? Math.round(c / tile) : 0));
      row.set([...avg, Math.round(alpha * 255)], 1 + px * 4);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** @param {readonly Target[]} [targets] @returns {string[]} output folders */
export function build(targets = TARGETS) {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const icons = ICON_SIZES.map((size) => /** @type {const} */ ([size, iconPng(size)]));
  return targets.map((target) => {
    const out = join(root, 'dist', target);
    rmSync(out, { recursive: true, force: true });
    copyDir(src, out);
    copyCore(out);
    writeFileSync(
      join(out, 'lib', 'target.js'),
      `/** @type {'chrome'|'firefox'|'safari'} */\nexport const TARGET = '${target}';\n`,
    );
    mkdirSync(join(out, 'icons'), { recursive: true });
    for (const [size, png] of icons) writeFileSync(join(out, 'icons', `icon-${size}.png`), png);
    writeFileSync(
      join(out, 'manifest.json'),
      `${JSON.stringify(manifest(target, version), null, 2)}\n`,
    );
    return out;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const requested = process.argv.slice(2);
  const targets = requested.length ? TARGETS.filter((t) => requested.includes(t)) : [...TARGETS];
  for (const out of build(targets)) console.log(`built ${out}`);
}
