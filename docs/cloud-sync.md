# screentime.md Cloud

An optional way to sync devices without a shared folder. Like everything in the apps, it needs Pro
(the apps are a free download with a hard paywall). The folder sync in
[sync-and-bridge.md](sync-and-bridge.md) keeps working; a device uses one or the other.

The server is end-to-end blind: every device in a sync group holds the same 32-byte **sync key**,
and everything the server stores is derived from it or sealed with it. The server never sees a
device name, a date, an app, a site or a minute of usage. There is no account, email or password.

## How it fits

The files are exactly the sync folder's files (`devices/<id>/<date>.json`, `settings/<id>.json`).
With cloud sync on, each device's sync folder is a private mirror:

| Device | Mirror folder                                      | Sync key                    |
| ------ | -------------------------------------------------- | --------------------------- |
| iPhone | `Documents/.cloud-sync/` (hidden from Files)       | Keychain (this device only) |
| Mac    | `<app data>/cloud-sync/`, index `cloud-index.json` | `safeStorage` (Keychain)    |

Each pass (`core/cloud.js` `runMirror`) uploads this device's files that changed since the last
upload and downloads every other device's files that changed on the server. A device still writes
only its own files, so nothing ever merges, and the existing readers (`client/devices.js`,
`desktop/main/devices.js`) read the mirror like any sync folder.

When passes run:

- Mac: every minute (after today's file is written) and from Devices & sync › Sync now.
- iPhone: after each sync write (app opened, background task, Sync now), and every minute while
  the app is in front, to fetch the other devices' newest files.

## Keys

All derived from the sync key `K` with HKDF-Expand (HMAC-SHA256, one block):

| Name    | Derivation                              | Used for                                |
| ------- | --------------------------------------- | --------------------------------------- |
| `group` | `base32(HMAC(K, "… group" ‖ 1))[0..26]` | Group id on the server                  |
| `token` | `base32(HMAC(K, "… auth" ‖ 1))`         | Bearer token; the server keeps sha256   |
| `data`  | `HMAC(K, "… data" ‖ 1)`                 | AES-256-GCM key for paths and file text |
| `name`  | `HMAC(K, "… name" ‖ 1)`                 | `hid = base32(HMAC(name, path))[0..26]` |

(`…` is `screentime.md cloud v1`.) Sealed values are `0x01 ‖ nonce(12) ‖ ciphertext ‖ tag(16)`,
with AAD `meta:<hid>` for the sealed path and `data:<hid>` for the file text. A reader accepts a
listing entry only when its sealed path decrypts, is a sync path, and hashes back to its `hid`, so
the server can't relabel one device's file as another's.

Crypto comes from the host: `node:crypto` WebCrypto on the Mac, `expo-crypto` (native AES-GCM,
SHA-256) on the phone. HMAC and HKDF are built in `core/cloud.js` on the host's SHA-256.

## Adding a device

- **Pairing code** (Add a device): 16 characters, `XXXX-XXXX-XXXX-XXXX` (80 bits), valid once
  for 15 minutes. The device that shows it uploads `K` sealed with `sha256("… pair key " ‖ code)`
  under the lookup id `sha256("… pair id " ‖ code)`. The joining device types the code, claims
  the sealed key (the server deletes it on claim) and opens it. 80 bits make guessing the code
  from the sealed copy impractical, even for the server.
- **Recovery key**: `K` plus a 2-byte checksum, 55 characters in groups of five. It's shown when a
  group is started and on request. Typing it in the join field works like a code. It is the only
  way back in after losing every device.

## Pro on the server

Starting a group takes a current Pro purchase, and the server checks it with the store that sold
it (`cloud/stores.js`):

- **Apple** (iPhone and the Mac App Store app, one Universal Purchase): the app sends a
  transaction id (`expo-iap` on the phone; on the Mac, the id Electron's StoreKit bridge reported
  when Pro was bought or restored). The server asks the App Store Server API about it: a lifetime
  purchase counts unless refunded, a subscription counts until its newest renewal ends (billing
  grace included). Production first, then the sandbox (TestFlight, App Review). Production
  answers 401 for an app that isn't on the App Store yet; the server then tries the sandbox, logs
  an error and adds `x-store-warning: apple-production-401` to the response, which fails the
  deploy smoke test (see below), since after launch it means the key is broken.
- **Google Play**: the app sends the purchase token and product id; the server asks the Play
  Developer API (`subscriptionsv2` for subscriptions, `products` for lifetime).

Sandbox and test purchases cost nothing: App Store sandbox (TestFlight, App Review, Xcode) and
Play license testers' purchases (`purchaseType` 0, or `testPurchase` on a subscription). They
count for 7 days from when they were made (long enough for App Review), and a sandbox lifetime
purchase ends then too. A test server can lift that with the var `ALLOW_SANDBOX=1`; never set it
on `sync.screentime.md`.

The server keeps only when that purchase ends (`paid_until`, empty for lifetime) and an HMAC of
its stable id under `PURCHASE_SECRET` (`purchase`), which caps one purchase at 3 groups at a time
(renewals keep the id). Never the transaction id, token or order id itself.

Joining an existing group (code or recovery key) needs no purchase: the one that started the
group covers it. When `paid_until` plus 3 days has passed, uploads and new pairings answer 402;
listing, downloading and deleting keep working. A device that gets a 402 sends its current
purchase (`POST /v1/group/proof`) and carries on (`renewing` in `core/cloud.js`).

Group creation, pairing offers and claims and purchase checks are rate limited per IP (`RATE`,
20 a minute for each kind). A group has at most 5 open pairing codes at a time; more get 429 until
one is used or expires. The storage cap is checked in the same statement that adds the upload to
the group's totals, so concurrent uploads can't overshoot it.

## Retention

An hourly cron trigger (`scheduled` in `cloud/worker.js`) deletes:

- a sync group whose Pro ended (`paid_until`) more than **30 days** ago, with every blob, file
  row and pairing of it. Until then a device can renew it with a current purchase. Groups from a
  lifetime purchase have no end and stay until "Delete cloud data".
- pairings past their 15 minutes (they are also cleared when a new code is offered).

Removing a device ("Stop on this Mac/phone") deletes its files from the server; the other devices
drop their copies on their next pass (tombstones). "Delete cloud data" deletes the whole group.
Neither touches the data on any device. Removing a device doesn't change the key: to shut out a
removed device, or anyone who copied its key or the recovery key, change the key (below).

## Changing the key

"Change key" (Mac: Devices & sync › screentime.md Cloud; iPhone: Sync with your computer) moves
the group to a new sync key `K'`. Use it after removing a device, or when the recovery key may
have leaked.

1. The device makes `K'` and keeps it as pending (Mac: `next` in its cloud settings, sealed like
   the key; iPhone: Keychain `cloud-sync-key-next`) before telling the server.
2. `POST /v1/group/rotate` with the old bearer and `{group, token}` of `K'`. The server creates
   the new group with the old one's `paid_until` and `purchase` (no purchase check, and it doesn't
   count against the 3-group cap: it replaces the old group), records the old id in `moved`, and
   deletes every blob, row and pairing of the old group.
