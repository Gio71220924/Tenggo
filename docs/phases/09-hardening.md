# Phase 09 — Security hardening, stage 1 (`packages/core`, `apps/web`, `apps/api`)

Status: in-progress

## Goal

The findings of `docs/security-audit.md` are fixed, except the signed device roster (stage 2): device approval can no longer be fooled by the server, a new device checks the vault key it receives, and the web client, the API limits and the error paths are tightened.

## In scope

- A1: a longer approval code that a server can't match by trying request ids (decision A).
- A2 (approval half): a key check that both devices show after approval (decision B).
- A4, A5: ignore rolled-back items; accept only the next key version (decisions C, D).
- B1 to B8: the web client findings (decision E).
- C1 to C10: the API findings (decisions F to I).
- `crypto-spec.md`, test vectors, `en.json`, `docs/decisions.md`.

## Out of scope

- Stage 2: a signed device roster, so a rotation seals only to devices a user approved and a picked-up key is signed by a device the client trusts (A2's rotation half, A3). Recorded in the spec's threat table as a known limit until then.
- The iPhone app.

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended (2026-12-10); recorded in `docs/decisions.md` as decisions 86 (A), 87 (B), 88 (C), 89 (D), 90 (E), 91 (F), 92 (G), 93 (H) and 94 (I).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | A1: 6 digits (about 20 bits) bound to a server-chosen request id can be matched by trying ids. | Approval code v2: BLAKE2b-256 over `tenggo/approval-code/v2|`, both public keys and the request id; the first 60 bits as 12 Crockford base32 characters, shown `K3PW-8ZQN-6YDT`. Trying 2^60 ids is out of reach. v1 is dropped (no iPhone app has shipped). Test vectors updated. | 09.2 |
| B | A2: nothing tells a new device that the sealed vault key is the account's. | After approval both devices show a 6-digit key check: BLAKE2b-256 over `tenggo/key-check/v1|`, the vault key, its version and the request id, first 4 bytes mod 10^6. The approver's done dialog shows it; the new browser shows it before "Open Tenggo" with "Matches" and "Doesn't match". A server that sealed its own key can't make them match (it doesn't know the real key). Doesn't match: this browser wipes itself and the owner is told to remove that device. New `en.json` keys. | 09.2 |
| C | A5: a server can send any key version. | A picked-up seal is adopted only for version current + 1; anything else is ignored and logged by name. | 09.3 |
| D | A4: a server can serve an older copy of an item. | The web keeps, per item, the newest `editedAt` it has decrypted, and the ids it has seen deleted (with the time). A pulled copy whose `editedAt` is older than that, or a live copy of an item deleted after that copy's `editedAt`, is kept out of the local store. | 09.4 |
| E | B1 to B8. | Remove the print frame after printing and on lock, wipe and switch. Lock and wipe end any sync first (each write checks its session is still the current one), and nothing is encrypted or put into state once the session that started it is gone. Switch keeps the outbox for the same account. Wipe unsubscribes push. A reminder tap focuses the open window instead of reloading it. The build fails without an `https` `VITE_API_URL`. Zero the Argon2id master and passphrase bytes, and key material on every error path (`try`/`finally`). | 09.3 |
| F | C1 to C3, C5, C8: login and code limits. | Successful logins count too: 5 per hour per email and per network. At most 3 live requests per account (a 4th denies the oldest), and one "new device" email per 15 minutes per account. Failed-login lockouts cap at 60 minutes and are keyed on email plus network, with a looser per-email ceiling (20 failures a day, then 60 minutes); passphrase change and account deletion get their own key per account. IPv6 is keyed on its /64. Attempts are counted with an atomic increment. Limiter and email-code keys become HMACs with a server secret instead of plain SHA-256. | 09.5 |
| G | C4: rotation and device removal need only a session. | Both also need the current `authKey` (the passphrase), like passphrase change and account deletion. Remove device gets a passphrase field (new `en.json` key); New recovery key already asks for it. | 09.6 |
| H | C6, C7: races and unbounded input. | Approve commits only if the account's key version is still the one checked; recovery inserts its device only if its own update happened. Body limits: 16 KB on auth routes, the item size on item writes, 10 MB only on rotate; rotate takes at most 20,000 items and 50 seals. | 09.7 |
| I | C9, C10: push sender and config. | Pushes don't follow redirects; each reminder is tried on its own, so one error doesn't stop the run; an index on `items (account_id, kind, updated_at)`. The top-level `wrangler.toml` worker is renamed `tenggo-api-local`, so a deploy without `--env` can't touch the preview. | 09.7 |

## Deliverables

- `packages/core`: approval code v2, key check, test vectors
- `apps/web`: approval screens, lock and wipe hygiene, rollback guard, Remove device passphrase
- `apps/api`: limits, step-up, races, body limits, cron, migration `0003`
- `docs/crypto/crypto-spec.md`, `docs/crypto/test-vectors.json`, `docs/strings/en.json`, `docs/decisions.md`, `docs/spec.md` threat table

## Acceptance criteria

- [ ] The approval code is 12 characters from 60 bits; a test shows the server can't pick a request id to match another key pair's code at any useful rate (code space and vectors).
- [ ] Both devices show the same key check after an honest approval; a test where the server seals a key of its own shows different checks, and "Doesn't match" wipes the new browser.
- [ ] A seal for any version other than current + 1 is ignored; an older copy of an item, or a deleted item served live again, stays out of the local store.
- [ ] After Lock, auto-lock, wipe or Switch, no decrypted text remains in the page or state, no write uses a zeroed key, and no sync writes into a wiped store.
- [ ] Successful logins, live requests and new-device emails are limited; a stranger can lock new-device login for at most 60 minutes; IPv6 /64 shares one budget.
- [ ] Rotation and device removal refuse a request without the right `authKey`.
- [ ] The races, body limits, input caps and cron changes have tests.

Standing rules:

- [ ] No plaintext entry content, passphrase, key or recovery key in logs, caches, URLs, emails or pushes.
- [ ] All UI text comes from `docs/strings/en.json` keys.
- [ ] Types check and lint pass in every package.

## Steps

One commit each, code and its tests together, pushed after each:

- [x] 09.1 `docs: plan security hardening from the audit` (audit report, decisions A to I, crypto-spec v2 and key check, vectors, `en.json`)
- [x] 09.2 `feat(core,web): longer approval code and a key check after approval`
- [x] 09.3 `fix(web): end syncs and drop decrypted data on lock, wipe and switch`
- [x] 09.4 `fix(web): keep rolled-back items out of the local store`
- [ ] 09.5 `fix(api): count successful logins and bound lockouts`
- [ ] 09.6 `feat(api,web): ask for the passphrase to rotate or remove a device`
- [ ] 09.7 `fix(api): close approval and recovery races, cap input, harden the reminder cron` (sets `Status: done`)
