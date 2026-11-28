import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Draws the clock mark (the same as the phone app and the designs) with no image tools:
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

/** Distance from point p to segment a–b. @param {number[]} p @param {number[]} a @param {number[]} b */
function segment(p, a, b) {
  const [px = 0, py = 0] = p,
    [ax = 0, ay = 0] = a,
    [bx = 0, by = 0] = b;
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Coverage (0..1) of the clock stroke at unit coordinates (-1..1). @param {number} x @param {number} y @param {number} w */
function clock(x, y, w) {
  const ring = Math.abs(Math.hypot(x, y) - 0.75);
  const hands = Math.min(segment([x, y], [0, 0], [0, -0.42]), segment([x, y], [0, 0], [0.3, 0.2]));
  return Math.min(ring, hands) <= w / 2 ? 1 : 0;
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
    clock(x * 1.08, y * 1.08, 0.2) ? [0, 0, 0, 255] : [0, 0, 0, 0],
  );
  writeFileSync(join(out, name), png(size, rgba));
}

// App icon: macOS-style rounded square, dark ground, light clock.
const icon = render(1024, (x, y) => {
  const r = 0.36,
    half = 0.82;
  const qx = Math.max(Math.abs(x) - (half - r), 0),
    qy = Math.max(Math.abs(y) - (half - r), 0);
  if (Math.hypot(qx, qy) > r) return [0, 0, 0, 0];
  return clock(x * 1.55, y * 1.55, 0.16) ? [250, 250, 250, 255] : [23, 23, 23, 255];
});
writeFileSync(join(out, 'icon.png'), png(1024, icon));
console.log('icons written to build/');
