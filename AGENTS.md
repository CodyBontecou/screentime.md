# Working in screentime.md

Keep application and tooling source in plain JavaScript, using JSDoc where a function boundary needs a type. Strict `checkJs` checks the `.js` files without emitting code.

## Finish each change

1. Make the smallest change that solves the request.
2. Run `npm run format`, then `npm run check`. You are done only when the check exits with code 0.

Keep `core/` free of dependencies. It must not use React Native, Node or browser APIs, and must have no side effects. `core/jsconfig.json` type-checks it without environment types. Keep I/O in `client/` and `modules/`.

All screen-time data stays on the user's devices. The only way usage records leave a device is screentime.md Cloud, which the user turns on: end-to-end encrypted, the server never gets a key or plaintext (`docs/cloud-sync.md`). The one other upload is the myself.md destination the user adds and signs in to (`docs/myselfmd.md`): only this device's own device-day files, for the days its automations send. Do not add any other network upload of usage records.

Native directories are generated from `app.json`. Configure them through Expo instead of editing generated files. Read the Expo major version in `package.json` and use the matching docs at `https://docs.expo.dev/versions/v<major>.0.0/`. Use `npx expo install` for dependencies.
