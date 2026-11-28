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

// ---- icons: a dark rounded square with a white clock, drawn with 4x4 supersampling ----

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

/** @param {number} px @param {number} py @param {number} ax @param {number} ay @param {number} bx @param {number} by */
function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Coverage of the white clock and of the dark tile at a point in a 24-unit icon box.
 * @param {number} u @param {number} v */
function shade(u, v) {
  const r = 5.5;
  const qx = Math.max(Math.abs(u - 12) - (12 - r), 0);
  const qy = Math.max(Math.abs(v - 12) - (12 - r), 0);
  if (Math.hypot(qx, qy) > r) return 0;
  // Clock drawn in its own 24-unit viewBox, scaled to 15/24 of the tile and centered.
  const k = 24 / 15;
  const x = (u - 4.5) * k,
    y = (v - 4.5) * k;
  const half = 1.3;
  const ring = Math.abs(Math.hypot(x - 12, y - 12) - 9) < half;
  const hand =
    segmentDistance(x, y, 12, 7, 12, 12) < half || segmentDistance(x, y, 12, 12, 15, 14) < half;
  return ring || hand ? 2 : 1;
}

/** @param {number} size */
export function iconPng(size) {
  const rows = [];
  const S = 4;
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let px = 0; px < size; px++) {
      let tile = 0,
        white = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const s = shade(((px + (sx + 0.5) / S) / size) * 24, ((py + (sy + 0.5) / S) / size) * 24);
          if (s > 0) tile++;
          if (s === 2) white++;
        }
      }
      const alpha = tile / (S * S);
      const w = tile ? white / tile : 0;
      const channel = Math.round(0x17 + (0xff - 0x17) * w);
      row.set([channel, channel, channel, Math.round(alpha * 255)], 1 + px * 4);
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
