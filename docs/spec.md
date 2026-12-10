<!-- Copy of the "Tenggo architecture spec" Claude Doc (https://claude.ai/artifact/ARDdPHYJxBGeWaH2foBdg2), rev 31, exported 2026-12-06. docs/decisions.md overrides it on technical points. -->

# Tenggo architecture spec

2026-12-05 · @gi

## Overview

Tenggo is a private work diary on iPhone and web: about five minutes each workday to log what you did, the software you used, and the instructions you were given. Entries sync end-to-end encrypted, so the server stores only ciphertext and cannot read them.

**Defends against**

- A breach of the server or database: it holds ciphertext, public keys and metadata, never a key that opens entries.
- A leaked passphrase on its own: a new device also needs approval from a device you already use.
- A lost or stolen phone: Face ID or passphrase to open, auto-lock, remote removal.

**Does not defend against**

- Malware on an unlocked personal device.
- A work laptop monitored by IT. The app can only warn; it never asks you to unlock there.
- A tampered web build served from our own host (the known limit of E2EE in a browser; mitigations in Client storage).
- Losing both the passphrase and the recovery key. Entries are then gone by design.

**What the server can see:** your email, your device list, how many items exist, their sizes and sync times, and IP addresses. **What it cannot see:** entry text, dates of entries, software names, instructions, or your app list. Entry ids are random, so even the date sits inside the ciphertext.

## Stack and repo structure

One TypeScript monorepo. The crypto, payload schema and sync logic live once in `packages/core` and run unchanged on iPhone and web.

| Layer | Choice | Why |
| --- | --- | --- |
| Repo | pnpm workspaces | One copy of the crypto code, one test suite |
| iOS app | Expo SDK 58 (React Native 0.88), Expo Router, `expo-glass-effect` | Already used for Kantongin; native Liquid Glass views |
| Web app | Vite + React SPA, hosted on Vercel | All decryption happens in the browser, so SSR adds nothing |
| Crypto | libsodium: `libsodium-wrappers-sumo` (web), `react-native-libsodium` (iOS) | Same API on both, includes Argon2id |
| Local storage | iOS: `expo-sqlite`. Web: IndexedDB via Dexie | Stores ciphertext only |
| Secrets on iPhone | `expo-secure-store` with `requireAuthentication` | Keychain item behind Face ID |
| API | Cloudflare Workers + Hono | Small stateless API, free tier, no project pausing |
| Database | Cloudflare D1 (SQLite) | Free: 500 MB per database, 5M row reads and 100k writes per day |
| Push | Expo Push Service to APNs | Device approval requests only |
| Email | Resend, behind one sendEmail function | Security alerts |
| Tests | Vitest (core, API), Playwright (web) | Crypto gets fixed test vectors |

```
tenggo/
  apps/
    ios/        Expo app
    web/        Vite + React SPA
    api/        Cloudflare Worker (Hono), D1 migrations
  packages/
    core/       crypto, payload schema, sync engine, export builders
    ui-tokens/  shared colors, spacing, type scale from the design
```

## Key hierarchy and crypto

One random vault key encrypts everything. Each device and the recovery key hold their own wrapped copy of it, so access can be added or revoked without touching entries.

_(Diagram: key hierarchy · 3 unlock paths, 1 vault key)_

The server stores only sealed and wrapped copies. No copy of the vault key is wrapped by the passphrase on the server, so a database leak plus a guessed passphrase still opens nothing.

| Purpose | Primitive (libsodium) | Detail |
| --- | --- | --- |
| Vault key | `crypto_aead_xchacha20poly1305_ietf_keygen` | 32 bytes; `vkVersion` counts rotations |
| Item encryption | XChaCha20-Poly1305 IETF | Random 24-byte nonce per write; AAD = item id, kind, `vkVersion`, schema version |
| Passphrase to keys | Argon2id (`crypto_pwhash`) | Per-account 16-byte salt; starting point 64 MiB memory, 3 passes, stored with the account so they can be raised |
| Split master secret | `crypto_kdf_derive_from_key` | Subkey 1 = `kek` (local only), subkey 2 = `authKey` (sent) |
| Device encryption keys | X25519 (`crypto_box_keypair`) | The vault key reaches a device through `crypto_box_seal` to its public key |
| Device signing keys | Ed25519 (`crypto_sign_keypair`) | Signs login challenges and approvals |
| Recovery key | 120 random bits, 24 Crockford base32 characters | High entropy, so a fast KDF (BLAKE2b) derives its wrap key and auth key |
| Passkey PRF (web, optional) | WebAuthn PRF output into the KDF | Wraps the browser device key; passphrase stays as fallback |

## Account and authentication

The email identifies the account; the passphrase proves it, without the passphrase ever reaching the server. Login only proves identity. It never hands out the vault key: that needs device approval or the recovery key.

1. **Prelogin.** The client sends the email. The server returns that account's salt and Argon2id parameters. For an unknown email it returns a stable fake salt (HMAC of the email with a server secret), so nobody can probe which emails are registered.
1. **Derive.** The client runs Argon2id(passphrase, salt) to a 32-byte master secret, then splits it with the libsodium KDF into `kek` (stays on the device) and `authKey` (sent).
1. **Verify.** The server stores only SHA-256(`authKey`) and compares in constant time.
1. **Device session.** Each device holds an Ed25519 key pair. After login it signs a server challenge and receives a 15-minute access token, renewed by signing again. A stolen token expires fast; a removed device can never renew.

**Rate limits:** 3 wrong tries per email on one network trigger a 1-minute wait, doubling after each further failure up to 60 minutes; 20 failures per email a day lock it for an hour; plus a per-network limit (IPv6 by /64). Successful logins are limited too (5 an hour per email and per network), an account keeps at most 3 waiting requests, and sends one new-device email per 15 minutes (decision 91). Counters live in a D1 table, keyed by HMAC. The error text never says whether the email or the passphrase was wrong.

**Passphrase rules:** at least 12 characters, checked on the device. Strength matters less here than usual, because a leaked passphrase alone opens nothing (see Device approval).

## Device approval

A new device gets the vault key only from a device you already use, sealed to the new device's own key. It works in both directions: iPhone approves a browser, a browser approves an iPhone.

_(Diagram: device approval · 6 steps across 3 parties)_

- **The code binds the keys.** 12 characters (60 bits) of BLAKE2b over the new device's X25519 and Ed25519 public keys and the request id (decision 86). Both sides compute them from the keys, so a server that swaps in its own key shows a different code, and can't find a request id that hides the swap. After approval a 6-digit key check, from the vault key, shows the new device got the account's key (decision 87).
- **Approval needs presence.** Face ID on iPhone; passphrase or passkey on web.
- **Expiry:** a pending request lives 5 minutes, matching the countdown in the design.
- **No device at hand:** the recovery key path in Recovery, rotation and revocation.

## Recovery, rotation and revocation

Passphrase changes only re-lock keys. Anything that may have leaked a key (a new recovery key, a removed device that someone else used) rotates the vault key and re-encrypts every item.

| Action | What changes | Other devices |
| --- | --- | --- |
| Change passphrase | New salt, new `authKey` hash, new local wrap on this device. Vault key unchanged | iPhone: unaffected (Keychain). Other browsers: approve once, since their local wrap used the old passphrase |
| Recover with recovery key | Server releases the recovery wrap after the recovery auth check. User sets a new passphrase. A new recovery key replaces the old wrap | Stay signed in |
| Create new recovery key | Vault key rotation (below) plus a new recovery wrap | Receive the new vault key sealed to them |
| Remove device | Its seal and tokens are deleted. It wipes local data on its next contact | Unaffected |
| Remove device, "someone else used it" | Removal plus vault key rotation, then prompt to change passphrase | Receive the new vault key |
| Delete all data | All account rows deleted; tombstone kept 30 days for wipe signals | Wipe on next contact |

**Vault key rotation:** the device generates vault key v+1, re-encrypts every item, seals v+1 to each active device, writes a new recovery wrap, and uploads it all in one batch. Items carry `vkVersion`, so a device mid-sync can still read v until the batch lands. A diary of a few hundred short entries re-encrypts in seconds.

**Why rotation, not just a new wrap:** a new recovery wrap alone leaves the vault key the same. Someone who copied the old wrap and the old recovery key could still open everything.

## Data model

Five D1 tables. Everything a person wrote lives in `items` as ciphertext; the other tables hold keys, devices and limits.

| Table | Columns | Notes |
| --- | --- | --- |
| `accounts` | `id`, `email_norm` (unique), `kdf_salt`, `kdf_params`, `auth_hash`, `recovery_salt`, `recovery_auth_hash`, `recovery_wrap`, `vk_version`, `created_at`, `deleted_at` | No passphrase wrap of the vault key is stored |
| `devices` | `id`, `account_id`, `label` ("Safari on Mac", from User-Agent), `platform`, `x25519_pub`, `ed25519_pub`, `status` (pending, active, denied, removed), `vk_seal`, `vk_version`, `push_token`, `created_at`, `last_seen_at`, `expires_at` | `expires_at` only for pending requests (5 minutes) |
| `items` | `id` (random UUID), `account_id`, `kind` (entry, app_list, day_off), `vk_version`, `nonce`, `ciphertext`, `version`, `updated_at`, `updated_by`, `deleted` | `version` is a per-account counter used as the sync cursor |
| `auth_attempts` | `key` (email hash or IP hash), `window_start`, `count`, `locked_until` | Rate limits |
| `security_events` | `id`, `account_id`, `type`, `device_id`, `created_at` | Feeds security emails and a future activity log |

**Entry payload before encryption** (the same shape as the JSON export):

```
{
  "schema": 1,
  "date": "2026-11-30",
  "loggedAt": "2026-11-30T17:42:00+07:00",
  "editedAt": "2026-11-30T17:48:00+07:00",
  "did": "Retrained the scoring baseline ...",
  "software": ["Python", "Jupyter", "VS Code"],
  "softwareNote": "Jupyter for the retraining runs",
  "instructions": [
    { "id": "b1f4", "from": "Lead", "text": "Share the retrained model metrics ...", "done": false }
  ]
}
```

The AEAD additional data binds each ciphertext to its `id`, `kind`, `vk_version` and schema version, so the server cannot swap ciphertexts between items without decryption failing.

## API endpoints

Eighteen endpoints under `/v1`, all JSON over HTTPS. "Session" means a valid access token from an active device.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/auth/prelogin` | None | Salt and KDF params for an email (fake for unknown emails) |
| POST | `/accounts/email-code` | None | Email a 6-digit code before the account exists (rate limited per email and IP) |
| POST | `/accounts` | None | Create account: email and its code, salt, auth hash, recovery wrap, first device |
| POST | `/auth/login` | `authKey` | Register a new device as pending, or re-login a known one |
| POST | `/auth/token` | Device signature | Exchange a signed challenge for a 15-minute token |
| GET | `/devices` | Session | List devices and pending requests |
| GET | `/devices/:id/status` | Pending device signature | Poll approval; returns the vault key seal once approved, and the last rotation's proof (decision 95) |
| POST | `/devices/:id/approve` | Session | Upload the vault key sealed to the new device, signed by the approver, with the roster that adds it (decision 95) |
| POST | `/devices/:id/deny` | Session | Reject a pending request |
| DELETE | `/devices/:id` | Session + current `authKey` (decision 92) | Remove a device; optional `rotate` flag; the roster without it (decision 95) |
| GET, PUT | `/roster` | Session | The device roster (decision 95): opaque to the server, which only takes the stored version + 1 under the current key version |
| GET | `/items?since=<version>` | Session | Pull changes after a cursor |
| PUT | `/items/:id` | Session | Create or update with `baseVersion`; 409 on conflict |
| DELETE | `/items/:id` | Session | Tombstone an item |
| POST | `/vault/rotate` | Session + current `authKey` (decision 92) | Atomic batch: re-encrypted items, new seals, new recovery wrap with the new recovery key's salt and auth hash (decision 67), the new roster and the rotation proof (decision 95) |
| PUT | `/account/passphrase` | Session + old `authKey` | New salt and auth hash |
| POST | `/recovery/start`, `/recovery/complete` | Recovery auth key | Release the recovery wrap, then set a new passphrase and recovery wrap |
| DELETE | `/account` | Session + fresh `authKey` | Delete everything |

## Sync and conflicts

Sync is pull-then-push with a per-account version cursor. Conflicts are rare (one person, usually one device per day) and resolve automatically, field by field.

- **Pull:** `GET /items?since=<cursor>` returns everything changed after the cursor, tombstones included. The client stores the newest `version` as its cursor.
- **Push:** every local change goes to an outbox table first. `PUT /items/:id` sends `baseVersion`; the server accepts only if it still matches, then bumps `version`.
- **Conflict (409):** the client decrypts both copies and merges. Text fields keep the copy with the later `editedAt`. Instructions merge by their own `id`: the union of both lists, and `done` wins if either side marked it.
- **Same day, two entries:** the date sits inside the ciphertext, so the server cannot enforce one entry per day. Two devices offline can both create one. After decrypting, the client merges them into the older id and tombstones the newer.
- **Delete and undo:** a delete waits 5 seconds in the outbox before it sends, which is the Undo window in the design. Undo removes it from the outbox; nothing reaches the server.
- **Tombstones:** kept 30 days so a device that was offline still learns about the delete.
- **Offline:** the outbox flushes on reconnect. Each request is idempotent by item id and `baseVersion`, so a retry never duplicates.

## Client storage, locking and notifications

Both apps keep only ciphertext on disk. The vault key exists in memory while unlocked and is dropped on lock.

|  | iPhone | Web |
| --- | --- | --- |
| Local data | `expo-sqlite`, ciphertext rows plus the outbox | IndexedDB via Dexie, same shape |
| Device secret | Keychain via `expo-secure-store`, `requireAuthentication`, this device only | IndexedDB, wrapped by the passphrase `kek`, or by a passkey PRF key when supported |
| Unlock | Face ID. Passphrase only after Face ID changes, or when Face ID is off | Passkey or passphrase |
| Auto-lock | Immediately when the app leaves the foreground (default) | 5 minutes idle, or closing the tab |
| Extra guard | Blurred app switcher snapshot | Strict CSP, Subresource Integrity, no service worker cache of decrypted data |

**Face ID change:** the Keychain item becomes unreadable when biometrics change. The app treats that as the "Face ID settings changed" case in the design: unlock with the passphrase, then write a fresh Keychain item.

**Notifications**

- **Daily reminder:** a local notification scheduled on the iPhone (weekdays, 17:30 by default). No server involved. It is cancelled for the day once an entry is saved, so a logged day gets no reminder.
- **Reminder actions:** Write Now opens a new entry. Remind Me in 1 Hour reschedules locally. Skip Today writes an encrypted `day_off` item, so History does not count the day as missed.
- **Approval request:** an Expo push to the iPhone with a fixed text ("New browser wants access"). The web picks up pending requests when Settings loads.
- **Rule:** no notification or email ever carries entry content.
- **Security emails:** new device request, device approved, recovery key used, passphrase changed, account deleted.

## Export

Exports are built on the device from decrypted entries; the server is never involved. `packages/core` turns entries into one HTML document and one JSON document, so both apps produce identical files.

- **PDF on iPhone:** the shared HTML goes through `expo-print`, then `expo-sharing` opens the share sheet.
- **PDF on web:** the same HTML opens in a print view with a print stylesheet; the browser's Save as PDF writes the file.
- **JSON:** schema version 1, as on the export design board. `instructions` is always a list, empty when there are none; `softwareNote` is `null` when blank.
- **Ranges:** all entries, this month, or a custom date range, filtered after decryption.
- **Warning:** every export screen and every PDF page states that the file is not encrypted.

## iOS and the HIG

The iPhone designs follow Apple's Human Interface Guidelines for iOS 26: SF Pro at the system text sizes, inset grouped lists, 44 × 44 pt touch targets, Liquid Glass only on controls that float over content, the system orange, and the system Face ID prompt. A mockup can't prove the rest. These are checked in the build, before TestFlight:

- **Native navigation.** Tabs come from expo-router's native tabs and screens sit on a native stack, so the tab bar is real Liquid Glass and swipe-back, large-title collapse and transitions are the system's. No JavaScript tab bar or header.
- **Glass in the right places.** Only the round toolbar buttons and other floating controls use glass, through `expo-glass-effect`. Never cards, lists or the web app.
- **Dynamic Type.** Every text style scales with the user's text size (`allowFontScaling` stays on). Each screen is checked at the largest accessibility size, where rows wrap instead of truncating.
- **Reduce Transparency and Increase Contrast.** When either is on, glass falls back to a solid `surface` and separators get stronger. Read the setting with `AccessibilityInfo.isReduceTransparencyEnabled()`.
- **Reduce Motion.** Slides and springs become cross-fades.
- **VoiceOver.** Every icon-only button has a label, each entry reads as one element, and the approval code is read digit by digit. Tested on a device, not only in the simulator.
- **Face ID.** Only the system prompt, through `expo-local-authentication`, with `NSFaceIDUsageDescription` set. No custom Face ID artwork.
- **App icon.** The Tenggo mark from the design system's Logos, in the default, dark and tinted variants iOS asks for. All three are in the handoff pack under docs/assets/app-icon, with separate layers for Icon Composer.

## Decisions and risks

All four decisions are settled, so nothing here blocks the build. The risks below have a chosen mitigation.

**Decisions**

- **Email verification.** Decided: a 6-digit code at setup, on iPhone and web. `POST /accounts/email-code` sends it, and `POST /accounts` creates the account only with a valid code, so security alerts never go to a mistyped address. A code lasts 10 minutes and allows 5 tries, a new one can be sent after 60 seconds, and the server keeps only its hash. In the design it is step 2 of 4 in Setup on iPhone and web.
- **Browsers after a passphrase change.** Other browsers need one re-approval, because their local wrap used the old passphrase. Decided: one approval per browser is acceptable. The Change Passphrase screens in the design say so.
- **Passphrase after iPhone restart.** Decided: never asked after a restart. Face ID, or the device passcode, opens Tenggo. The passphrase is needed only on a new device, after Face ID settings change, or when Face ID is off. Accepted trade-off: a passphrase typed this rarely is easier to forget, so the recovery key is the safety net. The design's restart copy has been removed.
- **Email provider****.** Decided: Resend, behind one `sendEmail` function in the API so it can be swapped later (Cloudflare Email Service is the likely swap once it leaves beta). The key lives in the Worker secret `RESEND_API_KEY`. The free plan's limit of 100 emails a day is enough for codes and alerts at launch. The exact crypto rules (KDF contexts, AAD strings, approval code) and their test vectors are in the handoff pack under docs/crypto.

**Risks**

| Risk | Mitigation |
| --- | --- |
| The web app's code comes from our host on every load; a tampered deploy could read keys | Strict CSP, SRI, deploys only from a tagged main branch, 2FA on Vercel and GitHub |
| A database leak lets an attacker guess passphrases offline against `auth_hash` | Argon2id cost per guess, 12-character minimum, and a guessed passphrase still opens nothing without approval |
| Passkey PRF support varies by OS, browser and password manager | PRF stays optional; passphrase always works |
| `react-native-libsodium` has a single maintainer | Pin the version; the core package wraps it, so a swap stays local |
| D1 free tier errors once daily limits are hit | One user stays far below 5M reads and 100k writes a day; alert on usage |
| Losing both passphrase and recovery key loses everything | By design; Setup forces the recovery key to be saved before continuing |
| A malicious server adds a device of its own to the list a rotation seals to, or hands an approved device a rotated key of its own | Covered (security audit A2, A3; decision 95): a device roster and a rotation proof, both authenticated with the vault key. A rotation seals only to roster devices, and a device adopts a new key only with a valid proof |
| A malicious server working with a device that was removed without a rotation | Not covered: that device still holds the vault key, so it can make a roster or a proof. Remove with "someone else may have used it" to rotate it away |
| Offline guessing against a copied IndexedDB | Slowed only by Argon2id (ops 3, 64 MiB) and the 12-character minimum (decision 97); revisit with the iPhone app |
| Installing on a personal iPhone beyond 7-day builds and sending push | Paid Apple Developer Program membership |

## Build order

Seven milestones. Each ends with something usable, and the web app comes first so the diary is in daily use before the iPhone app exists.

1. **Core.** Crypto wrappers, key derivation, payload schema, merge rules, export builders. Vitest with fixed test vectors. Nothing else starts until this passes.
1. **API.** Worker routes for accounts, auth, items and devices; D1 migrations; local runs with `wrangler dev`.
1. **Web, single device.** Setup, unlock, Today, History, Settings. Daily use starts here.
1. **iPhone.** Setup and Sign In, Face ID, Today, New Entry, History, local reminders.
1. **Device approval both ways.** Pending requests, codes, sealing, push to the iPhone.
1. **Recovery and lifecycle.** Recovery, new recovery key with rotation, remove device, change passphrase, delete all, export.
1. **Hardening and release.** CSP and SRI, rate limits, security emails, D1 backups, TestFlight, then the App Store.

## Sources

- [Expo SDK 58 changelog](https://expo.dev/changelog/sdk-58)
- [expo-glass-effect docs](https://docs.expo.dev/versions/latest/sdk/glass-effect/)
- [expo-secure-store docs](https://docs.expo.dev/versions/latest/sdk/securestore/)
- [react-native-libsodium](https://github.com/serenity-kit/react-native-libsodium)
- [Passkeys and WebAuthn PRF support (Corbado)](https://www.corbado.com/blog/passkeys-prf-webauthn)
- [Cloudflare D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [limits](https://developers.cloudflare.com/d1/platform/limits/)
- [Supabase project pausing](https://supabase.com/docs/guides/platform/free-project-pausing), the reason D1 was chosen