3. The device makes `K'` its key, clears its index (its own files go up again on the next pass)
   and drops the other devices' copies from its mirror, then shows the new recovery key.

If step 2 doesn't finish (a lost answer, a rate limit, or a server error while deleting the old
blobs), the device keeps `K'` and the next pass sends it again: the server finishes the job, or
answers 410 for the old group, and the device checks that the new group takes `K'`. Only a
definite refusal (a 4xx other than 408 and 429, `refused` in `core/cloud.js`) drops the pending
key. Key changes and mirror passes run one after another on each device, so a pass that started
under the old key can't write its index over the fresh one.

The other devices don't learn `K'` from the server: anything the server could hand them would
have to be sealed with something the removed device doesn't know, and every device knows the
same `K`. So they join again with a pairing code (or the new recovery key), as a new device
would. Until then (and for a device that was offline), the old group answers **410** "The sync
key was changed on another device"; stopping cloud sync there works without the server, and
joining again uploads that device's files to the new group. Data on every device stays.

The old key, the old recovery key and pairing codes made before the change get nothing after it:
the old group id answers 410 to everything, including attempts to start it again, and files in
the new group are named and sealed with keys derived from `K'`.

## Server (`cloud/`)

A Cloudflare Worker at `sync.screentime.md`, separate from the website Worker (which forwards
unknown paths, `/api/*` included, to time.md). D1 holds groups, the file index and pairings;
R2 holds blobs at `<group>/<hid>`.

