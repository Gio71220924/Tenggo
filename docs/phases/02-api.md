# Phase 02 — API (`apps/api`)

Status: done

## Goal

A Cloudflare Worker (Hono + D1) that serves all 18 `/v1` endpoints from the spec, stores only ciphertext, hashes and public keys, and passes integration tests against a local D1.

## In scope

- `apps/api`: Hono app, `wrangler.toml`, D1 migrations, `sendEmail` (Resend) behind one function.
- Wire schemas (request and response) shared by API and clients, in `packages/core`.
- Server-side crypto helpers the API needs, in `packages/core` (hard rule 1).
- Rate limits, access tokens, pending device expiry, atomic vault rotation.
- Integration tests on a local D1; CI applies migrations and runs them.

## Out of scope

- Deploying to Cloudflare, the real domain, DNS, Resend domain verification (milestone 7).
- Security emails other than the email code (milestone 7). `sendEmail` exists; only the code email is sent.
- Push to the iPhone (milestone 5); the API only stores `push_token`.
- Tombstone and expired-row cleanup by cron (milestone 7).
- Any client code in `apps/web` or `apps/ios`.

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended, and recorded in `docs/decisions.md` as decisions 20 (A) to 33 (N). Step 02.1 confirmed M: libsodium does not load in workerd, so the API uses WebCrypto helpers from `@tenggo/core/server`.

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | Binary fields in JSON have no encoding. | base64url without padding everywhere (salts, hashes, keys, nonces, ciphertext, seals, signatures). | 02.3 |
| B | There is no endpoint that issues the login challenge. | `POST /auth/token` in two calls: `{deviceId}` returns `{challenge}` (32 random bytes, 60 s); `{deviceId, challenge, signature}` returns the access token. Challenge stored on the device row. Still 18 endpoints. | 02.6 |
| C | `GET /devices/:id/status` is authed by "pending device signature", but `crypto-spec.md` defines no such message. | Add to crypto-spec §7: sign UTF-8 `tenggo/status/v1\|<deviceId>\|<unix seconds>`, accepted within ±60 s. Test vector added. | 02.7 |
| D | Recovery needs `recovery_salt` before `POST /recovery/start`, and nothing hands it out without probing emails. | `POST /auth/prelogin` also returns `recoverySalt`; for unknown emails a fake one from a separate HMAC key derived from `FAKE_SALT_SECRET` (decision 23). Added to crypto-spec §8 with a vector. | 02.5 |
| E | Email codes have no table (the spec lists five tables). | A sixth table `email_codes` (`email_hash`, `code_hash`, `expires_at`, `tries`, `sent_at`). | 02.4 |
| F | The per-account `version` counter has no column. `MAX(items.version)` breaks once old tombstones are purged (a version number could be issued twice). | Column `accounts.items_version`, bumped in the same batch as each write. | 02.4 |
| G | Challenge storage. | Columns `devices.challenge`, `devices.challenge_expires_at`. | 02.4 |
| H | Approval code uses a "request id"; endpoints use `/devices/:id`. | The request id is the pending device's id. | 02.7 |
| I | `/auth/login` "registers a new device, or re-logs a known one". Known devices already renew through `/auth/token`. | `/auth/login` always registers a new pending device. Known devices only use `/auth/token`. | 02.6 |
| J | Per-IP limits and email-code send limits have no numbers. | Login: 20 failures per IP per hour, then 1 hour wait. Email code: 5 sends per email and 20 per IP per hour. Error bodies never name email or passphrase. | 02.6 |
| K | How the developer reads an email code locally without logging it (hard rule 2). | Tests inject a fake `sendEmail` that keeps messages in memory. Local `wrangler dev` sends through Resend's test sender (`onboarding@resend.dev`) to the owner's own address, using a local `RESEND_API_KEY` in `.dev.vars`. Needs a Resend account now. | 02.5 |
| L | Vault rotation could miss items. | `POST /vault/rotate` rejects the batch unless it covers every live item and every active device. | 02.9 |
| M | libsodium may not run inside workerd (Workers forbid compiling WebAssembly from bytes at runtime). | 02.1 tests it. If it fails, the server half of `packages/core` (SHA-256, HMAC, Ed25519 verify, constant-time compare) uses WebCrypto and must reproduce the same test vectors. | 02.1 |
| N | Integration tests "against `wrangler dev`". | `@cloudflare/vitest-pool-workers`: the same workerd runtime and local D1 that `wrangler dev` uses, run inside Vitest. | 02.1 |

## Deliverables

- `apps/api/` (`package.json`, `wrangler.toml`, `src/**`, `migrations/*.sql`, `test/**`, `.dev.vars.example`)
- `packages/core/src/wire.ts` (request and response schemas), server crypto helpers
- `docs/crypto/crypto-spec.md` and `test-vectors.json` additions for C and D, if approved
- `.github/workflows/ci.yml`: migrations and API tests

## Acceptance criteria

From `docs/acceptance.md`, milestone 2:

- [x] D1 migrations for the five tables in the spec (plus E if approved), applied with `wrangler d1 migrations apply` locally and in CI.
- [x] All 18 endpoints from the spec, under `/v1`, with request and response schemas validated on the server.
- [x] `POST /auth/prelogin` returns the same shape and timing for known and unknown emails (fake salt from `FAKE_SALT_SECRET`). Shape is tested; timing holds by construction (both paths compute both fake salts and run the same query), not measured.
- [x] `POST /accounts/email-code`: 10-minute codes, 5 tries, 60-second resend, stored as HMAC only, same response for new and existing emails.
- [x] Login rate limits: 3 wrong tries per email, then a 1-minute wait that doubles, plus a per-IP limit. Error responses never say which of email or passphrase was wrong.
- [x] Access tokens last 15 minutes; `POST /auth/token` checks the Ed25519 challenge signature; a removed device gets 401 forever.
- [x] `PUT /items/:id` returns 409 when `baseVersion` is stale; the per-account `version` counter only goes up; `GET /items?since=` returns tombstones.
- [x] `POST /devices/:id/approve` rejects a seal whose approval signature doesn't verify.
- [x] `POST /vault/rotate` is all or nothing: a failure leaves every item at the old `vk_version`.
- [x] Pending device requests expire after 5 minutes.
- [x] Integration tests run against a local D1 in the workerd runtime (decision N).

Standing rules that apply to this phase:

- [x] No plaintext entry content, passphrase, key, recovery key or code in logs. A test captures every log line of the full integration run and finds none of the sample entry text, `authKey`, recovery auth key or email code.
- [x] The API never logs request bodies.
- [x] Types check and lint pass in every package.

## Steps

One commit each, pushed after each:

- [x] 02.1 `chore(api): scaffold worker with hono, d1 and vitest plugin` (health route; spike for M)
- [x] 02.2 `feat(core): add server crypto helpers and access tokens` (C and D vectors)
- [x] 02.3 `feat(core): add wire schemas for all api endpoints`
- [x] 02.4 `feat(api): add d1 migrations`
- [x] 02.5 `feat(api): add prelogin, email code and account creation`
- [x] 02.6 `feat(api): add login, token challenge and rate limits`
- [x] 02.7 `feat(api): add device list, status, approve, deny and remove`
- [x] 02.8 `feat(api): add item sync with version cursor and tombstones`
- [x] 02.9 `feat(api): add vault rotation, passphrase change, recovery and account deletion`
- [x] 02.10 `test(api): add end-to-end run with log scan and run api tests in ci` (sets `Status: done`)
