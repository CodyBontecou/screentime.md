/** 32-bit FNV-1a over a string, seeded so four runs give 128 independent-looking bits.
 * @param {string} text @param {number} seed */
function fnv1a(text, seed) {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** Stable UUID-shaped id for a session. The same browser, domain and start always give the
 * same id, so the desktop app replaces a re-sent session instead of counting it twice.
 * @param {string} browser @param {string} domain @param {number} startMs */
export function sessionId(browser, domain, startMs) {
  const text = `${browser}|${domain}|${startMs}`;
  const hex = [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f]
    .map((seed) => fnv1a(text, seed).toString(16).padStart(8, '0'))
    .join('');
  // Version 8 (custom) and the RFC 4122 variant bits.
  const variant = ((parseInt(hex.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}
