/**
 * screentime.md site.
 *
 * Runs before static assets (run_worker_first) so it can:
 * - pass time.md's legacy paths through to time.md, which used this domain before:
 *   shipped time.md Mac builds still call /appcast.xml, /api/* and /myself-claim.* here;
 * - send http:// and www. requests for the site itself to https://screentime.md;
 * - serve ./public, with a real 404 for anything else. Before, every unknown path was
 *   proxied to time.md, whose homepage answered 200 with a timemd.app canonical, so
 *   Search Console saw those URLs as duplicates.
 */

const TIME_MD_ORIGIN = 'https://timemd.app';
const CANONICAL_ORIGIN = 'https://screentime.md';

/**
 * Google Search Console ownership file for https://screentime.md/ (verified by isobot's
 * service account). Served here, not from ./public, because static assets redirect
 * `*.html` to the extensionless path and Google needs a 200 at this exact URL.
 */
const GOOGLE_VERIFICATION_FILE = 'google51d51e96503b10f8.html';

/**
 * Paths shipped time.md builds call on this domain; they keep working on any host and scheme.
 * @param {string} pathname
 */
export function isTimeMdLegacyPath(pathname) {
  return (
    pathname === '/appcast.xml' ||
    pathname.startsWith('/api/') ||
    pathname.startsWith('/myself-claim.')
  );
}

const NOT_FOUND_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Page not found · screentime.md</title><link rel="stylesheet" href="/styles.css"></head><body><main style="max-width:40rem;margin:4rem auto;padding:0 1.5rem"><h1>Page not found</h1><p>This page doesn't exist. <a href="/">Go to screentime.md</a>.</p></main></body></html>`;

/** @typedef {{ ASSETS: { fetch(request: Request): Promise<Response> } }} Env */

export default {
  /**
   * @param {Request} request
   * @param {Env} env
   * @returns {Promise<Response>}
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (isTimeMdLegacyPath(url.pathname)) {
      const target = new URL(url.pathname + url.search, TIME_MD_ORIGIN);
      return fetch(new Request(target, request), { redirect: 'manual' });
    }
    if (url.protocol !== 'https:' || url.hostname !== 'screentime.md') {
      return Response.redirect(CANONICAL_ORIGIN + url.pathname + url.search, 301);
    }
    if (url.pathname === `/${GOOGLE_VERIFICATION_FILE}`) {
      return new Response(`google-site-verification: ${GOOGLE_VERIFICATION_FILE}`, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 404) return asset;
    return new Response(request.method === 'HEAD' ? null : NOT_FOUND_HTML, {
      status: 404,
      headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' },
    });
  },
};
