-- screentime.md Cloud (cloud/worker.js). Apply with:
--   npx wrangler d1 execute screentime-md-cloud --remote --file=schema.sql
-- A database made before groups had paid_until and purchase (2026-11-30) needs once:
--   alter table groups add column paid_until integer;
--   alter table groups add column purchase text not null default '';
--   create index groups_by_purchase on groups (purchase);
-- One made before key rotation (2026-12-04) needs the moved table: apply this file again.
create table if not exists groups (
  id text primary key,          -- derived from the sync key; says nothing about the user
  auth_hash text not null,      -- sha256 of the auth token derived from the sync key
  seq integer not null,         -- bumped on every change; file versions and list cursors
  bytes integer not null,
  files integer not null,
  created_at integer not null,
  paid_until integer,           -- when the purchase behind the group ends; null: it doesn't
  purchase text not null default ''  -- keyed hash of the purchase id, to cap groups per purchase
);
create index if not exists groups_by_purchase on groups (purchase);
create table if not exists files (
  group_id text not null,
  hid text not null,            -- HMAC of the path under a key the server never sees
  meta text not null,           -- the path, sealed (AES-GCM)
  size integer not null,
  seq integer not null,
  deleted integer not null,     -- tombstone, so other devices drop their copy
  updated_at integer not null,
  primary key (group_id, hid)
);
create index if not exists files_by_seq on files (group_id, seq);
create table if not exists pairings (
  id text primary key,          -- sha256 of the one-time code
  group_id text not null,
  blob text not null,           -- the sync key, sealed with a key derived from the code
  expires_at integer not null
);
create table if not exists moved (
  id text primary key,          -- a group replaced by a key rotation; devices on it get 410
  moved_at integer not null
);
