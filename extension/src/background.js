import { startExtension } from './lib/runtime.js';

const api = /** @type {typeof chrome} */ (
  /** @type {{browser?:unknown}} */ (globalThis).browser ?? globalThis.chrome
);
startExtension(api, { fetch: (input, init) => fetch(input, init), now: () => Date.now() });
