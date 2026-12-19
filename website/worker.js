/**
 * screentime.md site.
 *
 * Runs before static assets (run_worker_first) so it can:
 * - send http:// and www. requests to https://screentime.md;
 * - serve ./public, with a real 404 for anything else.
 *
 * This domain used to pass unknown paths through to time.md (timemd.app), whose homepage
 * answered 200 with a timemd.app canonical, so Search Console saw those URLs as duplicates.
 * No released time.md build calls screentime.md (3.0.0-3.0.7 use timemd.app; 2.x used
 * GitHub for updates), so nothing is passed through any more.
 */

const CANONICAL_ORIGIN = 'https://screentime.md';

/**
 * Google Search Console ownership file for https://screentime.md/ (verified by isobot's
 * service account). Served here, not from ./public, because static assets redirect
 * `*.html` to the extensionless path and Google needs a 200 at this exact URL.
 */
const GOOGLE_VERIFICATION_FILE = 'google51d51e96503b10f8.html';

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
