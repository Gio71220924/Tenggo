# Acceptance criteria per milestone

The build order from the architecture spec, with what "done" means for each milestone. A milestone is done when every box is ticked, CI is green, and the person who owns Tenggo has tried it. Don't start the next milestone before that.

Every milestone also carries these standing rules:

- [ ] No plaintext entry content, passphrase, key or recovery key in logs, crash reports, analytics, URLs, notifications or emails. A test greps the API logs of the end-to-end run for the sample entry text and finds nothing.
- [ ] All UI text comes from `docs/strings/en.json` keys.
- [ ] All colors, type, spacing and radii come from `packages/ui-tokens`.
- [ ] Types check (`tsc --noEmit`) and lint pass in every package.

## 1. Core (`packages/core`)

- [ ] Crypto wrappers for every primitive in `docs/crypto/crypto-spec.md`, behind one interface so the web and iPhone libsodium builds are interchangeable.
- [ ] Vitest reproduces every value in `docs/crypto/test-vectors.json`: Argon2id master, `kek`, `authKey`, auth hash, item ciphertext, recovery key text and parsing, recovery master, wrap and auth keys, device key pairs, local wrap, seal opening, approval code, both signatures, fake salt, email code hash.
- [ ] Tamper tests: one changed byte in the AAD, nonce or ciphertext fails decryption; a wrong `vkVersion` in the AAD fails.
- [ ] Recovery key parser accepts lowercase, spaces, missing dashes and `O`, `I`, `L` look-alikes, and rejects 23 or 25 characters.
- [ ] Payload schema v1 validated with a schema library (zod or valibot): `instructions` always a list, `softwareNote` null when blank.
- [ ] Merge rules from the spec: later `editedAt` wins per text field; instructions merge by id with `done` winning; two same-day entries merge into the older id and tombstone the newer. Each rule has a test.
- [ ] Export builders produce the same HTML and JSON from the same entries. The JSON matches the `ExportJson` artboard field for field.
- [ ] Coverage of `packages/core` at 90% or more of lines.

## 2. API (`apps/api`)

- [ ] D1 migrations for the five tables in the spec, applied with `wrangler d1 migrations apply` locally and in CI.
- [ ] All 18 endpoints from the spec, under `/v1`, with request and response schemas validated on the server.
- [ ] `POST /auth/prelogin` returns the same shape and timing for known and unknown emails (fake salt from `FAKE_SALT_SECRET`).
- [ ] `POST /accounts/email-code`: 10-minute codes, 5 tries, 60-second resend, stored as HMAC only, same response for new and existing emails.
- [ ] Login rate limits: 3 wrong tries per email, then a 1-minute wait that doubles, plus a per-IP limit. Error responses never say which of email or passphrase was wrong.
- [ ] Access tokens last 15 minutes; `POST /auth/token` checks the Ed25519 challenge signature; a removed device gets 401 forever.
- [ ] `PUT /items/:id` returns 409 when `baseVersion` is stale; the per-account `version` counter only goes up; `GET /items?since=` returns tombstones.
- [ ] `POST /devices/:id/approve` rejects a seal whose approval signature doesn't verify.
- [ ] `POST /vault/rotate` is all or nothing: a failure leaves every item at the old `vk_version`.
- [ ] Pending device requests expire after 5 minutes.
- [ ] Integration tests run against `wrangler dev` with a local D1.

## 3. Web, single device (`apps/web`)

- [ ] Setup (4 steps, passkey optional), Unlock, Today, History and Settings work against the local API, matching the web artboards in both themes.
- [ ] Entries are stored only as ciphertext in IndexedDB. A test opens IndexedDB after saving the sample entry and finds no plaintext.
- [ ] Autosave, offline outbox and resync after reconnect work (tested with the network off in Playwright).
- [ ] Auto-lock after the chosen idle time and on tab close; locking clears the vault key and every decrypted value from memory.
- [ ] Strict CSP with no `unsafe-inline` scripts, and Subresource Integrity on every script. No service worker caches decrypted data.
- [ ] Playwright covers: setup, write an entry, lock, unlock, edit, delete with undo, export JSON.
- [ ] Deployed to a Vercel preview; the owner uses it daily for at least 3 workdays before milestone 4 starts.

## 4. PWA and desktop install (`apps/web`)

