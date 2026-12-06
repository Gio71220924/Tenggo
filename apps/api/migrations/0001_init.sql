-- Tenggo schema v1. The five tables from the spec, plus email_codes (decision 24).
-- Binary values are base64url text (decision 20); times are unix milliseconds.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  -- NULL once the account is deleted, so the address can sign up again; the row stays as the wipe tombstone.
  email_norm TEXT UNIQUE,
  kdf_salt TEXT,
  kdf_params TEXT,
  auth_hash TEXT,
  recovery_salt TEXT,
  recovery_auth_hash TEXT,
  recovery_wrap TEXT,
  vk_version INTEGER NOT NULL DEFAULT 1,
  -- Per-account sync cursor (decision 25): bumped in the same batch as every item write.
  items_version INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  label TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'web')),
  x25519_pub TEXT NOT NULL,
  ed25519_pub TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'denied', 'removed')),
  vk_seal TEXT,
  vk_version INTEGER,
  push_token TEXT,
  -- Login challenge (decision 26).
  challenge TEXT,
  challenge_expires_at INTEGER,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  -- Pending requests only: 5 minutes after created_at.
  expires_at INTEGER
);
CREATE INDEX devices_by_account ON devices (account_id, status);

CREATE TABLE items (
  account_id TEXT NOT NULL REFERENCES accounts (id),
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('entry', 'app_list', 'day_off')),
  vk_version INTEGER NOT NULL,
  -- NULL on tombstones.
  nonce TEXT,
  ciphertext TEXT,
  version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  PRIMARY KEY (account_id, id)
);
CREATE INDEX items_by_version ON items (account_id, version);

-- Rate limits. key = '<purpose>:<email hash or IP hash>'.
CREATE TABLE auth_attempts (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  locked_until INTEGER
);

CREATE TABLE security_events (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  type TEXT NOT NULL,
  device_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX security_events_by_account ON security_events (account_id, created_at);

-- Email codes before an account exists (decision 24). Only the HMAC of the code is stored.
CREATE TABLE email_codes (
  email_hash TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);
