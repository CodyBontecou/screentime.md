/** ScrawlKit setup links (`screentimescrawl://scrawl?…`, docs/scrawl.md) are handled natively in
 * development builds. Keep the router from treating them as a route.
 * @param {{ path: string, initial: boolean }} event
 * @returns {string | null} */
export function redirectSystemPath({ path, initial }) {
  if (/^screentimescrawl:/i.test(path)) return initial ? '/' : null;
  return path;
}