- [ ] Chrome or Edge on the laptop offers to install Tenggo; the installed app opens in its own window with the Tenggo icon and name.
- [ ] On the iPhone, Add to Home Screen gives the Tenggo icon, and the app opens full screen, in both themes.
- [ ] After one online visit, the installed app opens with the network off and unlocks with the passphrase; entries written offline sync after reconnect.
- [ ] The service worker caches only same-origin build files: no API response and no decrypted data.
- [ ] At a phone width every milestone 3 screen works with no horizontal scroll, no input zoom, and nothing under the notch or the home indicator.
- [ ] CSP and SRI still pass; a new deploy reaches the installed app on its next launch.
- [ ] The owner installs it on the iPhone and the laptop and uses it.

## 5. Device approval, browser to browser

Reworded by the owner on 2026-12-06 (decision 51); the iPhone halves are under "Deferred".

- [ ] A new browser waits on `/approve` with a 6-digit code; a browser that already has Tenggo shows the request in Settings with the same code, approves with the passphrase, and the new browser opens the diary.
- [ ] Both sides compute the code from the keys; a test where the server swaps the public key shows a different code on each side.
- [ ] Deny and expiry both leave nothing decrypted on the waiting browser.

## 6. Recovery and lifecycle, web

Reworded by the owner on 2026-12-06 (decision 58); the iPhone halves are under "Deferred".

- [ ] Recover with the recovery key on the web; the old key stops working and a new one is shown once.
- [ ] Create New Recovery Key rotates the vault key, re-encrypts every item, reseals to every active device and writes a new recovery wrap, in one batch. A device that was offline during rotation still reads everything after it syncs.
- [ ] Remove device, with and without "someone else used it" (rotation); a removed device wipes its local data on next contact.
- [ ] Change passphrase on the web; other browsers ask for one approval afterwards.
- [ ] Delete all data removes every row for the account and wipes local storage; a tombstone signals other devices for 30 days.
- [ ] Export PDF and JSON on the web, matching the export artboards, with the not-encrypted warning on every PDF page.

## 7. Hardening and release, web

Reworded by the owner on 2026-12-08 (decision 69); the iPhone release items are under "Deferred".

- [ ] Security emails sent through Resend for: new device request, device approved, recovery key used, passphrase changed, account deleted. None contains entry content.
- [ ] Expired data is purged daily; account tombstones stay 30 days.
- [ ] D1 backups scheduled; a restore has been tested once.
- [ ] Deploys only from tagged commits on `main`; 2FA on GitHub, Vercel, Cloudflare and Resend.

## 8. Pre-UAT polish and web reminders

Added by the owner on 2026-12-10 (decisions 75 to 85).

- [ ] Today follows changes from other devices; crossing edits merge.
- [ ] Switch account on Unlock, "Added by you" in Add app, "Saved {date}" for the recovery key.
- [ ] Daily reminders on the web through Web Push, with no entry content in the push.

## Deferred: iPhone native (`apps/ios`)

Postponed by the owner on 2026-12-06 (decision 46) until the Apple Developer Program is joined. Contract draft: `docs/phases/deferred-ios.md`.

- [ ] Setup and Sign In, Face ID unlock, Today, New Entry, History, Settings, matching the iOS artboards in both themes.
- [ ] Native tabs and native stack (no JavaScript tab bar or header); every item of the HIG checklist in the spec passes.
- [ ] The device seed is in the Keychain with `requireAuthentication`; enrolling a new face makes it unreadable and the app shows the "Face ID settings changed" passphrase screen.
- [ ] Auto-lock when the app leaves the foreground; the app switcher shows a blurred snapshot.
- [ ] Local reminder on weekdays at the chosen time, cancelled for the day once an entry is saved; the three notification actions work, and Skip Today writes a `day_off` item.
- [ ] The debug-only crypto self-test passes on a real iPhone with `react-native-libsodium`.
- [ ] Runs on a real iPhone through an EAS development build.
- [ ] A new browser waits, the iPhone gets a push, shows the same 6-digit code, approves with Face ID, and the browser opens the diary.
- [ ] A new iPhone waits, the web shows the request in Settings, approves with the passphrase, and the iPhone opens the diary.
- [ ] Recover with the recovery key on the iPhone; change passphrase on the iPhone, which keeps working after a change made elsewhere.
- [ ] Export PDF and JSON on the iPhone, matching the export artboards.
- [ ] App icon (default, dark, tinted) from `docs/assets/app-icon/`; App Store privacy answers say no data is linked to the user beyond email.
- [ ] 2FA on Expo and Apple; TestFlight build used by the owner for one week with no data loss, then App Store submission.