| Method | Path                      | Auth   | Body → Response                                                        |
| ------ | ------------------------- | ------ | ---------------------------------------------------------------------- |
| POST   | `/v1/groups`              | none   | `{group, token, proof}` → 201 new, 200 same token, 409 taken, 402, 403 |
| GET    | `/v1/files?since=<seq>`   | bearer | → `{files:[{hid,meta,size,version,deleted}], cursor}` (2,000 per page) |
| PUT    | `/v1/files/<hid>`         | bearer | sealed bytes, header `x-meta: <sealed path>` → `{version}`             |
| GET    | `/v1/files/<hid>`         | bearer | → sealed bytes                                                         |
| DELETE | `/v1/files/<hid>`         | bearer | → tombstone                                                            |
| DELETE | `/v1/group`               | bearer | → every blob, row and pairing of the group                             |
| POST   | `/v1/group/proof`         | bearer | `{proof}` → `{paidUntil}`; renews the group's Pro                      |
| POST   | `/v1/group/rotate`        | bearer | `{group, token}` of a new key → 201; the old group moves there         |
| POST   | `/v1/pairings`            | bearer | `{id, blob}` → 201, expires in 15 minutes; 429 with 5 open             |
| POST   | `/v1/pairings/<id>/claim` | none   | → `{blob}` once, then 404                                              |

Bearer: `Authorization: Bearer <group>.<token>`. Versions are a per-group sequence, so a listing
from a cursor never misses a write. Limits: 8 MB per file, 256 MB and 20,000 files per group.
`proof` is `{store:'apple',transactionId}`, `{store:'google',productId,purchaseToken}` or, on a
local test server only, `{store:'dev'}`. 410: the group moved to a new key. 402: no current Pro
purchase (or it has ended); 403: the purchase already has 3 groups; 429: rate limited; 503: the
store keys are not set.

Deploy (once):

```sh
cd cloud
npx wrangler d1 create screentime-md-cloud      # put the id in wrangler.jsonc
npx wrangler r2 bucket create screentime-md-cloud
npx wrangler d1 execute screentime-md-cloud --remote --file=schema.sql
npx wrangler secret put PURCHASE_SECRET         # 32+ random bytes; keep it: it keys the caps
npx wrangler secret put APPLE_ISSUER_ID         # App Store Connect › Users and Access ›
npx wrangler secret put APPLE_KEY_ID            #   Integrations › In-App Purchase: a key
npx wrangler secret put APPLE_PRIVATE_KEY < SubscriptionKey_XXXX.p8
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT < play-service-account.json
npx wrangler deploy
```

The Google service account needs the Play Developer API enabled in its Google Cloud project and,
in Play Console › Users and permissions, access to the app with "View financial data, orders and
cancellation survey responses". Until a store's secrets are set, purchases from it get 503.

After that, `.github/workflows/deploy-cloud.yml` deploys the Worker on every push to main that
touches `cloud/`, `core/` (the Worker imports `core/plans.js`) or the workflow, and from the
Actions tab by hand. It runs `npm run check` (with `scripts/verify-cloud.js`), then
`wrangler deploy`, then checks that `GET /v1/status` answers 200, that `POST /v1/groups`
without a purchase gets 402, and that one with a bogus App Store transaction id gets 402 (not
503, missing store keys) without an `x-store-warning` header. Until the app is on the App Store,
production answers 401, so set the repo variable `CLOUD_ALLOW_APPLE_401=1` to make that a warning;
remove it at launch. It deploys code only: it leaves the Worker's secrets alone and does not apply
`schema.sql` (key changes need its `moved` table), so run a migration by hand (`wrangler d1 execute --remote`) before merging code that
needs it. Before deploying it checks that the remote D1 tables have every column `schema.sql`
defines (`scripts/check-cloud-schema.js`) and stops if one is missing. It uses the repo secrets `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID`; the token needs D1 and R2 access besides Workers Scripts and Routes.
Don't deploy `cloud/` by hand from a branch: main is what runs.

Local runs: `npx wrangler dev --var ALLOW_DEV_PROOF:1` in `cloud/` (apply `schema.sql` with
`--local` first), then start the desktop app with `--cloud-base=http://127.0.0.1:8797 --dev-pro`
(the phone: `EXPO_PUBLIC_DEV_PRO=1`). Those send the test proof, which only a server with
`ALLOW_DEV_PROOF=1` accepts; never set it on the real server. With `--cloud-base`, the
Mac keeps the key in its data folder instead of the Keychain.

`scripts/verify-cloud.js` runs the real Worker against `node:sqlite` (for D1) and a Map (for R2)
and checks the whole flow: groups, pairing, push and pull, tamper checks, tombstones, deletion,
that no device id or date reaches the server, key changes (a kept old key or recovery key reads
nothing uploaded afterwards, and the old group's blobs are gone), and the purchase checks (against stand-ins for the
App Store and Play APIs, with keys made for the test): caps, sandbox and test purchases, lapse
and renewal, rate limits, the pairing cap, the storage cap under concurrent uploads and the
retention run.

## Not done yet

- Mac builds outside the Mac App Store have no purchase to show, so they can join groups but not
  start one.
- Android: the phone code is platform-neutral, but it hasn't been run on Android yet.
