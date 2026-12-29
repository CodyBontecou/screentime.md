## Demo mode

iOS gives Screen Time data only to apps in the EU, and Android needs Usage Access. A phone that can't provide data (`limited`, `unavailable`, `denied`) has nothing to show, which includes App Review outside the EU. Demo mode shows fictional usage so anyone can see what the app does.

It is offered only while this phone can't read its own usage: from the onboarding Screen Time step and paywall ("Try demo data") and from the empty Today and Trends. It is never offered when real data is available, and it turns itself off when real data becomes available (for example after Usage Access is granted). It is off in sample builds, which have their own fictional data.

The data comes from `core/sample.js` (the same fictional names), generated on demand by `client/demo.js`. Demo state is in memory only: it is not in the database and is gone when the app restarts.

Isolation rules. Demo records never:

- reach the export folder, endpoint or vault. Export shows the note preview built from demo data; the write buttons are disabled with a line saying so.
- go to the sync folder or screentime.md Cloud.
- show in the widget.
- trigger goals, the weekly summary or notifications.
- mix into "All devices" with real data. Demo hides the device switcher and the sync folder's other devices.

How this is enforced: demo records carry `demo: true` (`core/demo.js`). They are produced only by `client/demo.js` and read only by the views (`useDays`). Exports, sync, goals and the widget read through `readRange`/`loadDays`, which only ever read the OS. On top of that, `serializeDeviceDay` (sync folder) and `sealFile` (Cloud upload) refuse demo records, the export read refuses them, and the widget update is skipped while demo is on. `scripts/verify-demo.js` checks all of this.

Purchases, the paywall and the entitlement are untouched: demo never grants Pro, and the hard paywall has no close button. Before setup is finished, and without Pro, demo shows Today and Trends only; with Pro it shows all tabs. A banner, "Demo data, not your usage", with **Exit demo**, stays on every screen while demo is on. Exit demo returns to the real state: the empty Today and Trends, or onboarding when setup isn't finished.
