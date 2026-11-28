import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Draws the "day in bars" mark (the same as the phone app and the designs) with no image tools:
 * a template tray icon for the menu bar and a 1024 px app icon. */
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'build');
mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
/** @param {Buffer} buf */
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
/** @param {string} type @param {Buffer} data */
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
/** @param {number} size @param {Uint8Array} rgba */
const png = (size, rgba) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};

/** The "day in bars" mark, in the 1024 px app-icon box: one day as 12 two-hour bars, the first
 * three with no records (short grey stubs). Each bar is [x, top, height, kind]. */
const DAY = /** @type {[number, number, number, 'unknown'|'observed'|'now'][]} */ (
  [null, null, null, 43, 287, 165, 308, 179, 222, 430, 480, 129].map((h, i) =>
    h === null
      ? [158 + 60 * i, 740, 20, 'unknown']
      : [158 + 60 * i, 760 - h, h, i === 10 ? 'now' : 'observed'],
  )
);
/** The same mark cut to five bars for the 16/32 px menu-bar icon, in a 24-unit box. */
const SMALL = /** @type {[number, number, number, 'unknown'|'observed'|'now'][]} */ ([
  [1.5, 18.5, 1.5, 'unknown'],
  [6, 12, 8, 'observed'],
  [10.5, 8, 12, 'observed'],
  [15, 4, 16, 'now'],
  [19.5, 13, 7, 'observed'],
]);

/** Whether (u, v) falls in a rounded rectangle. @param {number} u @param {number} v
 * @param {number} x @param {number} y @param {number} w @param {number} h @param {number} r */
function inRounded(u, v, x, y, w, h, r) {
  const qx = Math.max(Math.abs(u - (x + w / 2)) - (w / 2 - r), 0),
    qy = Math.max(Math.abs(v - (y + h / 2)) - (h / 2 - r), 0);
  return Math.hypot(qx, qy) <= r;
}

/** The bar kind at (u, v) in the 1024 px box, or null. @param {number} u @param {number} v */
function dayBar(u, v) {
  for (const [x, y, h, kind] of DAY)
    if (inRounded(u, v, x, y, 48, h, kind === 'unknown' ? 10 : 12)) return kind;
  return null;
}

/** Whether (u, v) in a 24-unit box hits the small mark. @param {number} u @param {number} v */
function smallBar(u, v) {
  return SMALL.some(([x, y, h]) => inRounded(u, v, x, y, 3, h, 1.2));
}

/** @param {number} size @param {(x:number,y:number)=>[number,number,number,number]} paint */
function render(size, paint) {
  const rgba = new Uint8Array(size * size * 4);
  const ss = 4;
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const x = ((px + (sx + 0.5) / ss) / size) * 2 - 1,
            y = ((py + (sy + 0.5) / ss) / size) * 2 - 1;
          const c = paint(x, y);
          const a = c[3] / 255;
          for (let i = 0; i < 3; i++) acc[i] = (acc[i] ?? 0) + (c[i] ?? 0) * a;
          acc[3] = (acc[3] ?? 0) + a;
        }
      const o = (py * size + px) * 4;
      const alpha = (acc[3] ?? 0) / (ss * ss);
      for (let i = 0; i < 3; i++)
        rgba[o + i] = alpha ? Math.round((acc[i] ?? 0) / (acc[3] ?? 1)) : 0;
      rgba[o + 3] = Math.round(alpha * 255);
    }
  return rgba;
}

for (const [size, name] of /** @type {[number,string][]} */ ([
  [16, 'trayTemplate.png'],
  [32, 'trayTemplate@2x.png'],
])) {
  const rgba = render(size, (x, y) =>
    smallBar((x + 1) * 12, (y + 1) * 12) ? [0, 0, 0, 255] : [0, 0, 0, 0],
  );
  writeFileSync(join(out, name), png(size, rgba));
}

// App icon: macOS-style rounded square, dark ground, the phone icon's bars.
/** @type {Record<string, [number, number, number, number]>} */
const COLORS = {
  unknown: [61, 61, 61, 255],
  observed: [0, 107, 255, 255],
  now: [90, 162, 255, 255],
};
const icon = render(1024, (x, y) => {
  const r = 0.36,
    half = 0.82;
  const qx = Math.max(Math.abs(x) - (half - r), 0),
    qy = Math.max(Math.abs(y) - (half - r), 0);
  if (Math.hypot(qx, qy) > r) return [0, 0, 0, 0];
  const kind = dayBar(((x / half + 1) / 2) * 1024, ((y / half + 1) / 2) * 1024);
  return kind ? (COLORS[kind] ?? [23, 23, 23, 255]) : [23, 23, 23, 255];
});
writeFileSync(join(out, 'icon.png'), png(1024, icon));
console.log('icons written to build/');
