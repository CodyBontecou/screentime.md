# screentime.md Cloud

An optional way to sync devices without a shared folder. It is part of Pro. The folder sync in
[sync-and-bridge.md](sync-and-bridge.md) stays free and keeps working; a device uses one or the
other.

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

Removing a device ("Stop on this Mac/phone") deletes its files from the server; the other devices
drop their copies on their next pass (tombstones). "Delete cloud data" deletes the whole group.
Neither touches the data on any device. The key itself isn't rotated yet, so a device that once
had it could still read new files: rotation is a follow-up (start a new group to get the same).

## Server (`cloud/`)

A Cloudflare Worker at `sync.screentime.md`, separate from the website Worker (which forwards
unknown paths, `/api/*` included, to time.md). D1 holds groups, the file index and pairings;
R2 holds blobs at `<group>/<hid>`.

| Method | Path                      | Auth   | Body → Response                                                        |
| ------ | ------------------------- | ------ | ---------------------------------------------------------------------- |
| POST   | `/v1/groups`              | none   | `{group, token}` → 201 new, 200 same token, 409 taken                  |
| GET    | `/v1/files?since=<seq>`   | bearer | → `{files:[{hid,meta,size,version,deleted}], cursor}` (2,000 per page) |
| PUT    | `/v1/files/<hid>`         | bearer | sealed bytes, header `x-meta: <sealed path>` → `{version}`             |
| GET    | `/v1/files/<hid>`         | bearer | → sealed bytes                                                         |
| DELETE | `/v1/files/<hid>`         | bearer | → tombstone                                                            |
| DELETE | `/v1/group`               | bearer | → every blob, row and pairing of the group                             |
| POST   | `/v1/pairings`            | bearer | `{id, blob}` → 201, expires in 15 minutes                              |
| POST   | `/v1/pairings/<id>/claim` | none   | → `{blob}` once, then 404                                              |

Bearer: `Authorization: Bearer <group>.<token>`. Versions are a per-group sequence, so a listing
from a cursor never misses a write. Limits: 8 MB per file, 256 MB and 20,000 files per group.

Deploy (once):

```sh
cd cloud
npx wrangler d1 create screentime-md-cloud      # put the id in wrangler.jsonc
npx wrangler r2 bucket create screentime-md-cloud
npx wrangler d1 execute screentime-md-cloud --remote --file=schema.sql
npx wrangler deploy
```

Local runs: `npx wrangler dev` in `cloud/` (apply `schema.sql` with `--local` first), then start
the desktop app with `--cloud-base=http://127.0.0.1:8797 --dev-pro`. With `--cloud-base`, the
Mac keeps the key in its data folder instead of the Keychain.

`scripts/verify-cloud.js` runs the real Worker against `node:sqlite` (for D1) and a Map (for R2)
and checks the whole flow: groups, pairing, push and pull, tamper checks, tombstones, deletion,
and that no device id or date reaches the server.

## Not done yet

- The server doesn't check Pro: the apps gate it. Server-side entitlement (App Store Server API)
  and rate limits on group creation and pairing claims come before a wide launch.
- Key rotation when a device is removed.
- Android: the phone code is platform-neutral, but it hasn't been run on Android yet.
