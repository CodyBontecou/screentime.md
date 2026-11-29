/**
 * screentime.md site.
 *
 * Static files in ./public are served first (Workers static assets). Any other
 * path goes to time.md, which used this domain before: shipped time.md Mac
 * builds still call /appcast.xml, /api/* and /myself-claim.* here.
 */

const TIME_MD_ORIGIN = 'https://timemd.app';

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
    const target = new URL(url.pathname + url.search, TIME_MD_ORIGIN);
    return fetch(new Request(target, request), { redirect: 'manual' });
  },
};
