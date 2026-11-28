/** Display names shared by every screentime.md app. Identifiers never change (they join records
 * across days and devices); only what people see does. */

/** Name an app the OS left unnamed (Screen Time sometimes reports only a bundle ID). Aliases
 * are set by the user per identifier and win over everything else.
 * @param {string} identifier @param {string} name @param {Record<string,string>} [aliases] */
export function displayName(identifier, name, aliases) {
  const alias = aliases?.[identifier]?.trim();
  if (alias) return alias.slice(0, 80);
  return name;
}

/** True when the name is only an identifier (no OS label and no built-in name), so the UI can
 * offer "Name this app". @param {string} identifier @param {string} name */
export function unnamed(identifier, name) {
  return name === identifier && /^[a-z0-9-]+(\.[A-Za-z0-9-]+){2,}$/i.test(identifier);
}

/** Validate an aliases map read from storage. @param {unknown} value @returns {Record<string,string>} */
export function parseAliases(value) {
  /** @type {Record<string,string>} */
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value).slice(0, 500))
    if (k.length <= 512 && typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 80);
  return out;
}

const mobilePrefix = /^(www\d?|m|mobile|amp)\./;

/** One name per site: lower case, without `www.`/`m.`/`mobile.`/`amp.` and a trailing dot.
 * Other subdomains stay (news.ycombinator.com and ycombinator.com are different places).
 * @param {string} domain */
export function siteName(domain) {
  let d = domain.trim().toLowerCase().replace(/\.$/, '');
  while (mobilePrefix.test(d) && d.split('.').length > 2) d = d.replace(mobilePrefix, '');
  return d;
}

/** Ad, tracking and measurement hosts that load inside apps and pages. Screen Time reports them
 * as "websites" though nobody visited them. Matched on the domain and its subdomains. */
const adHosts = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'imasdk.googleapis.com',
  'pagead2.googlesyndication.com',
  'google-analytics.com',
  'googletagmanager.com',
  'googletagservices.com',
  'app-measurement.com',
  'adservice.google.com',
  'amazon-adsystem.com',
  'adnxs.com',
  'adsrvr.org',
  'criteo.com',
  'criteo.net',
  'taboola.com',
  'outbrain.com',
  'scorecardresearch.com',
  'moatads.com',
  'applovin.com',
  'applvn.com',
  'unityads.unity3d.com',
  'ads.yahoo.com',
  'adcolony.com',
  'chartboost.com',
  'vungle.com',
  'inmobi.com',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'casalemedia.com',
  'smartadserver.com',
  'branch.io',
  'app.link',
  'adjust.com',
  'appsflyer.com',
  'facebook.net',
  'ads-twitter.com',
  'analytics.tiktok.com',
];

/** @param {string} domain */
export function isAdDomain(domain) {
  const d = siteName(domain);
  return adHosts.some((h) => d === h || d.endsWith(`.${h}`));
}
