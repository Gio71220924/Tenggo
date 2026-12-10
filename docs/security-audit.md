# Security audit, 2026-12-10

Three independent read-only reviews of the code at `v0.1.1` (`bb10fb0`): the API, the cryptography and key handling, and the web client. They were run as separate reviewers given the design documents but not each other's conclusions. Also: `pnpm audit` (0 known vulnerabilities) and a scan of the git history for secrets (none). The most severe finding (A1) was re-checked by hand.

Fixes are planned in `docs/phases/09-hardening.md`. This file records what was found; it is not updated as fixes land (the contract is).

## Threat model used

- An outside attacker: no access to the server, maybe knows the owner's email, maybe the passphrase (the spec's "leaked passphrase").
- A malicious or compromised server (whoever controls the API or its database). The spec promises the server can't read entries, and that a server swapping keys during device approval is caught by the code.
- Someone with the owner's unlocked or locked browser.

## A. Malicious server

| # | Severity | Finding | Where |
| --- | --- | --- | --- |
| A1 | High | The 6-digit approval code (about 20 bits) is computed from the new device's keys and a request id that the server chooses. A server can try about a million request ids, in under a second, until a key pair of its own gives the same code, then show both devices matching codes and receive the vault key sealed to its key. This breaks the spec's promise that "a server that swaps in its own key shows a different code". The flaw is in `crypto-spec.md` §6, not only in the code. | `packages/core/src/crypto.ts` (approvalCode), `apps/api/src/auth.ts` (request id) |
| A2 | High | A new device adopts whatever vault key the server's status reply seals to it; nothing checks it is the account's key. A server can hand it a key of its own and read everything written on that device afterwards. The same holds for picking up a rotated key: any seal with a higher key version is adopted, and queued changes are re-encrypted under it. | `apps/web/src/lib/signin.ts`, `apps/web/src/lib/rotate.ts` |
| A3 | High/medium | The device list is not authenticated: a rotation seals the new vault key to every device the server lists as active, so a server can add a phantom device and receive every new key. | `apps/web/src/lib/rotate.ts` |
| A4 | Medium | The item AAD binds id, kind and key version, not the item's version: a server can serve an older valid copy of an item, reverting an edit or bringing back a deleted entry. | `packages/core/src/crypto.ts` (itemAad), sync pull |
| A5 | Low/medium | Server-supplied key versions are not checked to be sequential; a wrong one silently makes items unreadable on that device. | `apps/web/src/lib/signin.ts`, `rotate.ts` |

## B. Web client

| # | Severity | Finding | Where |
| --- | --- | --- | --- |
| B1 | Medium | The hidden print frame holding the decrypted export stays in the page after Lock, auto-lock, wipe and Switch account. | `apps/web/src/lib/export.ts` |
| B2 | Medium | `lock()` zeroes the vault key in place while a sync or a same-day merge may still use it: an entry could be encrypted with an all-zero key, and a late `refresh()` can put decrypted data back into state after lock. | `apps/web/src/lib/session.ts`, `app-state.ts`, `lib/diary.ts` |
| B3 | Medium | A wipe doesn't stop a sync in flight, whose pull can write the old account's items and cursor back into the emptied database. | `apps/web/src/app-state.ts`, core `sync.ts` |
| B4 | Low/medium | Switch to the same account wipes the outbox, losing unsynced changes. | `apps/web/src/lib/signin.ts` |
| B5 | Low | The push subscription survives a wipe or Switch; the old account's reminders keep arriving. | `apps/web/src/lib/reminders.ts`, `app-state.ts` |
| B6 | Low | Tapping a reminder with Tenggo already open reloads the page (`navigate`), locking it and dropping an unsaved draft. | `apps/web/sw.js` |
| B7 | Low | A production build without `VITE_API_URL` silently points at `http://localhost:8787`. | `apps/web/vite.config.ts`, `lib/api.ts` |
| B8 | Low | Key material is not zeroed on some error paths (recovery, sign-in, rotation), nor the Argon2id master and passphrase bytes. | `packages/core/src/crypto.ts`, `apps/web/src/lib/*` |
| B9 | Info | The passphrase retry limit lives in page state; offline guessing against a copied IndexedDB is bounded only by Argon2id (ops 3, 64 MiB) and the 12-character minimum. Accepted, documented. | `apps/web/src/screens/Unlock.tsx` |

## C. API

| # | Severity | Finding | Where |
| --- | --- | --- | --- |
| C1 | Medium | Successful logins are not throttled and pending requests are not capped: someone with the passphrase can flood the owner with "new device" emails and use up the Resend quota. | `apps/api/src/auth.ts` |
| C2 | Medium | The per-email lockout doubles with no ceiling and is keyed on the email alone: anyone who knows the email can keep new-device login (and passphrase change, account deletion) locked for hours. | `apps/api/src/limits.ts`, `auth.ts`, `account.ts` |
| C3 | Medium | Per-IP limits key on the full address, so an IPv6 /64 gives unlimited budget. | `apps/api/src/http.ts` |
| C4 | Low | Rotation and device removal need only a session; a stolen 15-minute token could remove devices and rotate with garbage, overwriting the recovery hash. | `apps/api/src/account.ts`, `devices.ts` |
| C5 | Low | The limiter's lease (10 s) can expire during a slow email send, undercounting attempts; claim and release are not atomic increments. | `apps/api/src/limits.ts` |
| C6 | Low | Approve can race a rotation (new device left with a stale seal); recovery/complete can leave an extra active device on a lost race. | `apps/api/src/devices.ts`, `account.ts` |
| C7 | Low | 10 MB body limit everywhere, no caps on rotate items or seals. | `apps/api/src/app.ts`, `packages/core/src/wire.ts` |
| C8 | Low | Rate-limit keys are unsalted SHA-256 of emails and IPs. | `apps/api/src/http.ts` |
| C9 | Low | The push sender follows redirects; one signing error stops the whole cron run; no index for the cron's per-account entry lookup. | `apps/api/src/index.ts`, `reminders-cron.ts` |
| C10 | Info | The top-level `wrangler.toml` (no `--env`) carries the local origin and the test VAPID key; a deploy without `--env preview` would use them. | `apps/api/wrangler.toml` |

## Checked and found sound

- Every KDF context, Argon2id parameter, AAD string, signature message and the approval code input match `crypto-spec.md`; fresh random nonces everywhere; the recovery key has 120 bits.
- Every query is scoped to the session's account; no IDOR; no SQL injection; strict request schemas.
- Removed devices and deleted accounts lose access on their next request; login challenges are single use; tokens are HMAC-checked in constant time.
- No enumeration through prelogin, login, email codes or recovery.
- No XSS path: no raw HTML from user text, export text escaped, strict CSP with SRI, `frame-ancestors 'none'`.
- The service worker caches only the build's own files; pushes carry no data.
- No entry text, key, passphrase or code in logs, emails, URLs or caches; no secrets in the repo or its history.
