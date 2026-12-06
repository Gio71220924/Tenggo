# Phase 03 — Web, single device (`apps/web`)

Status: in-progress

## Goal

The diary works in one browser end to end: set up an account, unlock, write and edit today's entry offline-first, browse history, change local settings and export JSON, with only ciphertext stored anywhere.

## In scope

- `apps/web`: Vite + React SPA with React Router, the web artboards in both themes, copy from `en.json`, styling from `@tenggo/ui-tokens`.
- Screens: Setup (4 steps, passkey optional), Unlock (this browser), Today (autosave, Add App dialog), History (calendar, search, entry, delete with undo), Settings (see decision F), JSON export.
- `packages/core`: sync engine and outbox (spec "Sync and conflicts"), and the two crypto rules of decision A.
- Local storage in IndexedDB through Dexie, ciphertext only; auto-lock; strict CSP and SRI; no service worker cache of decrypted data.
- Playwright end-to-end tests against the local API.

## Out of scope

- A second device: new-browser sign-in, `/approve`, approving others (milestone 5).
- Recovery, new recovery key, change passphrase, remove device, delete all data, PDF export (milestone 6).
- iPhone (milestone 4). Security emails, cron cleanup (milestone 7).

## Open decisions (answer before the step that needs them)

All approved by the owner as recommended; recorded in `docs/decisions.md` as decisions 38 (A, PRF), 39 (A, local recovery key), 40 (B), 41 (C), 42 (D), 43 (E and F) and 44 (G).

| # | Gap | Recommendation | Needed by |
| --- | --- | --- | --- |
| A | Decision 11: the crypto spec has no rule for the passkey PRF key or for the recovery key copy kept on the setup browser. | Add to `crypto-spec.md` §4, with test vectors. **PRF:** the WebAuthn PRF input is UTF-8 `tenggo/passkey-prf/v1\|<deviceId>`; the 32-byte output goes through `crypto_kdf_derive_from_key`, context `tenggoPK`, id 1, to the PRF key; the device seed is wrapped under it with AAD `tenggo/device-wrap-prf/v1\|<deviceId>`, stored next to the passphrase wrap (which always stays, as the fallback). **Recovery key on web:** its 15 bytes are wrapped under subkey id 3 of the device seed (context `tenggoDV`, after the box and sign subkeys) with AAD `tenggo/recovery-key-local/v1\|<deviceId>`, in IndexedDB. Distinct AADs keep the three wraps from being swapped for one another. | 03.2 |
| B | Milestone 3 asks for a Vercel preview the owner uses daily, which needs the API deployed and a real D1. Deploying was left to milestone 7. | Deploy the API to a `workers.dev` address in this phase (`wrangler d1 create`, migrations, `wrangler secret put`), with codes sent through Resend's test sender to the owner's address. Needs the owner's Cloudflare account and `wrangler login` on this machine; Vercel for the web preview. The custom domain stays in milestone 7. | 03.12, 03.13 |
| C | Playwright must read the email code, and codes may never reach a log. | The API gets an `EMAIL_TRANSPORT` var: `resend` (default) or `test-outbox`, which writes messages to a `dev_outbox` table created by a test-only migration that is never applied remotely. The Worker refuses `test-outbox` unless that table exists. Playwright reads it with `wrangler d1 execute --local`. | 03.10 |
| D | `en.json` uses ICU plurals (`{count, plural, one {...} other {...}}`). | `intl-messageformat` (small, standard ICU), wrapped in one `t(key, values)` helper. | 03.1 |
| E | Unlock on a browser that has no device here yet (new browser) needs approval, which is milestone 5. | Milestone 3 handles this browser only. Unlock on a browser without a stored device shows Setup or the "sign in on a new browser" path disabled with its copy, until milestone 5. | 03.6 |
| F | Settings shows rows for features of later milestones. | Show only rows that work now: Unlock with Passkey, Auto-Lock, Devices (list, read only), Export (JSON). Later rows appear with their milestone. | 03.9 |
| G | Auto-lock choices on web. | `Immediately`, 1, 5 (default), 15 minutes idle, plus on tab close; kept as a local, unencrypted setting. | 03.9 |

## Deliverables

- `apps/web/**` (app, routes, screens, Dexie store, API client, Playwright tests, CSP/SRI build config)
- `packages/core/src/sync.ts` (sync engine and outbox, storage-agnostic), PRF and local recovery wraps with vectors
- `apps/api`: `EMAIL_TRANSPORT` and the test-only outbox migration (decision C); deploy config (decision B)

## Acceptance criteria

From `docs/acceptance.md`, milestone 3:

- [ ] Setup (4 steps, passkey optional), Unlock, Today, History and Settings work against the local API, matching the web artboards in both themes.
- [x] Entries are stored only as ciphertext in IndexedDB. A test opens IndexedDB after saving the sample entry and finds no plaintext.
- [x] Autosave, offline outbox and resync after reconnect work (tested with the network off in Playwright).
- [x] Auto-lock after the chosen idle time and on tab close; locking clears the vault key and every decrypted value from memory.
- [x] Strict CSP with no `unsafe-inline` scripts, and Subresource Integrity on every script. No service worker caches decrypted data.
- [x] Playwright covers: setup, write an entry, lock, unlock, edit, delete with undo, export JSON.
- [ ] Deployed to a Vercel preview; the owner uses it daily for at least 3 workdays before milestone 4 starts.
  Deployed 2026-12-06: web https://web-omega-nine-21.vercel.app, API https://tenggo-api-preview.tenggo-api.workers.dev. Open: the owner's 3 workdays, and the owner's check of both themes against the artboards (first criterion); then `Status: done`.

Standing rules:

- [x] No plaintext entry content, passphrase, key or recovery key in logs, crash reports, analytics, URLs or emails. The Playwright run's API logs contain none of the sample entry text.
- [x] All UI text comes from `docs/strings/en.json` keys.
- [x] All colors, type, spacing and radii come from `packages/ui-tokens`.
- [x] Types check and lint pass in every package.

## Steps

One commit each, pushed after each:

- [x] 03.1 `chore(web): scaffold vite, react router, strings and tokens`
- [x] 03.2 `feat(core): add passkey prf and local recovery key wraps` (decision A, with vectors)
- [x] 03.3 `feat(core): add sync engine and outbox`
- [x] 03.4 `feat(web): add encrypted local store, api client and lock state`
- [x] 03.5 `feat(web): add setup flow`
- [x] 03.6 `feat(web): add unlock with passphrase and passkey`
- [x] 03.7 `feat(web): add today with autosave and add app`
- [x] 03.8 `feat(web): add history, entry view and delete with undo`
- [x] 03.9 `feat(web): add settings and json export`
- [x] 03.10 `test(web): add playwright flows, offline resync and storage scan`
- [x] 03.11 `build(web): add csp and sri` (Playwright runs against the production build)
- [x] 03.12 `build: add deploy config` (decision B: Worker `preview` env, `vercel.json` with security headers, `docs/deploy.md` runbook; no account needed)
- [x] 03.13 `chore: deploy preview` (waits for the owner's Cloudflare and Vercel accounts: fills the D1 id and web origin, deploys, sets `Status: done` after the preview is up)
