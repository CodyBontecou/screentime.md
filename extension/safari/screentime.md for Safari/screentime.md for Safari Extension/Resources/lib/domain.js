const HOSTNAME = /^[a-z0-9.-]{1,253}$/;

/** Bridge form of a hostname: lowercase punycode, no trailing dot, no leading "www.".
 * @param {string} hostname @returns {string|null} */
function clean(hostname) {
  let host = hostname.toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  return HOSTNAME.test(host) && !host.startsWith('.') ? host : null;
}

/** Return the domain of an http(s) page, or null for any other page (browser pages, files,
 * extension pages). Paths, queries and titles are never kept.
 * @param {string|undefined} url @returns {string|null} */
export function domainOf(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return clean(parsed.hostname);
  } catch {
    return null;
  }
}

/** Normalize a site typed by the user ("GitHub.com", "https://github.com/x") or sent by the
 * desktop app. @param {string} value @returns {string|null} */
export function normalizeDomain(value) {
  const text = value.trim();
  if (!text) return null;
  return domainOf(text.includes('://') ? text : `https://${text}`);
}

/** True when `domain` is one of `rules` or a subdomain of one.
 * @param {string} domain @param {Iterable<string>} rules */
export function matchesAny(domain, rules) {
  for (const rule of rules) if (domain === rule || domain.endsWith(`.${rule}`)) return true;
  return false;
}
