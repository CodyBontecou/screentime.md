/**
 * screentime.md site.
 *
 * Static files in ./public are served first (Workers static assets). Any other
 * path goes to time.md, which used this domain before: shipped time.md Mac
 * builds still call /appcast.xml, /api/* and /myself-claim.* here.
 */

const TIME_MD_ORIGIN = 'https://timemd.app';

/**
 * Google Search Console ownership file for https://screentime.md/ (verified by isobot's
 * service account). Served here, not from ./public, because static assets redirect
 * `*.html` to the extensionless path and Google needs a 200 at this exact URL.
 */
const GOOGLE_VERIFICATION_FILE = 'google51d51e96503b10f8.html';

/** @typedef {{ ASSETS: { fetch(request: Request): Promise<Response> } }} Env */

export default {
  /**
   * Runs only when no static file matched the request.
   * @param {Request} request
   * @param {Env} _env
   * @returns {Promise<Response>}
   */
  async fetch(request, _env) {
    const url = new URL(request.url);
    if (url.pathname === `/${GOOGLE_VERIFICATION_FILE}`) {
      return new Response(`google-site-verification: ${GOOGLE_VERIFICATION_FILE}`, {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    const target = new URL(url.pathname + url.search, TIME_MD_ORIGIN);
    return fetch(new Request(target, request), { redirect: 'manual' });
  },
};
